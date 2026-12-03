/**
 * Tiempo real (Broadcast privado desde la BD, migracion 0900). Logica pura: sin WebSocket ni DOM.
 *
 * El payload llega de nuestros triggers, pero igual se valida: forma, op permitido y que el couple_id sea
 * el de la sesion. Lo inesperado se descarta en silencio. El payload NUNCA se usa para totales: solo para
 * decidir si refrescar y para el texto del aviso (que se renderiza como texto, nunca como HTML).
 */
import { z } from 'zod';
import { SPLIT_MODE_SHORT, formatPct, pctToHundredths, type SplitMode } from '@/lib/finance';
import { toCents, type Cents, type MoneyFormat } from '@/lib/money';

export const REALTIME_EVENTS = [
  'expense',
  'income_adjustment',
  'member_joined',
  'member_profile_completed',
  'member_left',
  'settings_changed',
  'category_shared_changed',
] as const;
export type RealtimeEventName = (typeof REALTIME_EVENTS)[number];

export function coupleTopic(coupleId: string): string {
  return `couple:${coupleId.toLowerCase()}`;
}

const op = z.enum(['INSERT', 'UPDATE', 'DELETE']);
const uuid = z.uuid();
const optionalText = z.string().nullish();
/** numeric(12,2) llega como number en jsonb; se acepta string numerico por robustez. */
const amount = z
  .union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)])
  .refine((v) => Number.isFinite(Number(v)), { message: 'amount' });

const expenseSchema = z.object({
  op,
  id: uuid,
  couple_id: uuid,
  amount,
  category_id: uuid.nullish(),
  category: optionalText,
  actor_id: uuid.nullish(),
  actor_name: optionalText,
});

const incomeAdjustmentSchema = z.object({
  op,
  id: uuid,
  couple_id: uuid,
  member_id: uuid,
  kind: z.enum(['sumar', 'restar', 'reemplazar']),
  amount,
  label: optionalText,
  actor_id: uuid.nullish(),
  actor_name: optionalText,
});

/** INSERT = alta nueva (0900); UPDATE = reingreso de quien habia salido (1100). */
const memberJoinedSchema = z.object({
  op: z.enum(['INSERT', 'UPDATE']),
  couple_id: uuid,
  user_id: uuid,
  display_name: optionalText,
});

const memberProfileSchema = z.object({
  op: z.literal('UPDATE'),
  couple_id: uuid,
  user_id: uuid,
  display_name: optionalText,
});

/** member_left (1100): left_at paso de NULL a NO NULL. */
const memberLeftSchema = z.object({
  op: z.literal('UPDATE'),
  couple_id: uuid,
  user_id: uuid,
  display_name: optionalText,
});

/**
 * settings_changed (1300): claves EXACTAS (strictObject: una clave extra o ausente descarta el evento).
 * contribution_pct llega como numero (50.00) o, por robustez, como texto numerico "50.00"; effective_from = YYYY-MM-DD.
 */
const pctValue = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)])
  .refine((v) => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100, { message: 'contribution_pct' });

const settingsChangedSchema = z.strictObject({
  // realtime.send (Supabase) AGREGA una clave `id` (uuid) a todo payload objeto que no la trae (verificado en vivo, ver
  // supabase/tests/RESULTADOS-EJECUCION.md). Sin permitirla aqui, strictObject descartaria SIEMPRE el evento en el navegador.
  id: uuid.optional(),
  op: z.enum(['INSERT', 'UPDATE']),
  couple_id: uuid,
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  contribution_pct: pctValue,
  split_mode: z.enum(['off', '50_50', 'proporcional']),
  actor_id: uuid.nullish(),
  actor_name: optionalText,
});

/**
 * category_shared_changed (1400, aplicada): una o varias categorias cambiaron is_shared en UN UPDATE.
 * Claves EXACTAS (strictObject) salvo `id`, que agrega realtime.send. `category` = nombre solo si cambio exactamente una.
 */
const shareCount = z.number().int().min(0).max(100_000);
const categorySharedSchema = z
  .strictObject({
    id: uuid.optional(),
    op: z.literal('UPDATE'),
    couple_id: uuid,
    shared_count: shareCount,
    unshared_count: shareCount,
    category: optionalText,
    actor_id: uuid.nullish(),
    actor_name: optionalText,
  })
  .refine((v) => v.shared_count + v.unshared_count > 0, { message: 'count' });

