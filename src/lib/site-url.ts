/**
 * Origen publico de la app para enlaces que salen por correo (emailRedirectTo).
 *
 * SEGURIDAD: NUNCA se deriva de cabeceras del request (Origin, Host, X-Forwarded-Host/Proto):
 * un atacante puede falsearlas (host header injection) y hacer que el correo de confirmacion
 * apunte a su dominio. La fuente es NEXT_PUBLIC_SITE_URL (allowlist de un solo valor).
 *
 * - Valor valido (http/https, sin credenciales): se devuelve su origin normalizado.
 * - Sin valor en desarrollo: http://localhost:3000.
 * - Sin valor (o invalido) en produccion: null -> el llamador omite emailRedirectTo y
 *   Supabase usa su "Site URL" configurada en el dashboard (tampoco controlable por el atacante).
 */
export function siteOrigin(
  rawSiteUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string | null {
  const fallback = nodeEnv === 'production' ? null : 'http://localhost:3000';
  if (!rawSiteUrl || rawSiteUrl.trim() === '') return fallback;

  let url: URL;
  try {
    url = new URL(rawSiteUrl.trim());
  } catch {
    return fallback;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;
  if (url.username || url.password) return fallback;
  // En produccion solo https (salvo localhost para pruebas de `next start`).
  if (nodeEnv === 'production' && url.protocol !== 'https:' && url.hostname !== 'localhost') return null;
  return url.origin;
}

/** URL absoluta de /auth/callback con `next` interno, o null si no hay origen confiable. */
export function authCallbackUrl(next: string, origin: string | null = siteOrigin()): string | null {
  if (!origin) return null;
  const url = new URL('/auth/callback', origin);
  url.searchParams.set('next', next);
  return url.toString();
}
