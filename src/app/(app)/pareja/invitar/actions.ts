'use server';

import { rpcErrorMessage } from '@/lib/errors';
import { buildInviteLink } from '@/lib/invite-link';
import { requireMembership } from '@/lib/session';

export interface InvitationState {
  code?: string;
  /** Enlace /unirse/<codigo>, construido aqui con NEXT_PUBLIC_SITE_URL (null si no hay origen confiable). */
  link?: string;
  expiresAt?: string;
  error?: string;
}

const TTL_HOURS = 48;

/**
 * Genera un codigo nuevo (invalida los pendientes). El codigo en claro (y el enlace que lo contiene) solo
 * existen en esta respuesta: en BD queda el hash. No se loguea ni se guarda en cookies/localStorage.
 * El enlace se arma en el SERVIDOR con siteOrigin(), nunca con cabeceras del request.
 */
export async function createInvitationAction(): Promise<InvitationState> {
  const { supabase, members } = await requireMembership();
  if (members.length >= 2) return { error: rpcErrorMessage({ message: 'couple_full' }) };

  const { data, error } = await supabase.rpc('create_invitation', { p_ttl_hours: TTL_HOURS });
  const row = data?.[0];
  if (error || !row) return { error: rpcErrorMessage(error) };
  return { code: row.code, link: buildInviteLink(row.code) ?? undefined, expiresAt: row.expires_at };
}