export type RealtimeOp = z.infer<typeof op>;

export type RealtimeEvent =
  | {
      type: 'expense';
      op: RealtimeOp;
      amountCents: Cents;
      category: string | null;
      actorName: string | null;
    }
  | {
      type: 'income_adjustment';
      op: RealtimeOp;
      kind: 'sumar' | 'restar' | 'reemplazar';
      amountCents: Cents;
      label: string | null;
      actorName: string | null;
    }
  | { type: 'member_joined'; op: 'INSERT' | 'UPDATE'; displayName: string | null }
  | { type: 'member_profile_completed'; displayName: string | null }
  | {
      type: 'settings_changed';
      op: 'INSERT' | 'UPDATE';
      /** Centesimas de punto (50 % = 5000). */
      pctHundredths: number;
      mode: SplitMode;
      actorName: string | null;
    }
  | {
      type: 'category_shared_changed';
      sharedCount: number;
      unsharedCount: number;
      category: string | null;
      actorName: string | null;
    }
  /** `self` = el evento es del propio usuario (no deberia llegar; el cliente cierra el canal y sale). */
  | { type: 'member_left'; displayName: string | null; self: boolean };

export interface RealtimeSession {
  coupleId: string;
  userId: string;
}

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const clean = (s: string | null | undefined): string | null => {
  const t = s?.trim();
  return t ? t : null;
};

/**
 * Valida y normaliza un mensaje Broadcast. Devuelve null (ignorar) si:
 * el evento no es conocido, la forma no cuadra, el couple_id no es el de la sesion,
 * o el evento lo origino el propio usuario (el emisor tambien recibe su mensaje).
 */
export function parseRealtimeEvent(event: string, payload: unknown, session: RealtimeSession): RealtimeEvent | null {
  switch (event) {
    case 'expense': {
      const r = expenseSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      if (r.data.actor_id && sameId(r.data.actor_id, session.userId)) return null;
      return {
        type: 'expense',
        op: r.data.op,
        amountCents: toCents(r.data.amount),
        category: clean(r.data.category),
        actorName: clean(r.data.actor_name),
      };
    }
    case 'income_adjustment': {
      const r = incomeAdjustmentSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      if (r.data.actor_id && sameId(r.data.actor_id, session.userId)) return null;
      return {
        type: 'income_adjustment',
        op: r.data.op,
        kind: r.data.kind,
        amountCents: toCents(r.data.amount),
        label: clean(r.data.label),
        actorName: clean(r.data.actor_name),
      };
    }
    case 'member_joined': {
      const r = memberJoinedSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      if (sameId(r.data.user_id, session.userId)) return null;
      return { type: 'member_joined', op: r.data.op, displayName: clean(r.data.display_name) };
    }
    case 'member_profile_completed': {
      const r = memberProfileSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      if (sameId(r.data.user_id, session.userId)) return null;
      return { type: 'member_profile_completed', displayName: clean(r.data.display_name) };
    }
    case 'member_left': {
      const r = memberLeftSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      // Los demas eventos propios se ignoran; este NO: si el servidor dice que el usuario salio, el cliente debe cerrar.
      return { type: 'member_left', displayName: clean(r.data.display_name), self: sameId(r.data.user_id, session.userId) };
    }
    case 'settings_changed': {
      const r = settingsChangedSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      if (r.data.actor_id && sameId(r.data.actor_id, session.userId)) return null;
      return {
        type: 'settings_changed',
        op: r.data.op,
        pctHundredths: pctToHundredths(r.data.contribution_pct),
        mode: r.data.split_mode,
        actorName: clean(r.data.actor_name),
      };
    }
    case 'category_shared_changed': {
      const r = categorySharedSchema.safeParse(payload);
      if (!r.success || !sameId(r.data.couple_id, session.coupleId)) return null;
      if (r.data.actor_id && sameId(r.data.actor_id, session.userId)) return null;
      return {
        type: 'category_shared_changed',
        sharedCount: r.data.shared_count,
        unsharedCount: r.data.unshared_count,
        category: clean(r.data.category),
        actorName: clean(r.data.actor_name),
      };
    }
    default:
      return null;
  }
}

