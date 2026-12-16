/**
 * Texto de los avisos push a la pareja. Logica PURA (sin servidor ni DOM). Lo que sale aqui se muestra en la pantalla de bloqueo
 * de otra persona: se limpia (sin saltos ni caracteres de control), se recorta y NUNCA incluye la nota libre del gasto.
 */
export type PushEvent = 'expense' | 'recurring' | 'goal';

export interface PushMessageInput {
  event: PushEvent;
  /** Nombre de quien hizo la accion. */
  actorName: string;
  /** Monto ya formateado con la moneda de la pareja (ej. "RD$ 1,250"). */
  amountText: string;
  /** Categoria del gasto (expense / recurring) o nombre de la meta (goal). */
  subject: string;
  /** El destinatario permite ver montos en la pantalla de bloqueo. */
  showAmounts: boolean;
}

export interface PushPayload {
  title: string;
  body: string;
  /** Mismo tag = la notificacion nueva reemplaza a la anterior del mismo tipo (no se acumulan). */
  tag: string;
  /** Ruta interna a abrir al tocarla. */
  url: string;
}

const MAX_FIELD = 40;
const MAX_BODY = 140;

/** Controles y separadores de linea/parrafo: nunca llegan a una notificacion. */
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f\\u2028\\u2029]+', 'g');

export function cleanForPush(text: string, max = MAX_FIELD): string {
  const t = text.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

export function buildPushMessage(i: PushMessageInput): PushPayload {
  const actor = cleanForPush(i.actorName) || 'Tu pareja';
  const subject = cleanForPush(i.subject) || 'una categoría';
  const amount = i.showAmounts ? cleanForPush(i.amountText, 24) : '';

  let body: string;
  let url: string;
  switch (i.event) {
    case 'expense':
      body = amount ? `${actor} registró ${amount} en ${subject}` : `${actor} registró un gasto en ${subject}`;
      url = '/gastos';
      break;
    case 'recurring':
      body = amount ? `${actor} confirmó el gasto fijo ${subject}: ${amount}` : `${actor} confirmó el gasto fijo ${subject}`;
      url = '/gastos';
      break;
    case 'goal':
      body = amount ? `${actor} aportó ${amount} a la meta ${subject}` : `${actor} hizo un aporte a la meta ${subject}`;
      url = '/metas';
      break;
  }
  return { title: 'Aduo', body: cleanForPush(body, MAX_BODY), tag: `aduo-${i.event}`, url };
}
