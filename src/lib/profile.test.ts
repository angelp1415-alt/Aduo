import { describe, expect, it } from 'vitest';
import {
  PROFILE_PATH,
  completedMembers,
  incomeHeading,
  isActiveMember,
  isReservedName,
  leftPartnerText,
  memberLabel,
  partnerState,
  partnerStatusLabel,
  pendingPartnerText,
  profilePrefill,
  profileRedirect,
  splitMembers,
  type CoupleMemberLite,
} from './profile';

const ME = 'user-me';
const member = (user_id: string, display_name: string, profile_completed: boolean): CoupleMemberLite => ({
  user_id,
  display_name,
  profile_completed,
});

describe('isReservedName', () => {
  it('detecta «Pareja» sin importar mayusculas ni espacios en los bordes', () => {
    for (const n of ['Pareja', 'pareja', 'PAREJA', '  Pareja ', '\tpArEjA\n']) expect(isReservedName(n), n).toBe(true);
  });
  it('no marca nombres reales ni parecidos', () => {
    for (const n of ['Ana', 'Pareja de Ana', 'Parej', 'Pa reja', '']) expect(isReservedName(n), n).toBe(false);
  });
  it('detecta variantes invisibles: espacios Unicode, ancho cero y ancho completo (auditoria-03 L-1)', () => {
    const variants = [
      'Pareja ', // NBSP
      '　Pareja', // espacio ideografico
      'Pareja ', // espacio fino
      'Pareja ',
      ' Pareja',
      'Pareja ',
      'Pareja​', // ancho cero al final
      'Pa​reja', // ancho cero en medio
      '﻿Pareja',
      'Pare⁠ja',
      'Ｐａｒｅｊａ', // Ｐａｒｅｊａ (ancho completo, NFKC)
    ];
    for (const n of variants) expect(isReservedName(n), JSON.stringify(n)).toBe(true);
  });
});

describe('profileRedirect (sin bucles)', () => {
  it('perfil pendiente dentro de la app -> pantalla de perfil', () => {
    expect(profileRedirect(false, 'app')).toBe(PROFILE_PATH);
  });
  it('perfil pendiente en la pantalla de perfil -> se queda', () => {
    expect(profileRedirect(false, 'profile')).toBeNull();
  });
  it('perfil completo en la app -> se queda', () => {
    expect(profileRedirect(true, 'app')).toBeNull();
  });
  it('perfil completo en la pantalla de perfil -> inicio', () => {
    expect(profileRedirect(true, 'profile')).toBe('/');
  });
  it('el destino nunca lleva a la misma ubicacion (no hay ciclo de dos saltos)', () => {
    for (const completed of [true, false]) {
      const fromApp = profileRedirect(completed, 'app');
      if (fromApp) expect(profileRedirect(completed, 'profile')).toBeNull();
      const fromProfile = profileRedirect(completed, 'profile');
      if (fromProfile) expect(profileRedirect(completed, 'app')).toBeNull();
    }
  });
});

describe('partnerState y textos', () => {
  it('sin pareja unida: "Aún no se ha unido"', () => {
    const s = partnerState([member(ME, 'Ana', true)], ME);
    expect(s).toEqual({ kind: 'alone' });
    expect(partnerStatusLabel(s)).toBe('Aún no se ha unido');
  });
  it('se unio pero falta su perfil: no expone el nombre provisional', () => {
    const s = partnerState([member(ME, 'Ana', true), member('u2', 'Pareja', false)], ME);
    expect(s).toEqual({ kind: 'pending', name: null });
    expect(partnerStatusLabel(s)).toBe('Se unió, falta su ingreso');
    expect(pendingPartnerText(null)).toBe('Esperando que tu pareja ponga su ingreso');
    expect(pendingPartnerText(null)).not.toContain('Pareja');
  });
  it('pendiente con nombre distinto del provisional lo muestra', () => {
    const s = partnerState([member(ME, 'Ana', true), member('u2', 'Luis', false)], ME);
    expect(s.kind === 'pending' && pendingPartnerText(s.name)).toBe('Esperando que Luis ponga su ingreso');
  });
  it('ambos completos: "Pareja completa"', () => {
    const s = partnerState([member(ME, 'Ana', true), member('u2', 'Luis', true)], ME);
    expect(s).toEqual({ kind: 'complete', name: 'Luis' });
    expect(partnerStatusLabel(s)).toBe('Pareja completa');
  });
  it('vale desde la vista de cualquiera de los dos', () => {
    const members = [member(ME, 'Ana', true), member('u2', 'Luis', true)];
    expect(partnerState(members, 'u2')).toEqual({ kind: 'complete', name: 'Ana' });
  });
});

describe('totales del mes', () => {
  it('completedMembers deja fuera al pendiente', () => {
    const members = [member(ME, 'Ana', true), member('u2', 'Pareja', false)];
    expect(completedMembers(members).map((m) => m.user_id)).toEqual([ME]);
  });
  it('"Total de los dos" solo con ambos completos', () => {
    expect(incomeHeading([{ profile_completed: true }, { profile_completed: true }])).toBe('Total de los dos');
    expect(incomeHeading([{ profile_completed: true }, { profile_completed: false }])).toBe('Tu ingreso');
    expect(incomeHeading([{ profile_completed: true }])).toBe('Tu ingreso');
  });
});