/** Longitud maxima de un texto libre dentro del aviso (nombres, categorias, etiquetas). */
export const MAX_TOAST_TEXT = 40;

function short(text: string): string {
  const chars = Array.from(text);
  return chars.length > MAX_TOAST_TEXT ? `${chars.slice(0, MAX_TOAST_TEXT - 1).join('')}…` : text;
}

const FALLBACK_NAME = 'Tu pareja';

/**
 * Texto plano del aviso (se pinta como texto: React lo escapa). `money` = formato de la pareja (moneda) para quien
 * recibe el aviso (su locale): el payload no trae moneda y no se asume ninguna.
 */
export function realtimeMessage(evt: RealtimeEvent, money: Pick<MoneyFormat, 'format'>): string {
  switch (evt.type) {
    case 'expense': {
      const who = short(evt.actorName ?? FALLBACK_NAME);
      if (evt.op === 'UPDATE') return `${who} editó un gasto`;
      if (evt.op === 'DELETE') return `${who} borró un gasto`;
      const what = evt.category ? short(evt.category) : 'un gasto de';
      return `${who} agregó ${what} ${money.format(evt.amountCents)}`;
    }
    case 'income_adjustment': {
      const who = short(evt.actorName ?? FALLBACK_NAME);
      if (evt.op === 'UPDATE') return `${who} editó un ajuste de su ingreso`;
      if (evt.op === 'DELETE') return `${who} borró un ajuste de su ingreso`;
      if (evt.kind === 'reemplazar') return `${who} cambió su ingreso del mes`;
      const label = evt.label ? `: ${short(evt.label)}` : '';
      const amount = money.format(Math.abs(evt.amountCents));
      return evt.kind === 'sumar'
        ? `${who} registró un ingreso extra${label} +${amount}`
        : `${who} registró un descuento${label} -${amount}`;
    }
    case 'member_joined':
      return evt.op === 'UPDATE'
        ? `${short(evt.displayName ?? FALLBACK_NAME)} volvió a la pareja`
        : `${short(evt.displayName ?? FALLBACK_NAME)} se unió a la pareja`;
    case 'member_profile_completed':
      return `${short(evt.displayName ?? FALLBACK_NAME)} completó su perfil`;
    case 'member_left':
      return `${short(evt.displayName ?? FALLBACK_NAME)} salió de la pareja`;
    case 'settings_changed':
      return `${short(evt.actorName ?? FALLBACK_NAME)} cambió el fondo común a ${formatPct(evt.pctHundredths)} % y el reparto a ${SPLIT_MODE_SHORT[evt.mode]}`;
    case 'category_shared_changed': {
      // is_shared no es historico: el aviso dice que cambia el balance de todos los meses (tambien los pasados).
      const who = short(evt.actorName ?? FALLBACK_NAME);
      const total = evt.sharedCount + evt.unsharedCount;
      const tail = '(cambia el balance de todos los meses)';
      const many = total === 1 ? '1 categoría' : `${total} categorías`;
      if (total === 1 && evt.category) {
        const what = short(evt.category);
        return evt.sharedCount === 1
          ? `${who} marcó ${what} como compartida ${tail}`
          : `${who} quitó ${what} de compartidas ${tail}`;
      }
      if (evt.unsharedCount === 0) return `${who} marcó ${many} como compartidas ${tail}`;
      if (evt.sharedCount === 0) return `${who} quitó ${many} de compartidas ${tail}`;
      return `${who} cambió qué categorías son compartidas ${tail}`;
    }
  }
}

/**
 * Evento de ventana que pide al RealtimeProvider rehacer el canal (p. ej. tras cerrarlo antes de salir de la
 * pareja y fallar la salida). Solo lo emiten componentes cliente propios.
 */
export const REALTIME_RECONNECT_EVENT = 'pareja:realtime-reconnect';

/** true si el servidor avisa que ESTE usuario salio de la pareja: hay que cerrar el canal e ir a /onboarding. */
export function isSelfLeave(evt: RealtimeEvent): boolean {
  return evt.type === 'member_left' && evt.self;
}
