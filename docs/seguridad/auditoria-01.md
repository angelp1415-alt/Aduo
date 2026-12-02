# Auditoria de seguridad 01 - Pareja (PWA)

Fecha: 2026-11-26 · Alcance: `supabase/migrations/*.sql`, `supabase/tests/*.sql`, `src/` (proxy, clientes Supabase,
Server Actions, componentes cliente), `public/sw.js`, `next.config.ts`, `.gitignore`/`.env.example`, dependencias.
Metodo: revision por lectura + `lint`/`tsc`/`vitest`/`build`/`npm audit` + `next start` local para cabeceras.
**No hay proyecto Supabase ni Postgres: ninguna migracion ni prueba SQL se ha ejecutado** (ver "No verificado en vivo").

## Resumen

| Severidad | # | Estado |
|---|---|---|
| Critico | 0 | - |
| Alto | 1 | H-1 corregido |
| Medio | 4 | M-1, M-2, M-3 corregidos (M-3 parcial); M-4 pendiente (requiere decision) |
| Bajo | 5 | L-1 pendiente; L-2, L-3, L-4 corregidos; L-5 aceptado |
| Informativo | 6 | sin accion o recomendacion |

Sin secretos en el repo (no hay commits aun; `.env*` ignorados; solo `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY`;
la service_role no aparece en ningun archivo). `npm audit`: 0 vulnerabilidades.

---

## Alto

### H-1 XSS almacenado via SweetAlert2 `title` (nombre de categoria) - CORREGIDO
- Evidencia: `src/lib/dialogs.ts` (antes: `title,` en `appConfirm`, `appAlert`, `appToast`, `appUndoToast`).
  SweetAlert2 11.26 inserta `title` como HTML (`renderTitle` -> `parseHtmlToContainer` -> `DOMParser` + `appendChild`,
  `node_modules/sweetalert2/dist/sweetalert2.js:1896` y `:369`). Datos de usuario llegan a `title` en:
  - `src/app/(app)/presupuesto/CategorySheet.tsx:84` -> `` appConfirm(`¿Borrar ${editing.name}?`) ``
  - `src/app/(app)/gastos/nuevo/NewExpenseForm.tsx:58` -> `appUndoToast(created.toast)`, con
    `src/lib/expenses.ts:70` interpolando `categoryName`.
- Impacto: un miembro guarda una categoria llamada p.ej. `<img src=x onerror=...>` (cabe en 60 chars). Cuando su pareja
  registra un gasto en ella o intenta borrarla, el JS corre en la sesion de la pareja: lee las cookies de sesion
  de Supabase (no son httpOnly, ver L-1) y puede suplantarla (cambiar su ingreso, su email/contrasena via Auth, etc.).
  Tambien explotable por una cuenta comprometida de cualquiera de los dos.
- Fix aplicado: todas las llamadas usan `titleText` (textContent). `text` ya era textContent. Comentario de seguridad
  en el encabezado de `dialogs.ts` (los `*ButtonText` siguen siendo HTML: deben ser constantes; hoy lo son).

## Medio

### M-1 `accept_invitation` sin limite de intentos (fuerza bruta de codigos) - CORREGIDO (migracion 0600)
- Evidencia: `supabase/migrations/20261126000400_rpc_functions.sql:131-172` (sin conteo de fallos); el README lo
  dejaba como pendiente "a nivel de API/Edge".
- Analisis: espacio 32^10 = 2^50 ~ 1.1e15; una sola invitacion activa por pareja; TTL 48 h (max 168 h).
  Probabilidad de acierto ~ (intentos x invitaciones activas) / 2^50: baja hoy, pero sin limite crece linealmente con
  el trafico y el premio es total (entrar a una pareja de 1 miembro y ver todas sus finanzas).
  **Un limite en la Server Action NO sirve**: la RPC es invocable directo en `POST /rest/v1/rpc/accept_invitation`
  con la anon key (publica) + el JWT del atacante.
