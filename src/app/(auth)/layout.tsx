import { HeartHandshake } from 'lucide-react';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="mx-auto flex min-h-dvh w-full max-w-app flex-col px-4"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top) + 32px)',
        paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)',
      }}
    >
      <div className="mb-6 flex items-center gap-3">
        <span className="icon-box h-12 w-12" aria-hidden="true">
          <HeartHandshake size={28} />
        </span>
        <span className="text-xl font-extrabold">Pareja</span>
      </div>
      <main id="main" className="grid gap-4">
        {children}
      </main>
      <p className="footer-motto mt-auto">Disciplina hoy, tranquilidad mañana</p>
    </div>
  );
}
