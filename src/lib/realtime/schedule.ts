/** Utilidades de tiempo para el tiempo real (sin DOM): debounce del refresco y politica de reintento. */

export interface Debouncer {
  /** Agenda `fn`; llamadas dentro de la ventana se agrupan en una sola ejecucion al final. */
  call(): void;
  cancel(): void;
}

export function createDebouncer(fn: () => void, waitMs: number): Debouncer {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    call() {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        fn();
      }, waitMs);
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

export const REFRESH_DEBOUNCE_MS = 400;

export const BACKOFF = {
  baseMs: 1_000,
  maxMs: 30_000,
  /** Tras estos intentos seguidos se deja de reintentar; el respaldo (visibilidad/online) reinicia. */
  maxAttempts: 8,
} as const;

/**
 * Espera antes del reintento `attempt` (0 = primero): exponencial acotado con "equal jitter"
 * (mitad fija + mitad aleatoria) para que dos pestanas no reintenten a la vez.
 * Devuelve null si ya se agotaron los intentos.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number | null {
  if (!Number.isInteger(attempt) || attempt < 0 || attempt >= BACKOFF.maxAttempts) return null;
  const capped = Math.min(BACKOFF.maxMs, BACKOFF.baseMs * 2 ** attempt);
  const r = Math.min(1, Math.max(0, random()));
  return Math.round(capped / 2 + (capped / 2) * r);
}

/** Si la app estuvo oculta al menos esto, al volver se rehace el canal (iOS suspende el WebSocket). */
export const RESUME_RECONNECT_MS = 20_000;
