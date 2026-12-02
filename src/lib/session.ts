import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { User } from '@supabase/supabase-js';
import { createClient, type ServerSupabase } from './supabase/server';
import type { Tables } from './supabase/database.types';

export interface Membership {
  coupleId: string;
  coupleName: string;
  me: Tables<'couple_members'>;
  members: Tables<'couple_members'>[];
}

/** Usuario validado contra Supabase Auth (getUser, no getSession). Cacheado por request. */
export const getUser = cache(async (): Promise<{ supabase: ServerSupabase; user: User | null }> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
});

/** Pareja del usuario (o null si aun no hizo onboarding). RLS limita a su propia pareja. */
export const getMembership = cache(async (): Promise<Membership | null> => {
  const { supabase, user } = await getUser();
  if (!user) return null;

  const { data: mine, error } = await supabase
    .from('couple_members')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();
  if (error) throw new Error('No se pudo leer la pareja');
  if (!mine) return null;

  const [{ data: members, error: membersError }, { data: couple, error: coupleError }] = await Promise.all([
    supabase.from('couple_members').select('*').eq('couple_id', mine.couple_id).order('joined_at'),
    supabase.from('couples').select('id, name').eq('id', mine.couple_id).single(),
  ]);
  if (membersError || coupleError || !couple) throw new Error('No se pudo leer la pareja');

  return { coupleId: mine.couple_id, coupleName: couple.name, me: mine, members: members ?? [mine] };
});

/** Para paginas de la app: exige sesion y pareja; si no, redirige. */
export async function requireMembership(): Promise<Membership & { user: User; supabase: ServerSupabase }> {
  const { supabase, user } = await getUser();
  if (!user) redirect('/login');
  const membership = await getMembership();
  if (!membership) redirect('/onboarding');
  return { ...membership, user, supabase };
}
