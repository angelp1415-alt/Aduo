/**
 * Lógica pura del perfil obligatorio de quien se une a la pareja (migración 0900).
 * Sin imports de servidor para poder testearla y usarla en cliente y servidor.
 */

import { toCents } from './money';

export const PROFILE_PATH = '/onboarding/perfil';

/** Nombre con el que `accept_invitation` crea la fila antes de que la persona complete su perfil. */
export const PLACEHOLDER_NAME = 'Pareja';

/** Caracteres de ancho cero que no se ven pero distinguen cadenas («Pareja​»). */
const ZERO_WIDTH = /[​-‍⁠﻿]/g;

/**
 * Normalizacion para comparar nombres. ESPEJO EXACTO del guard de BD (migracion 1000,
 * private.guard_member_profile): NFKC (Ｐａｒｅｊａ -> Pareja), quitar ancho cero, recortar los espacios
 * Unicode que recorta String.prototype.trim (NBSP, U+2000-U+200A, U+3000, tab, saltos...) y minusculas.
 * Los espacios internos cuentan como parte del nombre. auditoria-03 L-1.
 */
export function normalizeNameForCheck(name: string): string {
  return name.normalize('NFKC').replace(ZERO_WIDTH, '').trim().toLowerCase();
}

/** El nombre no puede ser «Pareja» (el provisional de accept_invitation) con ninguna variante invisible. */
export function isReservedName(name: string): boolean {
  return normalizeNameForCheck(name) === PLACEHOLDER_NAME.toLowerCase();
}

/** Dónde está la persona al decidir el redirect: dentro de la app `(app)` o en la pantalla de perfil. */
export type ProfileLocation = 'app' | 'profile';

/**
 * Decisión de redirect según el estado del perfil. null = quedarse.
 * - perfil pendiente y dentro de la app -> a la pantalla de perfil
 * - perfil completo y en la pantalla de perfil -> al inicio
 * Nunca devuelve la misma ubicación en la que ya está (sin bucles).
 */
export function profileRedirect(profileCompleted: boolean, where: ProfileLocation): string | null {
  if (!profileCompleted && where === 'app') return PROFILE_PATH;
  if (profileCompleted && where === 'profile') return '/';
  return null;
}

export interface CoupleMemberLite {
  user_id: string;
  display_name: string;
  profile_completed: boolean;
  monthly_income?: number | string;
  /** 1100: NULL/ausente = activo; con fecha = salio de la pareja. */
  left_at?: string | null;
}

/** Rotulo que acompana el nombre de quien ya salio de la pareja (gastos, filtros). */
export const FORMER_MEMBER_SUFFIX = '(ya no está)';

/** Nombre para mostrar: los exmiembros llevan "(ya no está)" para no confundirlos con quien sigue. */
export function memberLabel(name: string, left: boolean): string {
  return left ? `${name} ${FORMER_MEMBER_SUFFIX}` : name;
}

/** Miembro ACTIVO = sin fecha de salida (1100). */
export function isActiveMember(m: { left_at?: string | null }): boolean {
  return m.left_at === null || m.left_at === undefined;
}

/**
 * Separa las filas de couple_members de una pareja en activos y exmiembros (solo para mostrar nombres).
 * Los exmiembros salen ordenados por fecha de salida ascendente: el ultimo es quien salio mas recientemente.
 * Todo calculo de ingresos, pagadores o cupos usa SOLO `active`.
 */
export function splitMembers<T extends { left_at?: string | null }>(rows: T[]): { active: T[]; former: T[] } {
  const active = rows.filter(isActiveMember);
  const former = rows
    .filter((m) => !isActiveMember(m))
    .sort((a, b) => String(a.left_at).localeCompare(String(b.left_at)));
  return { active, former };
}

export type PartnerState =
  | { kind: 'alone' }
  | { kind: 'pending'; name: string | null }
  | { kind: 'complete'; name: string }
  /** Quedo un solo activo y alguien salio: `name` es el de quien salio (null si nunca puso un nombre real). */
  | { kind: 'left'; name: string | null };

/**
 * Estado de la pareja visto por `myUserId`:
 * - alone: aún no se ha unido nadie (ni salio nadie)
 * - pending: se unió pero no ha puesto nombre e ingreso (su nombre es el provisional: no se muestra)
 * - complete: ambos perfiles completos
 * - left: no hay otro miembro activo y hay un exmiembro (1100)
 * `members` = solo ACTIVOS (si llega alguno con left_at se ignora); `former` = quienes salieron.
 */
export function partnerState(
  members: CoupleMemberLite[],
  myUserId: string,
  former: CoupleMemberLite[] = [],
): PartnerState {
  const partner = members.filter(isActiveMember).find((m) => m.user_id !== myUserId);
  if (!partner) {
    const gone = former.filter((m) => m.user_id !== myUserId).at(-1);
    if (gone) return { kind: 'left', name: isReservedName(gone.display_name) ? null : gone.display_name };
    return { kind: 'alone' };
  }
  if (!partner.profile_completed) {
    return { kind: 'pending', name: isReservedName(partner.display_name) ? null : partner.display_name };
  }
  return { kind: 'complete', name: partner.display_name };
}

/** Estado corto para /pareja/invitar y /ajustes. */
export function partnerStatusLabel(state: PartnerState): string {
  switch (state.kind) {
    case 'alone':
      return 'Aún no se ha unido';
    case 'pending':
      return 'Se unió, falta su ingreso';
    case 'complete':
      return 'Pareja completa';
    case 'left':
      return 'Tu pareja salió';
  }
}

/** Texto del Dashboard cuando la pareja se unió pero falta su perfil (nunca muestra el nombre provisional). */
export function pendingPartnerText(name: string | null): string {
  return `Esperando que ${name ?? 'tu pareja'} ponga su ingreso`;
}

/** Texto de la tarjeta del Dashboard cuando la otra persona salio de la pareja. */
export function leftPartnerText(name: string | null): string {
  return `${name ?? 'Tu pareja'} salió de la pareja. Los gastos que pagó se conservan. Invita a otra persona cuando quieras.`;
}

/** Solo los perfiles completos cuentan para el total del mes y para mostrar nombres. */
export function completedMembers<T extends { profile_completed: boolean }>(members: T[]): T[] {
  return members.filter((m) => m.profile_completed);
}

/** Rótulo del ingreso en el Dashboard: "Total de los dos" solo cuando ambos perfiles están completos. */
export function incomeHeading(members: { profile_completed: boolean }[]): string {
  return members.length >= 2 && members.every((m) => m.profile_completed) ? 'Total de los dos' : 'Tu ingreso';
}

/**
 * Valores para PREPRELLENAR /onboarding/perfil. La fila nueva de accept_invitation trae el nombre
 * provisional 'Pareja': sin prefill. Una fila REACTIVADA (reingreso, 1100) conserva nombre e ingreso reales.
 * El ingreso va en centavos para que quien llama lo formatee. null = no hay nada que preprellenar.
 */
export function profilePrefill(member: {
  display_name: string;
  monthly_income: number | string;
}): { displayName: string; incomeCents: number } | null {
  const name = member.display_name.trim();
  if (!name || isReservedName(name)) return null;
  return { displayName: name, incomeCents: toCents(member.monthly_income) };
}
