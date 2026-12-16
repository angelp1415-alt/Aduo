import { describe, expect, it } from 'vitest';
import { PERSONAL_COUPLE_NAME } from './personal';
import {
  categorySchema,
  contributionSchema,
  goalSchema,
  financeSettingsSchema,
  setCategorySharedSchema,
  setGroupSharedSchema,
  createCoupleSchema,
  incomeAdjustmentSchema,
  joinCoupleSchema,
  moneyField,
  profileSchema,
  monthFirstField,
  updateCategorySchema,
  updateIncomeSchema,
} from './validation';
import { makeMoneyFormat } from './money';

const DOP = makeMoneyFormat('DOP', 'es-DO');
const where = { currency: 'DOP', timeZone: 'America/Santo_Domingo' };

const validAdjustment = { month: '2026-11-01', kind: 'sumar', amount: '1500', label: 'Extra', note: '' };

describe('categorySchema: monto 0 permitido', () => {
  const base = { name: 'Luz', frequency: 'mensual' };
  it('acepta 0 y vacio (=0)', () => {
    expect(categorySchema(DOP).safeParse({ ...base, planned: '0' }).data?.planned).toBe(0);
    expect(categorySchema(DOP).safeParse({ ...base, planned: '' }).data?.planned).toBe(0);
    expect(categorySchema(DOP).safeParse({ ...base, planned: '0.00' }).data?.planned).toBe(0);
  });
  it('rechaza negativos y mas de 2 decimales', () => {
    expect(categorySchema(DOP).safeParse({ ...base, planned: '-1' }).success).toBe(false);
    expect(categorySchema(DOP).safeParse({ ...base, planned: '10.999' }).success).toBe(false);
    expect(categorySchema(DOP).safeParse({ ...base, planned: 'abc' }).success).toBe(false);
  });
  it('acepta un monto normal', () => {
    expect(categorySchema(DOP).safeParse({ ...base, planned: '2,800.50' }).data?.planned).toBe(280_050);
  });
});

describe('moneyField positive (gastos) sigue exigiendo > 0', () => {
  it('rechaza 0', () => {
    expect(moneyField({ positive: true }, DOP).safeParse('0').success).toBe(false);
  });
});

describe('onboarding: nada prellenado, nombres obligatorios', () => {
  it('nombre de pareja y propio vacios dan mensaje claro', () => {
    const r = createCoupleSchema('es-DO').safeParse({ coupleName: '  ', displayName: '', income: '' });
    expect(r.success).toBe(false);
    const msgs = r.error?.issues.map((i) => i.message) ?? [];
    expect(msgs).toContain('Escribe el nombre de la pareja (es obligatorio)');
    expect(msgs).toContain('Escribe tu nombre (es obligatorio)');
  });
  it('ingreso vacio = 0', () => {
    const r = createCoupleSchema('es-DO').safeParse({ coupleName: 'Equipo', ...where, displayName: 'Ana', income: '' });
    expect(r.data?.income).toBe(0);
  });
  it('unirse solo pide el codigo; editar perfil exige nombre', () => {
    expect(joinCoupleSchema.safeParse({ code: 'ABCDE23456' }).success).toBe(true);
    expect(joinCoupleSchema.safeParse({ code: 'corto' }).success).toBe(false);
    expect(updateIncomeSchema(DOP).safeParse({ displayName: '', income: '0' }).success).toBe(false);
  });
  it('«Pareja» no se admite al editar el nombre en Presupuesto ni al crear la pareja (auditoria-03 L-1)', () => {
    for (const displayName of ['Pareja', ' pareja ', 'Pareja ', 'Pareja​']) {
      expect(updateIncomeSchema(DOP).safeParse({ displayName, income: '100' }).success, displayName).toBe(false);
      expect(
        createCoupleSchema('es-DO').safeParse({ coupleName: 'Equipo', ...where, displayName, income: '' }).success,
        displayName,
      ).toBe(false);
    }
    expect(updateIncomeSchema(DOP).safeParse({ displayName: 'Ana', income: '100' }).success).toBe(true);
  });
});

describe('monthFirstField', () => {
  it('solo el primer dia del mes', () => {
    expect(monthFirstField.safeParse('2026-11-01').success).toBe(true);
    expect(monthFirstField.safeParse('2026-11-15').success).toBe(false);
    expect(monthFirstField.safeParse('2026-13-01').success).toBe(false);
    expect(monthFirstField.safeParse('2026-11').success).toBe(false);
    expect(monthFirstField.safeParse('1999-01-01').success).toBe(false);
  });
});

