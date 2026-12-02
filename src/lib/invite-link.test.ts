import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  INVITE_COOKIE,
  INVITE_COOKIE_MAX_AGE,
  INVITE_INTENT_COOKIE,
  INVITE_INTENT_COOKIE_MAX_AGE,
  type InviteFlowInput,
  buildInviteLink,
  classifyJoinResult,
  hasInviteIntent,
  inviteCookieOptions,
  inviteIntentValue,
  inviteCookiesToClear,
  inviteFlowDecision,
  inviteIntentCookieOptions,
  inviteNoticeMessage,
  joinRedirectPath,
  nonJoinRedirectPath,
  parseInviteCode,
} from './invite-link';
import { INVITATION_ALPHABET, invitationCodeField } from './validation';

const CODE = 'ABCDE23456';

describe('alfabeto', () => {
  it('coincide con el de create_invitation en la migracion 0400', () => {
    const sql = readFileSync('supabase/migrations/20261126000400_rpc_functions.sql', 'utf8');
    expect(sql).toContain(`v_alphabet constant text := '${INVITATION_ALPHABET}'`);
    expect(INVITATION_ALPHABET).toHaveLength(32);
  });
});

describe('parseInviteCode (formato del enlace)', () => {
  it('acepta 10 simbolos del alfabeto y normaliza a mayusculas', () => {
    expect(parseInviteCode(CODE)).toBe(CODE);
    expect(parseInviteCode('abcde23456')).toBe(CODE);
  });

  it('rechaza longitud incorrecta', () => {
    expect(parseInviteCode('')).toBeNull();
    expect(parseInviteCode('ABCDE2345')).toBeNull();
    expect(parseInviteCode('ABCDE234567')).toBeNull();
    expect(parseInviteCode('A'.repeat(500))).toBeNull();
  });

  it('rechaza simbolos fuera del alfabeto (0, O, 1, I)', () => {
    expect(parseInviteCode('ABCDE0O1I2')).toBeNull();
    expect(parseInviteCode('ABCDE23450')).toBeNull();
  });

  it('rechaza cualquier otro caracter: guiones, espacios, %xx, rutas, inyeccion', () => {
    for (const bad of ['ABCDE-23456', 'ABCDE 23456', 'ABCDE%2023', '../etc/pa', 'ABC<script>', 'ABCDE2345\n', 'ABCDE2345\u0000']) {
      expect(parseInviteCode(bad)).toBeNull();
    }
  });

  it('rechaza tipos que no son string', () => {
    expect(parseInviteCode(undefined)).toBeNull();
    expect(parseInviteCode(null)).toBeNull();
    expect(parseInviteCode(['ABCDE23456'])).toBeNull();
    expect(parseInviteCode(1234567890)).toBeNull();
  });

  it('es coherente con el formulario manual una vez normalizado', () => {
    // El formulario acepta guiones/espacios y los quita; el enlace no los acepta pero ambos terminan en el mismo codigo.
    expect(invitationCodeField.parse('abcde-23456')).toBe(CODE);
    expect(parseInviteCode(invitationCodeField.parse('abcde-23456'))).toBe(CODE);
  });
});

describe('buildInviteLink (origen del servidor, nunca de cabeceras)', () => {
  it('usa el origen configurado', () => {
    expect(buildInviteLink(CODE, 'https://pareja.example')).toBe(`https://pareja.example/unirse/${CODE}`);
  });

  it('con siteOrigin real: produccion con NEXT_PUBLIC_SITE_URL -> ese origen', () => {
    const saved = { url: process.env.NEXT_PUBLIC_SITE_URL, env: process.env.NODE_ENV };
    try {
      process.env.NEXT_PUBLIC_SITE_URL = 'https://pareja.example/ruta/ignorada';
      (process.env as Record<string, string>).NODE_ENV = 'production';
      expect(buildInviteLink(CODE)).toBe(`https://pareja.example/unirse/${CODE}`);
    } finally {
      restore(saved);
    }
  });

  it('produccion sin NEXT_PUBLIC_SITE_URL -> sin enlace (null), nunca un origen inventado', () => {
    const saved = { url: process.env.NEXT_PUBLIC_SITE_URL, env: process.env.NODE_ENV };
    try {
      delete process.env.NEXT_PUBLIC_SITE_URL;
      (process.env as Record<string, string>).NODE_ENV = 'production';
      expect(buildInviteLink(CODE)).toBeNull();
    } finally {
      restore(saved);
    }
  });

  it('desarrollo sin variable -> localhost:3000', () => {
    const saved = { url: process.env.NEXT_PUBLIC_SITE_URL, env: process.env.NODE_ENV };
    try {
      delete process.env.NEXT_PUBLIC_SITE_URL;
      (process.env as Record<string, string>).NODE_ENV = 'development';
      expect(buildInviteLink(CODE)).toBe(`http://localhost:3000/unirse/${CODE}`);
    } finally {
      restore(saved);
    }
  });

  it('sin origen confiable no hay enlace (no se infiere de nada mas)', () => {
    expect(buildInviteLink(CODE, null)).toBeNull();
  });

  it('no construye enlaces con un codigo mal formado', () => {
    expect(buildInviteLink('../../x', 'https://pareja.example')).toBeNull();
    expect(buildInviteLink('ABCDE-23456', 'https://pareja.example')).toBeNull();
  });

  it('el enlace no contiene query ni hash', () => {
    const url = new URL(buildInviteLink(CODE, 'https://pareja.example') as string);
    expect(url.search).toBe('');
    expect(url.hash).toBe('');
  });
});

