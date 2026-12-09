import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Términos del servicio' };

/** Términos del servicio publicos (requeridos por Google para publicar el inicio de sesión). Ultima revision: diciembre 2026. */
export default function TermsPage() {
  return (
    <article className="grid gap-4">
      <h1>Términos del servicio</h1>
      <p className="text-muted">Última actualización: diciembre de 2026.</p>
      <p>Al crear una cuenta en Aduo aceptas estos términos.</p>

      <h2>El servicio</h2>
      <p>
        Aduo te ayuda a anotar ingresos y gastos y a organizar un presupuesto, solo o en pareja. Es una herramienta de
        organización personal: no ofrece asesoría financiera, contable ni legal, y no mueve dinero ni se conecta a tus
        cuentas bancarias.
      </p>

      <h2>Tu cuenta</h2>
      <ul className="grid gap-1 pl-5" style={{ listStyle: 'disc' }}>
        <li>Eres responsable de tu contraseña y de lo que se haga con tu cuenta.</li>
        <li>Debes dar datos verdaderos y tener edad legal para usar el servicio.</li>
        <li>Si compartes una pareja, la otra persona ve los datos compartidos y puede editarlos.</li>
      </ul>

      <h2>Uso aceptable</h2>
      <p>No uses Aduo para fines ilegales, para intentar acceder a datos de otras personas ni para afectar el servicio.</p>

      <h2>Disponibilidad y responsabilidad</h2>
      <p>
        Hacemos lo posible por mantener el servicio disponible y tus datos a salvo, pero se ofrece «tal cual», sin
        garantías. No somos responsables por decisiones tomadas con base en la información de la app ni por pérdidas
        derivadas de interrupciones del servicio.
      </p>

      <h2>Cuenta y datos</h2>
      <p>
        Puedes dejar de usar Aduo cuando quieras. Para saber cómo tratamos tus datos, lee la{' '}
        <Link href="/privacidad">política de privacidad</Link>.
      </p>

      <h2>Cambios</h2>
      <p>Podemos actualizar estos términos; la fecha de arriba indica la última versión.</p>

      <p>
        <Link href="/privacidad">Política de privacidad</Link> · <Link href="/login">Volver</Link>
      </p>
    </article>
  );
}
