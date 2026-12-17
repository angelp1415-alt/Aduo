import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck, Bell, Globe, Hourglass, PiggyBank, ShieldAlert, UserMinus, UserPlus, Users } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { currentMonth, monthLabel } from '@/lib/budget';
import { currencyName } from '@/lib/currency';
import { pctInputValue } from '@/lib/finance';
import { loadSettingsForMonth } from '@/lib/finance-data';
import { incomesForMonth, monthIso } from '@/lib/income';
import { getMoneyFormat } from '@/lib/money-server';
import { completedMembers, memberLabel } from '@/lib/profile';
import { requireMembership } from '@/lib/session';
import { pushConfigured } from '@/lib/push';
import { toCents } from '@/lib/money';
import { FinanceSettingsForm } from './FinanceSettingsForm';
import { PushSettings, type PushPrefsView } from './PushSettings';
import { ResetSpace } from './ResetSpace';
import { LeaveCoupleButton } from './LeaveCoupleButton';

export const metadata: Metadata = { title: 'Ajustes' };

/**
 * Ajustes (1100). Vive dentro de (app): el layout ya exige sesion, pareja activa y perfil completo.
 * "Tu pareja" lista SOLO a los miembros activos con su estado; quien salio aparece aparte, solo para dar contexto.
 */
export default async function SettingsPage() {
  const { supabase, coupleId, coupleName, couple, members, formerMembers, user, profileCompleted, isPersonal } = await requireMembership();
  const money = await getMoneyFormat();

  // Avisos push (2100): solo con otra persona en la pareja y con las claves del servidor configuradas.
  const showPush = !isPersonal && pushConfigured();
  let pushPrefs: PushPrefsView = { onExpense: true, onRecurring: true, onGoal: true, showAmounts: true, minAmount: '' };
  if (showPush) {
    const { data: p } = await supabase
      .from('notification_prefs')
      .select('on_expense, on_recurring, on_goal, show_amounts, min_amount')
      .eq('user_id', user.id)
      .maybeSingle();
    if (p) {
      pushPrefs = {
        onExpense: p.on_expense,
        onRecurring: p.on_recurring,
        onGoal: p.on_goal,
        showAmounts: p.show_amounts,
        minAmount: toCents(p.min_amount) > 0 ? money.input(toCents(p.min_amount)) : '',
      };
    }
  }

  // Fondo comun (1300): lo que rige HOY y los ingresos del mes en curso (los mismos que ya ve la pareja en Presupuesto).
  const month = currentMonth(couple.timeZone);
  const monthStr = monthIso(month);
  const [settings, incomeRes] = await Promise.all([
    loadSettingsForMonth(supabase, coupleId, monthStr),
    supabase
      .from('v_member_monthly_income')
      .select('month, member_id, display_name, base_income, replace_amount, added, subtracted, effective_income')
      .eq('couple_id', coupleId)
      .eq('month', monthStr),
  ]);
  if (incomeRes.error) throw new Error('No se pudieron cargar los ingresos');
  const incomes = incomesForMonth(completedMembers(members), incomeRes.data, monthStr).map((i) => ({
    userId: i.userId,
    displayName: i.displayName,
    isMe: i.userId === user.id,
    incomeCents: i.effectiveCents,
  }));

  return (
    <>
      <PageHeader title="Ajustes" subtitle={isPersonal ? 'Personal' : coupleName} />
      <PageMain>
        <section className="card grid gap-3" aria-labelledby="h-pareja">
          <div className="flex items-center gap-3">
            <span className="icon-box" aria-hidden="true">
              <Users size={24} />
            </span>
            <h2 id="h-pareja">{isPersonal ? 'Tu cuenta' : 'Tu pareja'}</h2>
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
              {isPersonal ? 'Compartir con mi pareja' : 'Invitar a tu pareja'}
            </Link>
          ) : null}
        </section>

        {isPersonal && settings.isDefault ? null : (
        <section className="card grid gap-3" aria-labelledby="h-fondo" id="fondo-comun">
          <div className="flex items-center gap-3">
            <span className="icon-box" aria-hidden="true">
              <PiggyBank size={24} />
            </span>
            <h2 id="h-fondo">Fondo común y reparto</h2>
          </div>
          <p className="text-muted">
            Cada uno aporta un porcentaje de su ingreso del mes; la suma es el disponible para gastos. Además pueden
            repartir los gastos de las categorías compartidas.
          </p>
          {profileCompleted ? (
            <FinanceSettingsForm
              // Remonta el formulario si la configuracion cambia (p. ej. tu pareja la cambia y la pantalla se refresca).
              key={`${settings.pctHundredths}-${settings.mode}`}
              monthLabel={monthLabel(month)}
              initialPct={pctInputValue(settings.pctHundredths)}
              initialMode={settings.mode}
              neverConfigured={settings.isDefault}
              incomes={incomes}
            />
          ) : (
            <p className="flex items-start gap-2 rounded-md bg-warn-soft px-3 py-3 font-semibold" role="status">
              <Hourglass size={22} className="mt-0.5 flex-none text-warn" aria-hidden="true" />
              Completa tu nombre e ingreso para poder cambiar el fondo común.
            </p>
          )}
        </section>
        )}

        {showPush ? (
          <section className="card grid gap-3" aria-labelledby="h-avisos">
            <div className="flex items-center gap-3">
              <span className="icon-box" aria-hidden="true">
                <Bell size={24} />
              </span>
              <h2 id="h-avisos">Avisos</h2>
            </div>
            <p className="text-muted">Recibe una notificación cuando tu pareja registre un pago, aunque no tengas Aduo abierta.</p>
            <PushSettings initial={pushPrefs} />
          </section>
        ) : null}

        <section className="card grid gap-3" aria-labelledby="h-moneda">
          <div className="flex items-center gap-3">
            <span className="icon-box" aria-hidden="true">
              <Globe size={24} />
            </span>
            <h2 id="h-moneda">Moneda</h2>
          </div>
          <dl className="grid gap-2">
            <div>
              <dt className="text-[13px] font-semibold text-muted">Moneda</dt>
              <dd className="font-bold">
                {currencyName(couple.currency, money.locale)} ({couple.currency}) · ejemplo {money.format(123_450)}
              </dd>
            </div>
          </dl>
          <p className="text-[13px] font-semibold text-muted">
            Se eligió al empezar y no se puede cambiar después. Las cifras se muestran con los separadores
            del idioma de tu navegador.
          </p>
        </section>

        {isPersonal ? null : (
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
        )}

        {isPersonal ? (
          <section className="card grid gap-3" aria-labelledby="h-reinicio">
            <div className="flex items-center gap-3">
              <span className="icon-box" aria-hidden="true">
                <ShieldAlert size={24} />
              </span>
              <h2 id="h-reinicio">Empezar de cero</h2>
            </div>
            <ResetSpace partnerLeft={formerMembers.length > 0} />
          </section>
        ) : null}

        <Link href="/" className="btn btn-ghost justify-self-center">
          Volver al inicio
        </Link>
      </PageMain>
    </>
  );
}
