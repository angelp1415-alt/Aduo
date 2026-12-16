/** Sujeto VAPID: web-push exige "https://..." o "mailto:...". Un valor invalido (p. ej. http://localhost) apagaria TODOS los avisos. */
export function vapidSubject(raw: string | undefined, siteOrigin: string | null): string {
  const explicit = raw?.trim();
  if (explicit && /^(https:\/\/|mailto:)\S+$/.test(explicit)) return explicit;
  if (siteOrigin && siteOrigin.startsWith('https://')) return siteOrigin;
  return 'mailto:avisos@aduo.invalid';
}
