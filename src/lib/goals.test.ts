import { describe, expect, it } from 'vitest';
import { addMonthsToYm, contributionsByMember, goalProgress, monthsBetweenInclusive, ymLabel } from './goals';

const base = { targetCents: 1_000_000, contributedCents: 0, targetDate: null, plannedMonthlyCents: 0, today: '2026-12-16' };

describe('meses', () => {
  it('cuenta el mes actual y el de la fecha', () => {
    expect(monthsBetweenInclusive('2026-12-16', '2027-06-30')).toBe(7);
    expect(monthsBetweenInclusive('2026-12-16', '2026-12-31')).toBe(1);
    expect(monthsBetweenInclusive('2026-12-16', '2026-11-30')).toBe(0);
  });
  it('suma meses cruzando anios y rotula', () => {
    expect(addMonthsToYm('2026-12-16', 0)).toBe('2026-12');
    expect(addMonthsToYm('2026-12-16', 3)).toBe('2027-03');
    expect(ymLabel('2027-06')).toBe('jun 2027');
  });
});

describe('goalProgress', () => {
  it('sin aportes: 0 %, falta todo', () => {
    const p = goalProgress(base);
    expect(p).toMatchObject({ pct: 0, remainingCents: 1_000_000, achieved: false, monthsLeft: null, overdue: false });
    expect(p.suggestedMonthlyCents).toBeNull();
  });
  it('porcentaje entero que nunca marca 100 antes de lograrla', () => {
    expect(goalProgress({ ...base, contributedCents: 250_000 }).pct).toBe(25);
    expect(goalProgress({ ...base, contributedCents: 999_999 }).pct).toBe(99);
  });
  it('lograda al llegar o pasarse de la meta', () => {
    const p = goalProgress({ ...base, contributedCents: 1_000_000 });
    expect(p).toMatchObject({ pct: 100, achieved: true, remainingCents: 0, suggestedMonthlyCents: null, projectedMonth: null });
    expect(goalProgress({ ...base, contributedCents: 1_200_000 }).remainingCents).toBe(0);
  });
  it('con fecha: aporte mensual sugerido redondeado hacia arriba', () => {
    const p = goalProgress({ ...base, targetDate: '2027-06-30', contributedCents: 100_000 });
    expect(p.monthsLeft).toBe(7);
    expect(p.suggestedMonthlyCents).toBe(Math.ceil(900_000 / 7));
  });
  it('fecha vencida y sin lograr: atrasada, sin sugerencia', () => {
    const p = goalProgress({ ...base, targetDate: '2026-11-30', contributedCents: 100_000 });
    expect(p).toMatchObject({ overdue: true, monthsLeft: 0, suggestedMonthlyCents: null });
  });
  it('fecha vencida pero lograda: no esta atrasada', () => {
    expect(goalProgress({ ...base, targetDate: '2026-11-30', contributedCents: 1_000_000 }).overdue).toBe(false);
  });
  it('proyeccion segun el aporte planeado', () => {
    const p = goalProgress({ ...base, plannedMonthlyCents: 250_000 });
    expect(p.projectedMonth).toBe('2027-03'); // 4 aportes: dic, ene, feb, mar
  });
  it('en camino si el plan alcanza antes de la fecha', () => {
    expect(goalProgress({ ...base, targetDate: '2027-06-30', plannedMonthlyCents: 150_000 }).onTrack).toBe(true);
    expect(goalProgress({ ...base, targetDate: '2027-06-30', plannedMonthlyCents: 100_000 }).onTrack).toBe(false);
    expect(goalProgress({ ...base, plannedMonthlyCents: 100_000 }).onTrack).toBeNull();
  });
  it('protege contra metas o aportes invalidos', () => {
    expect(goalProgress({ ...base, targetCents: 0, contributedCents: -5 }).pct).toBe(0);
  });
});

describe('contributionsByMember', () => {
  it('suma por persona', () => {
    expect(
      contributionsByMember([
        { contributedBy: 'a', amountCents: 100 },
        { contributedBy: 'b', amountCents: 50 },
        { contributedBy: 'a', amountCents: 25 },
      ]),
    ).toEqual({ a: 125, b: 50 });
  });
});
