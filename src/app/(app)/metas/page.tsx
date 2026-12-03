import type { Metadata } from 'next';
import { PiggyBank } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';

export const metadata: Metadata = { title: 'Metas' };

/** Metas de ahorro - PLACEHOLDER (docs/diseno/01-pantallas.md "Pantalla 4"). */
export default function GoalsPage() {
  return (
    <>
      <PageHeader title="Metas" />
      <PageMain>
        <div className="card grid justify-items-center gap-2 py-8 text-center">
          <PiggyBank size={40} className="text-accent" aria-hidden="true" />
          <p className="font-bold">Empieza con una meta pequeña y constante.</p>
          <p className="text-muted">Ahorra, aunque sea poco.</p>
        </div>
      </PageMain>
    </>
  );
}
