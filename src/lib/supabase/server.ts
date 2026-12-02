import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import type { Database } from './database.types';
import { requireSupabaseEnv } from './env';

/**
 * Cliente para Server Components, Server Actions y Route Handlers.
 * Crear uno por request (no compartir entre requests).
 */
export async function createClient() {
  // cookies() primero: marca la ruta como dinamica antes de cualquier throw
  // (si no, `next build` intenta prerenderizar y falla sin variables de entorno).
  const cookieStore = await cookies();
  const { url, anonKey } = requireSupabaseEnv();

  return createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Llamado desde un Server Component: no puede escribir cookies.
          // El refresco de sesion lo hace src/proxy.ts en cada request.
        }
      },
    },
  });
}

export type ServerSupabase = Awaited<ReturnType<typeof createClient>>;
