import { describe, expect, it } from 'vitest';
import { addDays, dayLabel, isValidIsoDate, monthOfDate, shortDate, todayIn } from './dates';

const todayInRD = (now: Date) => todayIn('America/Santo_Domingo', now);

describe('todayIn con zona de otras parejas', () => {
  it('23:30 en Santo Domingo ya es el dia siguiente en Madrid', () => {
    const now = new Date('2026-11-27T03:30:00Z'); // 26 nov 23:30 en RD (UTC-4) = 27 nov 04:30 en Madrid (UTC+1)
    expect(todayIn('America/Santo_Domingo', now)).toBe('2026-11-26');
    expect(todayIn('Europe/Madrid', now)).toBe('2026-11-27');
  });
  it('Ciudad de Mexico va un dia atras de Madrid a las 06:30 UTC', () => {
    const now = new Date('2026-11-27T05:30:00Z');
    expect(todayIn('America/Mexico_City', now)).toBe('2026-11-26');
    expect(todayIn('Europe/Madrid', now)).toBe('2026-11-27');
  });
  it('horario de verano: Nueva York cambia de UTC-4 a UTC-5 el 1 nov 2026', () => {
    expect(todayIn('America/New_York', new Date('2026-10-31T03:30:00Z'))).toBe('2026-10-30'); // 23:30 EDT
    expect(todayIn('America/New_York', new Date('2026-11-02T04:30:00Z'))).toBe('2026-11-01'); // 23:30 EST
  });
  it('UTC', () => {
    expect(todayIn('UTC', new Date('2026-11-27T00:00:00Z'))).toBe('2026-11-27');
  });
});

describe('todayIn America/Santo_Domingo (UTC-4 sin horario de verano)', () => {
  it('mediodia UTC es el mismo dia en RD', () => {
    expect(todayInRD(new Date('2026-11-26T12:00:00Z'))).toBe('2026-11-26');
  });
  it('cruce de medianoche UTC: 00:30 UTC del 27 sigue siendo el 26 en RD', () => {
    expect(todayInRD(new Date('2026-11-27T00:30:00Z'))).toBe('2026-11-26');
  });
  it('a las 03:59:59 UTC todavia es el dia anterior; a las 04:00:00 UTC cambia', () => {
    expect(todayInRD(new Date('2026-11-27T03:59:59Z'))).toBe('2026-11-26');
    expect(todayInRD(new Date('2026-11-27T04:00:00Z'))).toBe('2026-11-27');
  });
  it('fin de mes y de año: 31 dic 23:00 en RD = 01 ene 03:00 UTC', () => {
    expect(todayInRD(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12-31');
    expect(todayInRD(new Date('2027-01-01T04:00:00Z'))).toBe('2027-01-01');
  });
  it('contrasta con el default UTC de la BD (el bug que evita)', () => {
    const now = new Date('2026-11-27T01:00:00Z'); // 9 pm del 26 en RD
    expect(now.toISOString().slice(0, 10)).toBe('2026-11-27'); // lo que haria current_date
    expect(todayInRD(now)).toBe('2026-11-26');
  });
});

describe('isValidIsoDate / addDays / monthOfDate', () => {
  it('valida fechas reales', () => {
    expect(isValidIsoDate('2026-02-28')).toBe(true);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('26-1-1')).toBe(false);
    expect(isValidIsoDate('')).toBe(false);
  });
  it('suma dias cruzando mes y año', () => {
    expect(addDays('2026-11-01', -1)).toBe('2026-10-31');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
  });
  it('monthOfDate devuelve el dia 1', () => {
    const d = monthOfDate('2026-11-26');
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 10, 1]);
  });
  it('shortDate', () => {
    expect(shortDate('2026-11-26')).toBe('jue 26 nov');
  });
  it('dayLabel', () => {
    expect(dayLabel('2026-11-26', '2026-11-26')).toBe('Hoy');
    expect(dayLabel('2026-11-25', '2026-11-26')).toBe('Ayer');
    expect(dayLabel('2026-11-18', '2026-11-26')).toBe('mié 18 nov');
  });
});
