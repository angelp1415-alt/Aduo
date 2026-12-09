import { googleSignInAction } from './actions';

/** Logo "G" de Google (marca multicolor oficial, tamano 20). */
function GoogleG() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.2 5.6c4.3-3.9 7.1-9.7 7.1-17.1z" />
      <path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2 1.4-4.6 2.3-8.7 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}

/** Solo se muestra si el login con Google esta activado (NEXT_PUBLIC_GOOGLE_LOGIN=true): evita un boton roto antes de configurarlo en Supabase. */
export function googleLoginEnabled(): boolean {
  return process.env.NEXT_PUBLIC_GOOGLE_LOGIN === 'true';
}

/** "Continuar con Google" + separador. Va FUERA del formulario de correo (no se anidan formularios). */
export function GoogleButton({ next }: { next?: string }) {
  if (!googleLoginEnabled()) return null;
  return (
    <div className="grid gap-4">
      <form action={googleSignInAction}>
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <button type="submit" className="btn btn-secondary w-full">
          <GoogleG />
          Continuar con Google
        </button>
      </form>
      <div className="flex items-center gap-3 text-[13px] font-semibold text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />o con tu correo
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