describe('incomeAdjustmentSchema', () => {
  it('acepta un ajuste valido y normaliza nota vacia a null', () => {
    const r = incomeAdjustmentSchema(DOP).safeParse(validAdjustment);
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ kind: 'sumar', amount: 150_000, label: 'Extra', note: null });
  });
  it('kind valido: sumar, restar, reemplazar', () => {
    for (const kind of ['sumar', 'restar', 'reemplazar']) {
      expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, kind }).success).toBe(true);
    }
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, kind: 'multiplicar' }).success).toBe(false);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, kind: '' }).success).toBe(false);
  });
  it('monto >= 0 con maximo 2 decimales (0 valido, util para reemplazar por 0)', () => {
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, amount: '0' }).success).toBe(true);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, amount: '-5' }).success).toBe(false);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, amount: '1.234' }).success).toBe(false);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, amount: '' }).success).toBe(false);
  });
  it('label 1-80 (recortado)', () => {
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, label: '   ' }).success).toBe(false);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, label: 'a'.repeat(80) }).success).toBe(true);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, label: 'a'.repeat(81) }).success).toBe(false);
  });
  it('note hasta 500', () => {
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, note: 'n'.repeat(500) }).success).toBe(true);
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, note: 'n'.repeat(501) }).success).toBe(false);
  });
  it('mes = primer dia', () => {
    expect(incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, month: '2026-11-02' }).success).toBe(false);
  });
  it('no acepta member_id del formulario: se ignora (sale de la sesion)', () => {
    const r = incomeAdjustmentSchema(DOP).safeParse({ ...validAdjustment, member_id: 'otro', memberId: 'otro' });
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('member_id');
    expect(r.data).not.toHaveProperty('memberId');
  });
});

describe('profileSchema (perfil obligatorio de quien se une)', () => {
  it('acepta nombre real e ingreso', () => {
    const r = profileSchema(DOP).safeParse({ displayName: '  Luis ', income: '1,500.50' });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ displayName: 'Luis', income: 150050 });
  });
  it('el ingreso NO puede quedar vacio, pero 0 es valido', () => {
    const empty = profileSchema(DOP).safeParse({ displayName: 'Luis', income: '' });
    expect(empty.success).toBe(false);
    expect(profileSchema(DOP).safeParse({ displayName: 'Luis', income: '   ' }).success).toBe(false);
    expect(profileSchema(DOP).safeParse({ displayName: 'Luis', income: '0' }).data?.income).toBe(0);
  });
  it('rechaza ingresos negativos, con letras o con mas de 2 decimales', () => {
    for (const income of ['-5', 'abc', '10.999']) {
      expect(profileSchema(DOP).safeParse({ displayName: 'Luis', income }).success, income).toBe(false);
    }
  });
  it('rechaza nombre vacio o «Pareja» en cualquier forma', () => {
    for (const displayName of ['', '   ', 'Pareja', 'pareja', 'PAREJA', '  Pareja  ', ' pArEjA']) {
      expect(profileSchema(DOP).safeParse({ displayName, income: '100' }).success, displayName).toBe(false);
    }
  });
  it('acepta nombres que solo contienen la palabra', () => {
    expect(profileSchema(DOP).safeParse({ displayName: 'Pareja de Ana', income: '100' }).success).toBe(true);
  });
  it('ignora user_id/couple_id enviados en el formulario (no existen en el esquema)', () => {
    const r = profileSchema(DOP).safeParse({ displayName: 'Luis', income: '1', user_id: 'x', couple_id: 'y' });
    expect(r.data).toEqual({ displayName: 'Luis', income: 100 });
  });
});

