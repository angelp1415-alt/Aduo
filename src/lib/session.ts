import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { User } from '@supabase/supabase-js';
import { normalizeCoupleSettings } from './currency';
import { profileRedirect, splitMembers } from './profile';
import { createClient, type ServerSupabase } from './supabase/server';
import type { Tables } from './supabase/database.types';

export interface CoupleInfo {
  id: string;
  name: string;
  /** 1500: ISO-4217 de la pareja. Defensivo: vacio o malformado => 'DOP'. */
  currency: string;
  /** 1500: zona IANA de la pareja. Defensivo: vacia o invalida => 'America/Santo_Domingo'. */
  timeZone: string;
}

export interface Membership {
  coupleId: string;
  coupleName: string;
  /** Fila de couples de la pareja ACTIVA (moneda y zona inmutables, 1500). */
  couple: CoupleInfo;
  me: Tables<'couple_members'>;
  /** false hasta que el miembro que se unió con un código complete nombre e ingreso (0900). */
  profileCompleted: boolean;
  /** Solo miembros ACTIVOS (left_at NULL, 1100). Todo calculo (ingresos, pagadores, cupo de invitacion) usa esta lista. */
  members: Tables<'couple_members'>[];
  /** Quienes salieron de la pareja: solo para MOSTRAR nombres (gastos que pagaron, aviso del Dashboard). */
  formerMembers: Tables<'couple_members'>[];
  /** Modo Personal (v0.2): un solo miembro activo. Se deduce, no se guarda: si alguien se une deja de serlo. */
  isPersonal: boolean;
}

/** Usuario validado contra Supabase Auth (getUser, no getSession). Cacheado por request. */
export const getUser = cache(async (): Promise<{ supabase: ServerSupabase; user: User | null }> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
});

/**
 * Pareja ACTIVA del usuario (o null si aun no hizo onboarding o ya salio: quien salio se comporta como
 * "sin pareja" y va a /onboarding). RLS limita a su propia pareja; el filtro left_at es explicito porque quien
 * salio y entro a otra pareja tiene varias filas (una por pareja).
 */
export const getMembership = cache(async (): Promise<Membership | null> => {
  const { supabase, user } = await getUser();
  if (!user) return null;

  const { data: mine, error } = await supabase
    .from('couple_members')
    .select('*')
    .eq('user_id', user.id)
    .is('left_at', null)
    .maybeSingle();
  if (error) throw new Error('No se pudo leer la pareja');
  if (!mine) return null;

  const [{ data: members, error: membersError }, { data: couple, error: coupleError }] = await Promise.all([
    supabase.from('couple_members').select('*').eq('couple_id', mine.couple_id).order('joined_at'),
    supabase.from('couples').select('id, name, currency, time_zone').eq('id', mine.couple_id).single(),
  ]);
  if (membersError || coupleError || !couple) throw new Error('No se pudo leer la pareja');
  // El que se queda puede leer las filas de quienes salieron (RLS 1100): se separan para no mezclarlas con los activos.
  const { active, former } = splitMembers(members ?? []);

  return {
    coupleId: mine.couple_id,
    coupleName: couple.name,
    couple: { id: couple.id, name: couple.name, ...normalizeCoupleSettings(couple) },
    me: mine,
    profileCompleted: mine.profile_completed,
    members: active.length > 0 ? active : [mine],
    formerMembers: former,
    isPersonal: (active.length > 0 ? active : [mine]).length === 1,
  };
});

/**
 * Para paginas y Server Actions de la app: exige sesion, pareja y perfil completo; si no, redirige.
 * El gate de perfil va AQUI (no solo en el layout de (app)) porque las Server Actions no pasan por el
 * layout: sin esto, un miembro con profile_completed = false podia crear gastos/ajustes llamando a la
 * accion directamente (auditoria-03 L-2). /onboarding/perfil NO usa esta funcion (sin bucle).
 */
export async function requireMembership(): Promise<Membership & { user: User; supabase: ServerSupabase }> {
  const { supabase, user } = await getUser();
  if (!user) redirect('/login');
  const membership = await getMembership();
  if (!membership) redirect('/onboarding');
  const to = profileRedirect(membership.profileCompleted, 'app');
  if (to) redirect(to);
  return { ...membership, user, supabase };
}