const gone = (user_id: string, display_name: string, left_at: string): CoupleMemberLite => ({
  ...member(user_id, display_name, true),
  left_at,
});

describe('miembros activos y exmiembros (1100)', () => {
  it('isActiveMember: sin left_at (null o ausente) es activo', () => {
    expect(isActiveMember({ left_at: null })).toBe(true);
    expect(isActiveMember({})).toBe(true);
    expect(isActiveMember({ left_at: '2026-12-02T10:00:00Z' })).toBe(false);
  });
  it('splitMembers separa activos de exmiembros y ordena a los que salieron por fecha', () => {
    const rows = [
      member(ME, 'Ana', true),
      gone('u3', 'Rosa', '2026-12-05T00:00:00Z'),
      gone('u2', 'Luis', '2026-12-01T00:00:00Z'),
    ];
    const { active, former } = splitMembers(rows);
    expect(active.map((m) => m.user_id)).toEqual([ME]);
    expect(former.map((m) => m.user_id)).toEqual(['u2', 'u3']);
  });
  it('memberLabel marca (ya no está) solo a quien salio', () => {
    expect(memberLabel('Luis', false)).toBe('Luis');
    expect(memberLabel('Luis', true)).toBe('Luis (ya no está)');
  });
});

describe('partnerState con exmiembros (1100)', () => {
  it('un activo + un exmiembro -> left con su nombre', () => {
    const s = partnerState([member(ME, 'Ana', true)], ME, [gone('u2', 'Luis', '2026-12-01T00:00:00Z')]);
    expect(s).toEqual({ kind: 'left', name: 'Luis' });
    expect(partnerStatusLabel(s)).toBe('Tu pareja salió');
    expect(leftPartnerText('Luis')).toBe(
      'Luis salió de la pareja. Los gastos que pagó se conservan. Invita a otra persona cuando quieras.',
    );
  });
  it('si quien salio nunca puso nombre real no se muestra el provisional', () => {
    const s = partnerState([member(ME, 'Ana', true)], ME, [gone('u2', 'Pareja', '2026-12-01T00:00:00Z')]);
    expect(s).toEqual({ kind: 'left', name: null });
    expect(leftPartnerText(null)).toMatch(/^Tu pareja salió de la pareja./);
  });
  it('con varios exmiembros usa al ultimo que salio', () => {
    const former = [gone('u2', 'Luis', '2026-11-01T00:00:00Z'), gone('u3', 'Rosa', '2026-12-01T00:00:00Z')];
    expect(partnerState([member(ME, 'Ana', true)], ME, former)).toEqual({ kind: 'left', name: 'Rosa' });
  });
  it('sin exmiembros sigue siendo alone; un activo nuevo gana sobre el exmiembro', () => {
    expect(partnerState([member(ME, 'Ana', true)], ME, [])).toEqual({ kind: 'alone' });
    const former = [gone('u2', 'Luis', '2026-12-01T00:00:00Z')];
    expect(partnerState([member(ME, 'Ana', true), member('u4', 'Marta', true)], ME, former)).toEqual({
      kind: 'complete',
      name: 'Marta',
    });
    expect(partnerState([member(ME, 'Ana', true), member('u4', 'Pareja', false)], ME, former)).toEqual({
      kind: 'pending',
      name: null,
    });
  });
  it('un miembro con left_at que se cuele en la lista de activos se ignora', () => {
    const s = partnerState([member(ME, 'Ana', true), gone('u2', 'Luis', '2026-12-01T00:00:00Z')], ME);
    expect(s).toEqual({ kind: 'alone' });
  });
  it('los totales usan solo activos: con un solo activo el rotulo es Tu ingreso', () => {
    const { active } = splitMembers([member(ME, 'Ana', true), gone('u2', 'Luis', '2026-12-01T00:00:00Z')]);
    expect(incomeHeading(active)).toBe('Tu ingreso');
    expect(completedMembers(active).map((m) => m.user_id)).toEqual([ME]);
  });
});

describe('profilePrefill (reingreso)', () => {
  it('fila nueva con nombre provisional: sin prefill', () => {
    expect(profilePrefill({ display_name: 'Pareja', monthly_income: 0 })).toBeNull();
    expect(profilePrefill({ display_name: '  pareja​ ', monthly_income: '0.00' })).toBeNull();
    expect(profilePrefill({ display_name: '   ', monthly_income: 100 })).toBeNull();
  });
  it('fila reactivada conserva nombre e ingreso reales', () => {
    expect(profilePrefill({ display_name: ' Luis ', monthly_income: 45000.5 })).toEqual({
      displayName: 'Luis',
      incomeCents: 4500050,
    });
    expect(profilePrefill({ display_name: 'Luis', monthly_income: '0.00' })).toEqual({ displayName: 'Luis', incomeCents: 0 });
  });
});