function restore(saved: { url: string | undefined; env: string | undefined }) {
  if (saved.url === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = saved.url;
  (process.env as Record<string, string | undefined>).NODE_ENV = saved.env;
}

describe('inviteCookieOptions', () => {
  it('httpOnly, lax, path=/, ~1 h; secure solo en produccion', () => {
    const prod = inviteCookieOptions('production');
    expect(prod).toMatchObject({ httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: INVITE_COOKIE_MAX_AGE });
    expect(INVITE_COOKIE_MAX_AGE).toBe(3600);
    expect(inviteCookieOptions('development').secure).toBe(false);
  });
});

describe('inviteIntentCookieOptions', () => {
  it('httpOnly, lax, path=/, 15 min; secure solo en produccion', () => {
    expect(INVITE_INTENT_COOKIE_MAX_AGE).toBe(900);
    expect(inviteIntentCookieOptions('production')).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      secure: true,
      path: '/',
      maxAge: 900,
    });
    expect(inviteIntentCookieOptions('development').secure).toBe(false);
  });
  it('los nombres de las dos cookies son distintos', () => {
    expect(INVITE_INTENT_COOKIE).not.toBe(INVITE_COOKIE);
  });
});

describe('intencion atada al usuario (auditoria-04 L-1)', () => {
  const A = '11111111-2222-4333-8444-555555555555';
  const B = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  it('el valor es el uuid del usuario; ids no uuid no producen intencion', () => {
    expect(inviteIntentValue(A)).toBe(A);
    expect(inviteIntentValue(A.toUpperCase())).toBe(A);
    for (const bad of [null, undefined, '', '1', 'x'.repeat(36), `${A};path=/`]) {
      expect(inviteIntentValue(bad as string | null | undefined)).toBeNull();
    }
  });
  it('solo vale para el usuario que la expreso', () => {
    expect(hasInviteIntent(A, A)).toBe(true);
    expect(hasInviteIntent(A, B)).toBe(false);
  });
  it('el valor heredado "1" (formato anterior) ya no es intencion valida', () => {
    expect(hasInviteIntent('1', A)).toBe(false);
  });
  it('sin cookie o sin sesion no hay intencion', () => {
    expect(hasInviteIntent(undefined, A)).toBe(false);
    expect(hasInviteIntent(A, null)).toBe(false);
    expect(hasInviteIntent(A, undefined)).toBe(false);
  });
});

describe('inviteFlowDecision (tabla completa de 16 combinaciones)', () => {
  const bools = [false, true];
  const all: InviteFlowInput[] = bools.flatMap((hasInvite) =>
    bools.flatMap((hasIntent) =>
      bools.flatMap((hasSession) => bools.map((hasMembership) => ({ hasInvite, hasIntent, hasSession, hasMembership }))),
    ),
  );

  it('sin cookie de invitacion -> ignorar (la intencion sola no hace nada)', () => {
    expect(inviteFlowDecision({ hasInvite: false, hasIntent: true, hasSession: true, hasMembership: false })).toBe('ignore');
    expect(inviteFlowDecision({ hasInvite: false, hasIntent: true, hasSession: false, hasMembership: false })).toBe('ignore');
  });
  it('invitacion sin sesion -> mostrar formularios (con o sin intencion)', () => {
    expect(inviteFlowDecision({ hasInvite: true, hasIntent: false, hasSession: false, hasMembership: false })).toBe('show-forms');
    expect(inviteFlowDecision({ hasInvite: true, hasIntent: true, hasSession: false, hasMembership: false })).toBe('show-forms');
  });
  it('invitacion + sesion + pareja -> ya en pareja (con o sin intencion)', () => {
    expect(inviteFlowDecision({ hasInvite: true, hasIntent: false, hasSession: true, hasMembership: true })).toBe('already-in-couple');
    expect(inviteFlowDecision({ hasInvite: true, hasIntent: true, hasSession: true, hasMembership: true })).toBe('already-in-couple');
  });
  it('invitacion + sesion sin pareja: SIN intencion -> pedir confirmacion; CON intencion -> unir', () => {
    expect(inviteFlowDecision({ hasInvite: true, hasIntent: false, hasSession: true, hasMembership: false })).toBe('confirm');
    expect(inviteFlowDecision({ hasInvite: true, hasIntent: true, hasSession: true, hasMembership: false })).toBe('join-now');
  });
  it('INVARIANTE: sin intencion NUNCA se une, en ninguna de las 16 combinaciones', () => {
    for (const input of all.filter((i) => !i.hasIntent)) {
      expect(inviteFlowDecision(input)).not.toBe('join-now');
    }
  });
  it('INVARIANTE: unir exige invitacion + intencion + sesion + sin pareja (una sola combinacion)', () => {
    const joins = all.filter((i) => inviteFlowDecision(i) === 'join-now');
    expect(joins).toEqual([{ hasInvite: true, hasIntent: true, hasSession: true, hasMembership: false }]);
  });
});

