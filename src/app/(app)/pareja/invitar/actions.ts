'use server';

import { rpcErrorMessage } from '@/lib/errors';
import { requireMembership } from '@/lib/session';

export interface InvitationState {
  code?: string;
  expiresAt?: string;
  error?: string;
}

const TTL_HOURS = 48;

/**
 * Genera un codigo nuevo (invalida los pendientes). El codigo en claro solo existe en esta
 * respuesta: en BD queda el hash. No se loguea ni se guarda en cookies/URL.
 */
export async function createInvitationAction(): Promise<InvitationState> {
  const { supabase, members } = await requireMembership();
  if (members.length >= 2) return { error: rpcErrorMessage({ message: 'couple_full' }) };

  const { data, error } = await supabase.rpc('create_invitation', { p_ttl_hours: TTL_HOURS });
  const row = data?.[0];
  if (error || !row) return { error: rpcErrorMessage(error) };
  return { code: row.code, expiresAt: row.expires_at };
}
