import Link from 'next/link';
import { AduoLogo } from '@/components/brand/AduoMark';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="mx-auto flex min-h-dvh w-full max-w-app flex-col px-4"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top) + 32px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)',
      }}
    >
      <div className="mb-6 flex items-center">
        <AduoLogo />
      </div>
      <main id="main" className="grid gap-4">
        {children}
      </main>
      <nav aria-label="Información legal" className="mt-auto flex justify-center gap-4 pt-6 text-[13px] font-semibold text-muted">
        <Link href="/privacidad">Privacidad</Link>
        <Link href="/terminos">Términos</Link>
      </nav>
      <p className="footer-motto">Disciplina hoy, tranquilidad mañana</p>
    </div>
  );
}
