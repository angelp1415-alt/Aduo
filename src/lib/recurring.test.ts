import { describe, expect, it } from 'vitest';
import {
  addMonths,
  dayLabelOf,
  dueDateFor,
  pendingOccurrences,
  resolvedKey,
  startMonthAfter,
  upcomingOccurrences,
  type RecurringItem,
} from './recurring';

const item = (over: Partial<RecurringItem> = {}): RecurringItem => ({
  id: 'r1',
  isActive: true,
  dayOfMonth: 5,
  startMonth: '2026-10-01',
  ...over,
});

describe('fechas', () => {
  it('suma meses cruzando anios', () => {
    expect(addMonths('2026-11-01', 3)).toBe('2027-02-01');
    expect(addMonths('2026-01-01', -2)).toBe('2025-11-01');
  });
  it('ajusta el dia al largo del mes', () => {
    expect(dueDateFor('2026-04-01', 31)).toBe('2026-04-30');
    expect(dueDateFor('2026-02-01', 30)).toBe('2026-02-28');
    expect(dueDateFor('2028-02-01', 31)).toBe('2028-02-29');
    expect(dueDateFor('2026-12-01', 5)).toBe('2026-12-05');
  });
  it('el mes de inicio al repetir un gasto es el siguiente', () => {
    expect(startMonthAfter('2026-12-15')).toBe('2027-01-01');
    expect(startMonthAfter('2026-01-31')).toBe('2026-02-01');
  });
  it('rotulos', () => {
    expect(dayLabelOf(5)).toBe('el 5 de cada mes');
    expect(dayLabelOf(31)).toBe('el último día de cada mes');
  });
});

describe('pendingOccurrences', () => {
  it('un fijo vencido y sin resolver aparece con sus dias de atraso', () => {
    const r = pendingOccurrences([item({ startMonth: '2026-12-01' })], new Set(), '2026-12-16');
    expect(r).toEqual([{ recurringId: 'r1', dueMonth: '2026-12-01', dueDate: '2026-12-05', daysOverdue: 11 }]);
  });
  it('vence hoy: cuenta como pendiente con 0 dias', () => {
    const r = pendingOccurrences([item({ dayOfMonth: 16, startMonth: '2026-12-01' })], new Set(), '2026-12-16');
    expect(r[0]?.daysOverdue).toBe(0);
  });
  it('todavia no vence este mes: no aparece', () => {
    expect(pendingOccurrences([item({ dayOfMonth: 20, startMonth: '2026-12-01' })], new Set(), '2026-12-16')).toEqual([]);
  });
  it('lo ya resuelto no vuelve a salir', () => {
    const resolved = new Set([resolvedKey('r1', '2026-12-01')]);
    expect(pendingOccurrences([item({ startMonth: '2026-12-01' })], resolved, '2026-12-16')).toEqual([]);
  });
  it('revisa como maximo 2 meses atras y respeta el mes de inicio', () => {
    const r = pendingOccurrences([item({ startMonth: '2026-01-01' })], new Set(), '2026-12-16');
    expect(r.map((x) => x.dueMonth)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    const late = pendingOccurrences([item({ startMonth: '2026-12-01' })], new Set(), '2026-12-16');
    expect(late.map((x) => x.dueMonth)).toEqual(['2026-12-01']);
  });
  it('un fijo que empieza el mes que viene no genera nada', () => {
    expect(pendingOccurrences([item({ startMonth: '2027-01-01' })], new Set(), '2026-12-16')).toEqual([]);
  });
  it('los pausados se ignoran', () => {
    expect(pendingOccurrences([item({ isActive: false, startMonth: '2026-12-01' })], new Set(), '2026-12-16')).toEqual([]);
  });
  it('ordena por fecha y ajusta el dia 31 en meses cortos', () => {
    const r = pendingOccurrences(
      [item({ id: 'b', dayOfMonth: 31, startMonth: '2026-11-01' }), item({ id: 'a', dayOfMonth: 1, startMonth: '2026-11-01' })],
      new Set(),
      '2026-12-16',
    );
    expect(r.map((x) => `${x.recurringId}:${x.dueDate}`)).toEqual(['a:2026-11-01', 'b:2026-11-30', 'a:2026-12-01']);
  });
});

describe('upcomingOccurrences', () => {
  it('avisa lo que vence en los proximos 7 dias', () => {
    const r = upcomingOccurrences([item({ dayOfMonth: 20, startMonth: '2026-12-01' })], new Set(), '2026-12-16');
    expect(r).toEqual([{ recurringId: 'r1', dueMonth: '2026-12-01', dueDate: '2026-12-20', daysUntil: 4 }]);
  });
  it('no avisa lo lejano, lo de hoy, ni lo ya resuelto', () => {
    expect(upcomingOccurrences([item({ dayOfMonth: 28, startMonth: '2026-12-01' })], new Set(), '2026-12-16')).toEqual([]);
    expect(upcomingOccurrences([item({ dayOfMonth: 16, startMonth: '2026-12-01' })], new Set(), '2026-12-16')).toEqual([]);
    const resolved = new Set([resolvedKey('r1', '2026-12-01')]);
    expect(upcomingOccurrences([item({ dayOfMonth: 20, startMonth: '2026-12-01' })], resolved, '2026-12-16')).toEqual([]);
  });
});