- Fix aplicado: `supabase/migrations/20261126000600_security_hardening.sql`:
  tabla `private.invitation_attempts` (RLS on, sin grants), maximo **5 fallos / 15 min por usuario**,
  `pg_advisory_xact_lock` por usuario (sin carreras con requests en paralelo), limpieza de fallos >1 dia y al exito.
  **Cambio de contrato**: el codigo invalido/usado/expirado devuelve `NULL` en vez de lanzar
  `invalid_or_expired_invitation` (si lanzara, el INSERT del intento se revierte con la transaccion). Nuevo error
  `too_many_attempts`. App actualizada: `src/app/onboarding/actions.ts` (NULL -> mensaje uniforme),
  `src/lib/errors.ts`, `src/lib/supabase/database.types.ts` (`Returns: string | null`).
  Pruebas SQL: `supabase/tests/02_rls_isolation.test.sql` (3 asserts adaptados a NULL) y nueva
  `supabase/tests/03_security_hardening.test.sql`.
- Residual: con N cuentas el atacante obtiene 5N intentos/15 min; lo acota el rate limit de registro de Supabase Auth.
  Recomendado ademas CAPTCHA en registro (M-4).

### M-2 `emailRedirectTo` armado con cabeceras `Origin`/`Host`/`X-Forwarded-*` - CORREGIDO
- Evidencia (numeracion previa al fix): `src/app/(auth)/actions.ts:38,43,66-74` (`requestOrigin()`); hoy `:40-45`.
- Impacto: en despliegues donde `X-Forwarded-Host`/`Host` no los fija un proxy confiable, un atacante puede registrar
  el email de una victima con `emailRedirectTo` a su dominio; el enlace de confirmacion (con `?code=`) acaba en el
  atacante. Lo frena hoy solo la allowlist "Redirect URLs" de Supabase **si** no tiene comodines amplios.
- Fix aplicado: `src/lib/site-url.ts` (`siteOrigin`/`authCallbackUrl`) toma el origen SOLO de `NEXT_PUBLIC_SITE_URL`
  (http/https, sin credenciales, https obligatorio en prod salvo localhost). En produccion sin valor se omite
  `emailRedirectTo` y Supabase usa su "Site URL". `.env.example` documenta la variable. Pruebas: `src/lib/site-url.test.ts`.

### M-3 Sin `Content-Security-Policy` ni `Strict-Transport-Security` - CORREGIDO (CSP parcial)
- Evidencia: `next.config.ts:3-8` (antes: solo nosniff, Referrer-Policy, X-Frame-Options, Permissions-Policy).
- Fix aplicado (`next.config.ts`): CSP `default-src 'self'`, `object-src 'none'`, `base-uri 'self'`,
  `form-action 'self'`, `frame-ancestors 'none'`, `connect-src 'self'` + origen de Supabase (https + wss) si esta en build,
  `upgrade-insecure-requests` en prod; HSTS `max-age=63072000; includeSubDomains` (sin `preload`);
  `Cross-Origin-Opener-Policy: same-origin`. Verificado con `next start` + `curl -I` (cabeceras presentes) y carga de
  `/login` en navegador sin violaciones CSP en consola.
- Limitacion: `script-src` mantiene `'unsafe-inline'` (scripts inline de Next + `ThemeScript`), asi que la CSP no
  frena un XSS por inyeccion de HTML; si frena scripts externos, exfiltracion via `connect-src`, framing y `<base>`.
  Recomendacion: CSP con nonce generado en `src/proxy.ts` (patron oficial de Next) - cambio arquitectonico, no aplicado.

### M-4 Rate limiting de login/registro: todas las llamadas salen de la IP del servidor - PENDIENTE (decision)
- Evidencia: `src/app/(auth)/actions.ts:25` (`signInWithPassword`) y `:42` (`signUp`) se ejecutan en el servidor;
  la app no tiene limite propio.
- Impacto: los limites por IP de Supabase Auth ven una sola IP (la de Vercel/servidor): (a) un atacante puede agotar el
  cupo y bloquear el login de ambos usuarios (DoS); (b) los limites no distinguen atacantes. (El atacante tambien puede
  ir directo a `/auth/v1` con la anon key; ahi si aplica el limite por SU IP.)
