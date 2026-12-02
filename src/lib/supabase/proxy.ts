import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { Database } from './database.types';
import { getSupabaseEnv } from './env';
import { isPublicPath, LOGIN_PATH } from '../routes';

/**
 * Refresca la sesion (cookies) en cada request y protege las rutas privadas.
 * Patron oficial de @supabase/ssr: no ejecutar logica entre createServerClient y getUser().
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const env = getSupabaseEnv();

  if (!env) {
    // Sin configuracion: solo se sirven paginas publicas (login mostrara el aviso).
    if (isPublicPath(pathname)) return NextResponse.next({ request });
    return redirectTo(request, LOGIN_PATH);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && !isPublicPath(pathname)) {
    const redirect = redirectTo(request, LOGIN_PATH, pathname);
    // Conserva las cookies que haya escrito el refresh fallido (limpieza de sesion).
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  if (user && (pathname === '/login' || pathname === '/registro')) {
    const redirect = redirectTo(request, '/');
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  return response;
}

function redirectTo(request: NextRequest, path: string, next?: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = path;
  url.search = '';
  if (next && next !== '/') url.searchParams.set('next', next);
  return NextResponse.redirect(url);
}
