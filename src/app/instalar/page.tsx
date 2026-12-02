import type { Metadata } from 'next';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { InstallGuide } from './InstallGuide';

export const metadata: Metadata = { title: 'Instalar' };

export default function InstallPage() {
  return (
    <>
      <PageHeader title="Instala Pareja en tu teléfono" />
      <PageMain>
        <p className="text-muted">Ábrela como una app, sin barra del navegador, y anota gastos en segundos.</p>
        <InstallGuide />
        <section className="card grid gap-3" aria-labelledby="h-tema">
          <h2 id="h-tema">Tema</h2>
          <ThemeToggle />
        </section>
        <p className="footer-motto">Disciplina hoy, tranquilidad mañana</p>
      </PageMain>
    </>
  );
}