- Recomendacion: activar CAPTCHA (Cloudflare Turnstile/hCaptcha) en Supabase Auth para login/registro/reset y pasar el
  token desde los formularios; y/o limite propio por IP+email en la Server Action con un store (Upstash/Vercel KV).
  Requiere elegir proveedor y crear cuentas -> decision del usuario.

## Bajo

### L-1 Cookies de sesion sin `httpOnly` ni `secure` explicito - PENDIENTE
- Evidencia: defaults de `@supabase/ssr` (`node_modules/@supabase/ssr/dist/main/utils/constants.js:4-10`:
  `httpOnly: false`, `sameSite: 'lax'`, sin `secure`), usados en `src/lib/supabase/proxy.ts:28-35` y
  `src/lib/supabase/server.ts:22-28`.
- Impacto: cualquier XSS puede robar el access/refresh token (lo que hacia grave H-1). `SameSite=Lax` cubre CSRF;
  ademas las Server Actions validan `Origin` vs `Host`.
- Recomendacion: la app NO usa el cliente de navegador (`src/lib/supabase/client.ts` no se importa en ningun lado), asi
  que se podria forzar `httpOnly: true` y `secure: true` (prod) en ambos `setAll`. No aplicado: rompe en silencio
  cualquier uso futuro de `createBrowserClient` y no se pudo probar contra Supabase real. Decidir y probar con login real.

### L-2 Vistas con privilegios de sobra para `authenticated` - CORREGIDO (0600)
- Evidencia: `supabase/migrations/20261126000500_views.sql:64-65` revoca solo a `public, anon`; las vistas se crean
  despues del `revoke all on all tables` de 0300, asi que heredan de los default privileges de Supabase
  ALL (INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER) para `authenticated`.
- Impacto real bajo: las vistas no son auto-actualizables (agregados/joins) y `security_invoker` aplica RLS; es higiene.
- Fix: 0600 `revoke all ... from public, anon, authenticated; grant select ... to authenticated`.

### L-3 Default privileges: tablas/funciones futuras en `public` reciben ALL para `authenticated` - CORREGIDO (0600)
- Evidencia: `supabase/migrations/20261126000300_rls_and_grants.sql:26-27` solo revoca a `anon`/`public`.
- Impacto: una tabla nueva creada sin `enable row level security` quedaria legible/escribible por cualquier usuario
  logueado de cualquier pareja.
- Fix: 0600 revoca default privileges de tablas, secuencias y funciones a `authenticated` (y secuencias a `anon`).
  **Consecuencia**: toda tabla/vista/RPC nueva necesita `GRANT` explicito (ademas de RLS).

