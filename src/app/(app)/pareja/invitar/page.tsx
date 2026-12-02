import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck, Hourglass, UserMinus, UserPlus } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { partnerState, partnerStatusLabel, pendingPartnerText } from '@/lib/profile';
import { requireMembership } from '@/lib/session';
import { InviteCode } from './InviteCode';

export const metadata: Metadata = { title: 'Invitar a tu pareja' };

export default async function InvitePage({ searchParams }: { searchParams: Promise<{ nuevo?: string }> }) {
  const [{ members, formerMembers, user }, params] = await Promise.all([requireMembership(), searchParams]);
  const isNew = params.nuevo === '1';
  const partner = partnerState(members, user.id, formerMembers);
  const StatusIcon =
    partner.kind === 'complete'
      ? BadgeCheck
      : partner.kind === 'pending'
        ? Hourglass
        : partner.kind === 'left'
          ? UserMinus
          : UserPlus;

  return (
    <>
      <PageHeader title="Invita a tu pareja" />
      <PageMain>
        {isNew ? (
          <p className="text-muted" role="status">
            Listo, su presupuesto está creado. Ahora invita a tu pareja para que registren gastos juntos.
          </p>
        ) : null}
        <section className="card flex items-center gap-3" aria-labelledby="h-estado">
          <StatusIcon size={28} className={partner.kind === 'complete' ? 'flex-none text-ok' : 'flex-none text-accent'}
            aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id="h-estado" className="text-[13px] font-semibold text-muted">
              Estado de la pareja
            </h2>
            <p className="font-bold">{partnerStatusLabel(partner)}</p>
            {partner.kind === 'pending' ? (
              <p className="text-[13px] font-semibold text-muted">{pendingPartnerText(partner.name)}</p>
            ) : null}
          </div>
        </section>
        {/* Cupo = miembros ACTIVOS (1100). Las invitaciones anteriores se borraron al salir: se genera un codigo nuevo. */}
        {members.length < 2 ? <InviteCode /> : null}
        <Link href="/" className="btn btn-ghost justify-self-center">
          {isNew ? 'Hacerlo después' : 'Volver al inicio'}
        </Link>
      </PageMain>
    </>
  );
}