describe('financeSettingsSchema (1300)', () => {
  it('convierte el porcentaje a centesimas y valida el modo', () => {
    expect(financeSettingsSchema.safeParse({ contributionPct: '33,33', splitMode: 'proporcional' }).data).toEqual({
      contributionPct: 3333,
      splitMode: 'proporcional',
    });
    expect(financeSettingsSchema.safeParse({ contributionPct: '0', splitMode: 'off' }).data?.contributionPct).toBe(0);
    expect(financeSettingsSchema.safeParse({ contributionPct: '100', splitMode: '50_50' }).success).toBe(true);
  });

  it('rechaza porcentaje invalido o modo desconocido, con mensaje por campo', () => {
    for (const pct of ['', '101', '-5', 'abc', '10.123']) {
      const r = financeSettingsSchema.safeParse({ contributionPct: pct, splitMode: 'off' });
      expect(r.success, pct).toBe(false);
    }
    const bad = financeSettingsSchema.safeParse({ contributionPct: '50', splitMode: 'mitad' });
    expect(bad.success).toBe(false);
    expect(financeSettingsSchema.safeParse({ splitMode: 'off' }).success).toBe(false);
    expect(financeSettingsSchema.safeParse(null).success).toBe(false);
  });

  it('ignora claves extra (couple_id, mes) en lugar de usarlas', () => {
    const r = financeSettingsSchema.safeParse({ contributionPct: '50', splitMode: 'off', couple_id: 'x', month: '2020-01-01' });
    expect(r.success).toBe(true);
    expect(r.data).not.toHaveProperty('couple_id');
    expect(r.data).not.toHaveProperty('month');
    expect(Object.keys(r.data ?? {}).every((k) => k in financeSettingsSchema.shape)).toBe(true);
  });

  it('auditoria-06: valores previos opcionales; invalidos se ignoran (no rompen el guardado)', () => {
    const ok = financeSettingsSchema.safeParse({
      contributionPct: '40',
      splitMode: 'off',
      prevContributionPct: '33,33',
      prevSplitMode: '50_50',
    });
    expect(ok.data?.prevContributionPct).toBe(3333);
    expect(ok.data?.prevSplitMode).toBe('50_50');
    const junk = financeSettingsSchema.safeParse({
      contributionPct: '40',
      splitMode: 'off',
      prevContributionPct: '999',
      prevSplitMode: 'mitad',
    });
    expect(junk.success).toBe(true);
    expect(junk.data?.prevContributionPct).toBeUndefined();
    expect(junk.data?.prevSplitMode).toBeUndefined();
  });
});

describe('updateCategorySchema: isSharedPrev (auditoria-06)', () => {
  const base = { id: '11111111-1111-4111-8111-111111111111', name: 'Luz', planned: '100', frequency: 'mensual' };
  it('lleva el valor con que se abrio el formulario; ausente = false', () => {
    expect(updateCategorySchema(DOP).safeParse({ ...base, isSharedPrev: 'true' }).data?.isSharedPrev).toBe(true);
    expect(updateCategorySchema(DOP).safeParse({ ...base, isSharedPrev: 'false' }).data?.isSharedPrev).toBe(false);
    expect(updateCategorySchema(DOP).safeParse(base).data?.isSharedPrev).toBe(false);
  });
});

describe('categorySchema: isShared (1300)', () => {
  const base = { name: 'Luz', planned: '100', frequency: 'mensual' };
  it('on/true => true; ausente u otro valor => false', () => {
    expect(categorySchema(DOP).safeParse({ ...base, isShared: 'on' }).data?.isShared).toBe(true);
    expect(categorySchema(DOP).safeParse({ ...base, isShared: 'true' }).data?.isShared).toBe(true);
    expect(categorySchema(DOP).safeParse(base).data?.isShared).toBe(false);
    expect(categorySchema(DOP).safeParse({ ...base, isShared: 'false' }).data?.isShared).toBe(false);
  });
});

describe('setCategorySharedSchema / setGroupSharedSchema (1300)', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('exigen uuid y booleano', () => {
    expect(setCategorySharedSchema.safeParse({ id, isShared: true }).success).toBe(true);
    expect(setCategorySharedSchema.safeParse({ id: 'x', isShared: true }).success).toBe(false);
    expect(setCategorySharedSchema.safeParse({ id, isShared: 'true' }).success).toBe(false);
    expect(setGroupSharedSchema.safeParse({ groupId: id, isShared: false }).success).toBe(true);
    expect(setGroupSharedSchema.safeParse({ groupId: '', isShared: false }).success).toBe(false);
  });
});

