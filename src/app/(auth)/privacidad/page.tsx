import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Política de privacidad' };

const CONTACT = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim();

/** Política de privacidad pública (requerida por Google para publicar el inicio de sesión). Ultima revision: diciembre 2026. */
export default function PrivacyPage() {
  return (
    <article className="grid gap-4">
      <h1>Política de privacidad</h1>
      <p className="text-muted">Última actualización: diciembre de 2026.</p>
      <p>
        Aduo es una aplicación para llevar los gastos personales o de pareja. Esta política explica qué datos guardamos,
        para qué los usamos y cómo puedes controlarlos.
      </p>

      <h2>Qué datos guardamos</h2>
      <ul className="grid gap-1 pl-5" style={{ listStyle: 'disc' }}>
        <li>Tu correo electrónico y tu nombre, para crear y proteger tu cuenta.</li>
        <li>
          Si entras con Google: tu nombre y correo, que Google nos comparte con tu permiso. No pedimos tus contactos,
          tu calendario ni ningún otro dato de tu cuenta de Google.
        </li>
        <li>
          Lo que escribes en la app: ingresos, categorías de presupuesto, gastos, metas y la moneda elegida. Si usas Aduo
          en pareja, tu pareja ve estos datos compartidos.
        </li>
        <li>
          Si escaneas el código QR de una factura electrónica: el RNC del comercio y el número de comprobante, para avisarte
          si ya registraste esa factura y para sugerirte la categoría. La cámara solo se usa mientras escaneas: las
          imágenes no se guardan ni se envían a ningún servidor, el código se lee en tu dispositivo.
        </li>
      </ul>

      <h2>Para qué los usamos</h2>
      <p>
        Solo para que la app funcione: iniciar tu sesión, mostrarte tu presupuesto y tus gastos, y sincronizarlos entre
        tu dispositivo y el de tu pareja. No usamos tus datos para publicidad y no los vendemos ni los compartimos con
        terceros.
      </p>

      <p>
        Para sugerirte una categoría al escanear una factura, consultamos el listado público de contribuyentes de la DGII:
        a partir del RNC del comercio mostramos su nombre y su actividad. Esa consulta no incluye ningún dato tuyo.
      </p>

      <h2>Dónde se guardan</h2>
      <p>
        Los datos se guardan en Supabase (base de datos y autenticación) y la app se sirve desde Vercel. Ambos usan
        conexiones cifradas. Cada pareja solo puede ver sus propios datos.
      </p>

      <h2>Tus derechos</h2>
      <p>
        Puedes pedir una copia, la corrección o la eliminación de tu cuenta y de tus datos. Al salir de una pareja dejas de
        ver sus datos; los gastos que registraste se conservan para la otra persona.
        {CONTACT ? (
          <>
            {' '}
            Escríbenos a <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
          </>
        ) : null}
      </p>

      <h2>Cambios</h2>
      <p>Si cambiamos esta política, actualizaremos la fecha de arriba.</p>

      <p>
        <Link href="/terminos">Términos del servicio</Link> · <Link href="/login">Volver</Link>
      </p>
    </article>
  );
}
