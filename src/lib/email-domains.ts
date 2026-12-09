/** Atajos de proveedor de correo para el registro: la persona escribe su usuario y toca el proveedor. */
export const EMAIL_DOMAINS = ['gmail.com', 'icloud.com', 'outlook.com', 'hotmail.com', 'yahoo.com'] as const;

/** Parte local (antes de la @) de lo que escribio la persona, sin espacios. */
export function emailLocalPart(value: string): string {
  return value.trim().split('@')[0] ?? '';
}

/** Aplica un dominio: conserva el usuario escrito y reemplaza cualquier dominio previo (o parcial). */
export function applyEmailDomain(value: string, domain: string): string {
  return `${emailLocalPart(value)}@${domain}`;
}

/** Dominio de atajo que coincide exactamente con el valor actual (para marcar el boton activo), o null. */
export function matchedEmailDomain(value: string): string | null {
  const at = value.trim().toLowerCase().split('@');
  return at.length === 2 ? (EMAIL_DOMAINS.find((d) => d === at[1]) ?? null) : null;
}