describe('createCoupleSchema: moneda y zona horaria (1500)', () => {
  const base = { coupleName: 'Equipo', displayName: 'Ana', income: '' };

  it('la moneda es obligatoria; la zona ya no se pide (se detecta)', () => {
    const r = createCoupleSchema('es-DO').safeParse(base);
    expect(r.success).toBe(false);
    const paths = r.error?.issues.map((i) => i.path[0]) ?? [];
    expect(paths).toContain('currency');
    expect(paths).not.toContain('timeZone');
  });

  it('modo Personal: el nombre interno fijo es valido y solo se piden nombre, moneda e ingreso', () => {
    const r = createCoupleSchema('es-DO').safeParse({ coupleName: PERSONAL_COUPLE_NAME, displayName: 'Ana', currency: 'DOP', income: '' });
    expect(r.success).toBe(true);
    expect(r.data?.coupleName).toBe('Mis finanzas');
  });

  it('sin zona (vacia o ausente) usa la de Santo Domingo', () => {
    for (const extra of [{}, { timeZone: '' }, { timeZone: '  ' }]) {
      const r = createCoupleSchema('es-DO').safeParse({ ...base, currency: 'USD', ...extra });
      expect(r.data?.timeZone, JSON.stringify(extra)).toBe('America/Santo_Domingo');
    }
  });

  it('rechaza monedas excluidas o desconocidas y zonas invalidas', () => {
    for (const currency of ['JPY', 'CLP', 'KWD', 'usd', 'XYZ', '']) {
      const r = createCoupleSchema('es-DO').safeParse({ ...base, currency, timeZone: 'UTC' });
      expect(r.success, currency).toBe(false);
    }
    for (const timeZone of ['Mars/Olympus', '+05:00']) {
      const r = createCoupleSchema('es-DO').safeParse({ ...base, currency: 'USD', timeZone });
      expect(r.success, timeZone).toBe(false);
    }
  });

  it('devuelve moneda y zona validas', () => {
    const r = createCoupleSchema('en-US').safeParse({ ...base, currency: 'USD', timeZone: 'America/New_York', income: '$1,250.50' });
    expect(r.data).toEqual({ coupleName: 'Equipo', displayName: 'Ana', currency: 'USD', timeZone: 'America/New_York', income: 125_050 });
  });

  it('el ingreso se interpreta con el locale de quien escribe (coma decimal en es-ES)', () => {
    const r = createCoupleSchema('es-ES').safeParse({ ...base, currency: 'EUR', timeZone: 'Europe/Madrid', income: '1.250,50 €' });
    expect(r.data?.income).toBe(125_050);
    const bad = createCoupleSchema('es-ES').safeParse({ ...base, currency: 'EUR', timeZone: 'Europe/Madrid', income: '1,234' });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.path).toEqual(['income']);
  });
});

describe('esquemas de dinero por locale (1500)', () => {
  it('categoria en EUR/es-ES: coma decimal', () => {
    const eur = makeMoneyFormat('EUR', 'es-ES');
    expect(categorySchema(eur).safeParse({ name: 'Luz', frequency: 'mensual', planned: '83,33' }).data?.planned).toBe(8_333);
    expect(categorySchema(eur).safeParse({ name: 'Luz', frequency: 'mensual', planned: '1.000' }).data?.planned).toBe(100_000);
  });
});

describe('metas de ahorro (2000)', () => {
  const money = makeMoneyFormat('DOP', 'es-DO');
  const today = '2026-12-16';
  const goalId = '11111111-1111-4111-8111-111111111111';

  it('meta valida: nombre, objetivo y fecha opcional', () => {
    const r = goalSchema(today, money).safeParse({ name: '  Viaje  ', target: '50,000', targetDate: '2027-06-30', monthly: '' });
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ name: 'Viaje', target: 5_000_000, targetDate: '2027-06-30', monthly: 0 });
    const sinFecha = goalSchema(today, money).safeParse({ name: 'Auto', target: '1000', monthly: '' });
    expect(sinFecha.success).toBe(true);
    expect(sinFecha.data?.targetDate ?? null).toBeNull();
  });
  it('rechaza nombre vacio, objetivo 0 y fecha pasada o invalida', () => {
    const bad = (over: Record<string, string>) =>
      goalSchema(today, money).safeParse({ name: 'Viaje', target: '1000', monthly: '', ...over }).success;
    expect(bad({ name: '   ' })).toBe(false);
    expect(bad({ target: '0' })).toBe(false);
    expect(bad({ targetDate: '2026-12-15' })).toBe(false);
    expect(bad({ targetDate: '2027-02-31' })).toBe(false);
    expect(bad({ targetDate: '2026-12-16' })).toBe(true);
  });
  it('aporte: monto > 0, fecha real y no futura', () => {
    const ok = contributionSchema(today, money).safeParse({ goalId, amount: '2,500.50', contributedOn: '2026-12-10', note: ' hola ' });
    expect(ok.data).toMatchObject({ amount: 250_050, contributedOn: '2026-12-10', note: 'hola' });
    const bad = (over: Record<string, string>) =>
      contributionSchema(today, money).safeParse({ goalId, amount: '10', contributedOn: '2026-12-10', ...over }).success;
    expect(bad({ amount: '0' })).toBe(false);
    expect(bad({ contributedOn: '2026-12-17' })).toBe(false);
    expect(bad({ goalId: 'no-es-uuid' })).toBe(false);
  });
});
