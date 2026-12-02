import { createBrowserClient } from '@supabase/ssr';
import type { Database } from './database.types';
import { requireSupabaseEnv } from './env';

let browserClient: ReturnType<typeof createBrowserClient<Database>> | undefined;

/** Cliente de navegador (singleton). Solo anon key: todo pasa por RLS. */
export function createClient() {
  if (!browserClient) {
    const { url, anonKey } = requireSupabaseEnv();
    browserClient = createBrowserClient<Database>(url, anonKey);
  }
  return browserClient;
}