describe('inviteCookiesToClear (borrado por rama)', () => {
  it('unir, ya en pareja e ignorar borran AMBAS cookies', () => {
    for (const d of ['join-now', 'already-in-couple', 'ignore'] as const) {
      expect(inviteCookiesToClear(d)).toEqual({ invite: true, intent: true });
    }
  });
  it('confirmar y mostrar formularios conservan las cookies (se necesitan para decidir / registrarse)', () => {
    for (const d of ['confirm', 'show-forms'] as const) {
      expect(inviteCookiesToClear(d)).toEqual({ invite: false, intent: false });
    }
  });
});

describe('nonJoinRedirectPath (handler /onboarding/enlace sin unir)', () => {
  it('confirm y show-forms vuelven a /unirse; ya en pareja con aviso; ignorar a /onboarding', () => {
    expect(nonJoinRedirectPath('confirm')).toBe('/unirse');
    expect(nonJoinRedirectPath('show-forms')).toBe('/unirse');
    expect(nonJoinRedirectPath('already-in-couple')).toBe('/unirse?aviso=en-pareja');
    expect(nonJoinRedirectPath('ignore')).toBe('/onboarding');
  });
  it('ningun destino contiene el codigo ni el nombre de las cookies', () => {
    for (const d of ['confirm', 'show-forms', 'already-in-couple', 'ignore'] as const) {
      expect(nonJoinRedirectPath(d)).not.toMatch(/pareja_invite|[A-Z2-9]{10}/);
    }
  });
});

describe('classifyJoinResult (accept_invitation)', () => {
  it('uuid -> unido', () => {
    expect(classifyJoinResult('a-uuid', null)).toEqual({ kind: 'joined' });
  });
  it('NULL (invalido/usado/vencido) -> invalid', () => {
    expect(classifyJoinResult(null, null)).toEqual({ kind: 'failed', reason: 'invalid' });
    expect(classifyJoinResult(undefined, null)).toEqual({ kind: 'failed', reason: 'invalid' });
  });
  it('too_many_attempts y already_in_couple', () => {
    expect(classifyJoinResult(null, { message: 'too_many_attempts' })).toEqual({ kind: 'failed', reason: 'rate_limited' });
    expect(classifyJoinResult(null, { message: 'already_in_couple' })).toEqual({ kind: 'failed', reason: 'already_in_couple' });
  });
  it('otro error -> error generico, sin filtrar el mensaje', () => {
    expect(classifyJoinResult(null, { message: 'permission denied for table x' })).toEqual({ kind: 'failed', reason: 'error' });
    // Un error nunca cuenta como union, aunque venga un id.
    expect(classifyJoinResult('a-uuid', { message: 'boom' })).toEqual({ kind: 'failed', reason: 'error' });
  });
});

describe('joinRedirectPath y mensajes', () => {
  const profile = '/onboarding/perfil';
  it('exito -> perfil; ya en pareja -> inicio', () => {
    expect(joinRedirectPath({ kind: 'joined' }, profile)).toBe(profile);
    expect(joinRedirectPath({ kind: 'failed', reason: 'already_in_couple' }, profile)).toBe('/');
  });
  it('fallos -> /onboarding con clave corta, nunca con el codigo', () => {
    expect(joinRedirectPath({ kind: 'failed', reason: 'invalid' }, profile)).toBe('/onboarding?enlace=invalido');
    expect(joinRedirectPath({ kind: 'failed', reason: 'rate_limited' }, profile)).toBe('/onboarding?enlace=espera');
    expect(joinRedirectPath({ kind: 'failed', reason: 'error' }, profile)).toBe('/onboarding?enlace=error');
  });
  it('mensajes: invalido no revela si el codigo existe; claves desconocidas se ignoran', () => {
    expect(inviteNoticeMessage('invalido')).toBe(
      'El enlace no es válido o ya venció. Pídele a tu pareja uno nuevo o escribe el código a mano.',
    );
    expect(inviteNoticeMessage('espera')).toMatch(/15 minutos/);
    expect(inviteNoticeMessage('<script>')).toBeNull();
    expect(inviteNoticeMessage('toString')).toBeNull();
    expect(inviteNoticeMessage('__proto__')).toBeNull();
    expect(inviteNoticeMessage(undefined)).toBeNull();
  });
});
