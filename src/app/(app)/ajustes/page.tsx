import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck, Hourglass, ShieldAlert, UserMinus, UserPlus, Users } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { memberLabel } from '@/lib/profile';
import { requireMembership } from '@/lib/session';
import { LeaveCoupleButton } from './LeaveCoupleButton';

export const metadata: Metadata = { title: 'Ajustes' };

/**
 * Ajustes (1100). Vive dentro de (app): el layout ya exige sesion, pareja activa y perfil completo.
 * "Tu pareja" lista SOLO a los miembros activos con su estado; quien salio aparece aparte, solo para dar contexto.
 */
export default async function SettingsPage() {
  const { coupleName, members, formerMembers, user } = await requireMembership();

  return (
    <>
      <PageHeader title="Ajustes" subtitle={coupleName} />
      <PageMain>
        <section className="card grid gap-3" aria-labelledby="h-pareja">
          <div className="flex items-center gap-3">
            <span className="icon-box" aria-hidden="true">
              <Users size={24} />
            </span>
            <h2 id="h-pareja">Tu pareja</h2>
          </div>
          <ul className="grid">
            {members.map((m) => {
              const isMe = m.user_id === user.id;
              const Icon = m.profile_completed ? BadgeCheck : Hourglass;
              return (
                <li
                  key={m.user_id}
                  className="flex min-h-[52px] items-center gap-3 border-t border-border py-2 first:border-t-0"
                >
                  <Icon
                    size={22}
                    className={m.profile_completed ? 'flex-none text-ok' : 'flex-none text-accent'}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate">
                      {m.profile_completed ? m.display_name : 'Aún sin nombre'}
                      {isMe ? ' (tú)' : ''}
                    </strong>
                    <span className="text-[13px] font-semibold text-muted">
                      {m.profile_completed ? 'Perfil completo' : 'Pendiente: falta su nombre e ingreso'}
                    </span>
                  </span>
                </li>
              );
            })}
            {formerMembers.map((m) => (
              <li
                key={m.user_id}
                className="flex min-h-[52px] items-center gap-3 border-t border-border py-2 text-muted"
              >
                <UserMinus size={22} className="flex-none" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate">{memberLabel(m.display_name, true)}</strong>
                  <span className="text-[13px] font-semibold">Sus gastos se conservan</span>
                </span>
              </li>
            ))}
          </ul>
          {members.length < 2 ? (
            <Link href="/pareja/invitar" className="btn btn-ghost justify-self-start">
              <UserPlus size={20} aria-hidden="true" />
              Invitar a tu pareja
            </Link>
          ) : null}
        </section>

        <section className="card grid gap-3" aria-labelledby="h-cuidado">
          <div className="flex items-center gap-3">
            <span className="icon-box" aria-hidden="true">
              <ShieldAlert size={24} />
            </span>
            <h2 id="h-cuidado">Zona de cuidado</h2>
          </div>
          <p className="text-muted">
            Si sales, dejas de ver los gastos, ingresos y metas de esta pareja. Tu pareja conserva todo y tú podrás
            crear otra pareja o unirte a otra con un código.
          </p>
          <LeaveCoupleButton activeMemberCount={members.length} />
        </section>

        <Link href="/" className="btn btn-ghost justify-self-center">
          Volver al inicio
        </Link>
      </PageMain>
    </>
  );
}