### L-4 `safeNextPath` aceptaba controles y backslash en medio del path - CORREGIDO
- Evidencia: `src/lib/routes.ts:19` solo filtraba `\r\n\t`. No se encontro un bypass explotable (`new URL` mantiene el
  origen), pero el parser WHATWG elimina tab/LF y trata `\` como `/`, terreno clasico de open redirect.
- Fix: rechaza `U+0000-U+001F`, `U+007F`, `\` en cualquier posicion y longitud > 512. Pruebas en `src/lib/routes.test.ts`
  (incluye invariante "siempre mismo origen").

### L-5 Hash del codigo de invitacion: SHA-256 sin sal - ACEPTADO
- Evidencia: `20261126000400_rpc_functions.sql:122` (`digest(v_code, 'sha256')`).
- Impacto: si se filtrara la BD, 2^50 SHA-256 es factible offline en horas/dias con GPU; pero la invitacion expira en
  48 h y una fuga de BD ya expone todo. Unico (`uq_invitations_code_hash`) facilita la busqueda; aceptable.

## Informativo

### I-1 FORCE ROW LEVEL SECURITY retirado - la decision es correcta; riesgo residual acotado
- Contexto: `20261126000300_rls_and_grants.sql:55-62` hace `enable` (no `force`) en las 8 tablas.
- Por que es correcto: `private.is_couple_member` es SECURITY DEFINER precisamente para leer `couple_members` sin
  disparar su propia politica (que llama a `is_couple_member`). Con `FORCE` y un dueno SIN `BYPASSRLS`, esa lectura
  volveria a evaluar la politica (recursion) y las RPC definer que insertan en tablas sin politica de INSERT
  (`create_couple`, `accept_invitation`, `seed_couple_template`) fallarian. Si el dueno (`postgres`) SI tiene
  `BYPASSRLS`, `FORCE` no aporta nada. En ambos casos quitarlo no debilita el modelo frente a `anon`/`authenticated`.
- Riesgo que deja: el dueno de las tablas (`postgres`, SQL Editor, conexiones directas y CUALQUIER funcion
  SECURITY DEFINER suya) ignora RLS. Cada RPC definer debe autorizar a mano con `auth.uid()`; las 3 actuales lo hacen
  (identidad solo por `auth.uid()`, nunca por parametro; la pareja se deriva del usuario). Regla futura: ninguna RPC
  definer acepta `couple_id`/`user_id` como parametro sin verificar pertenencia.

### I-2 SECURITY DEFINER: configuracion correcta
- Todas con `set search_path = ''` y nombres calificados (`public.`, `extensions.`; `pg_catalog` es implicito).
- `create_couple`/`create_invitation`/`accept_invitation`: `revoke all ... from public, anon` + `grant execute ... to
  authenticated`. `seed_couple_template`: sin EXECUTE para nadie. `is_couple_member`: en schema `private` (no expuesto
  por PostgREST), EXECUTE solo `authenticated`, y solo responde "soy yo miembro de X" (no filtra datos).
- Owner: el rol que ejecuta la migracion (`postgres` con el CLI). Las funciones trigger (`set_updated_at`,
  `enforce_max_two_members`) quedan con EXECUTE a PUBLIC por defecto, pero una funcion trigger no se puede invocar directo.

### I-3 IDOR, escalada entre miembros, cupo y carreras: sin hallazgos
- Todas las politicas filtran por `is_couple_member(couple_id)`; FKs compuestas `(couple_id, x)` impiden referenciar
  categoria/grupo/pagador de otra pareja; `couple_id`, `created_by`, `user_id` no son actualizables (grants de columna).
- Un miembro solo edita SU fila de `couple_members` (`user_id = auth.uid()`); no puede insertar/borrar miembros.
  Ambos miembros tienen permisos iguales sobre gastos/categorias/metas (decision de producto, no escalada).
- Cupo 2: trigger con `select ... for update` sobre `couples` (serializa) + `create_invitation` bloquea si hay 2.
- Carreras: doble aceptacion del mismo codigo -> `UPDATE ... WHERE used_at IS NULL` (re-chequeo tras el lock en READ
  COMMITTED) deja una sola; un usuario aceptando 2 codigos o creando 2 parejas a la vez -> `uq_couple_members_user`.
- Server Actions: nunca toman `couple_id` del cliente; validan con zod en servidor y filtran `.eq('couple_id', <sesion>)`
  (defensa en profundidad). Filtros de URL (`persona`, `categoria`) se validan contra datos de la propia pareja.
- `monthly_snapshots`: los miembros pueden insertar/editar snapshots de su pareja (integridad propia, sin impacto cruzado).

### I-4 `code_hash` y grants de tablas: correctos
- `invitations`: `grant select (id, couple_id, created_by, created_at, expires_at, used_at, used_by)`, sin `code_hash`;
  sin INSERT/UPDATE/DELETE. Las 8 tablas parten de `revoke all ... from anon, public, authenticated` y reciben grants
  por columna. El codigo en claro solo viaja en la respuesta de `create_invitation` (no se loguea ni va en URL/cookies).

### I-5 Service worker, XSS restante, localStorage
- `public/sw.js`: navegaciones siempre a red (fallback `/offline.html`); cache solo de `/_next/static/*`, `/icons/*` y
  fuentes del mismo origen; ignora no-GET y otros origenes; nunca cachea HTML/RSC autenticado. Correcto.
- Unico `dangerouslySetInnerHTML`: `ThemeScript` con string constante. Notas de gasto y nombres se renderizan con JSX
  (escapado). Sin `innerHTML` propio.
- `localStorage`: tema, alertas descartadas y `user_id` del ultimo pagador (no sensible, sin tokens).

### I-6 Dependencias
- `npm audit`: 0 vulnerabilidades. `package-lock.json` presente. Rangos `^` en `package.json`: recomendado fijar versiones
  exactas e instalar con `npm ci` en CI/produccion (no aplicado: cambio de politica del proyecto).

## No verificado en vivo

Sin Supabase ni Postgres disponibles, lo siguiente se evaluo SOLO por lectura:
1. **Ninguna migracion (0100-0600) se ha ejecutado**, tampoco la 0600 nueva: puede haber errores de sintaxis o semantica.
2. **Ninguna prueba SQL se ha ejecutado** (`01_template_totals`, `02_rls_isolation` adaptada, `03_security_hardening` nueva).
3. Grants efectivos reales (dependen de los default privileges del proyecto: roles `postgres`/`supabase_admin`).
   Verificar tras aplicar:
   `select grantee, table_name, privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') order by 2,1,3;`
   `select grantee, column_name from information_schema.column_privileges where table_name='invitations' and grantee='authenticated';`
4. Atributos y dueno: `select rolname, rolbypassrls, rolsuper from pg_roles where rolname in ('postgres','supabase_admin');`
   y dueno de tablas/funciones (`\dt+ public.*`, `\df+ public.*`): deben coincidir para que las definer salten RLS sin `FORCE`.
5. Que el schema `private` NO este en "Exposed schemas" de la Data API.
6. Que "Redirect URLs" de Supabase Auth no use comodines de dominio y contenga `<SITE_URL>/auth/callback**`.
7. Rate limits de Supabase Auth del proyecto, confirmacion de email activa, proteccion de contrasenas filtradas.
8. Comportamiento real de `accept_invitation` via PostgREST (NULL -> `data: null, error: null` en supabase-js) y del
   advisory lock bajo concurrencia.
9. CSP con sesion real en todas las pantallas (solo se cargo `/login`, sin Supabase). El registro del service worker
   falla en el panel de navegador de la prueba tambien con el build ANTERIOR sin CSP (limitacion del entorno), asi que
   la compatibilidad CSP/SW queda por confirmar en Chrome/Safari reales.

## Fixes aplicados (archivos)
- `src/lib/dialogs.ts` (H-1)
- `supabase/migrations/20261126000600_security_hardening.sql` (M-1, L-2, L-3) - NUEVA; las existentes no se tocaron
- `src/app/onboarding/actions.ts`, `src/lib/errors.ts`, `src/lib/supabase/database.types.ts` (contrato M-1)
- `supabase/tests/02_rls_isolation.test.sql` (3 asserts -> NULL), `supabase/tests/03_security_hardening.test.sql` (nueva)
- `src/lib/site-url.ts`, `src/lib/site-url.test.ts`, `src/app/(auth)/actions.ts`, `.env.example` (M-2)
- `next.config.ts` (M-3)
- `src/lib/routes.ts`, `src/lib/routes.test.ts` (L-4)
- `supabase/README.md` (orden de migraciones, contrato y errores)

## Resultados de verificacion (reales, 2026-11-26)
- `npm run lint`: 0 errores, 0 warnings.
- `npx tsc --noEmit`: sin errores.
- `npm test`: 8 archivos / 84 pruebas, todas pasan (incluye las nuevas de `site-url.test.ts` y `routes.test.ts`).
  Las pruebas SQL NO se ejecutaron (sin BD).
- `npm run build`: OK (Next 16.4.6, Turbopack).
- `npm audit`: 0 vulnerabilidades.
- `next start` + `curl -I /login`: CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, COOP y Permissions-Policy presentes;
  `/login` carga en navegador sin violaciones CSP en consola.

## Decisiones para el usuario
1. M-4: elegir CAPTCHA en Supabase Auth (Turnstile/hCaptcha) y/o store para rate limit propio.
2. L-1: forzar `httpOnly`/`secure` en cookies de sesion (implica no usar nunca el cliente Supabase de navegador).
3. M-3: invertir en CSP con nonce (quita `'unsafe-inline'`; la app ya renderiza dinamico).
4. Aceptar el cambio de contrato de `accept_invitation` (NULL en vez de excepcion) antes de aplicar 0600.
5. HSTS `preload` y fijar versiones exactas de dependencias.
