import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { requireMembership } from '@/lib/session';
import { InviteCode } from './InviteCode';

export const metadata: Metadata = { title: 'Invitar a tu pareja' };

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ nuevo?: string }> }) {
  const [{ members }, params] = await Promise.all([requireMembership(), searchParams]);
  const isNew = params.nuevo === '1';

  return (
    <>
      <PageHeader title="Invita a tu pareja" />
      <PageMain>
        {isNew ? (
          <p className="text-muted" role="status">
            Listo, su presupuesto está creado. Ahora invita a tu pareja para que registren gastos juntos.
          </p>
        ) : null}
        {members.length >= 2 ? (
          <div className="card flex items-center gap-3">
            <BadgeCheck size={28} className="flex-none text-ok" aria-hidden="true" />
            <p>Ya están los dos en la pareja.</p>
          </div>
        ) : (
          <InviteCode />
        )}
        <Link href="/" className="btn btn-ghost justify-self-center">
          {isNew ? 'Hacerlo después' : 'Volver al inicio'}
        </Link>
      </PageMain>
    </>
  );
}
