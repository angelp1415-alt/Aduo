# Revision estatica de supabase/ (2026-11-26)

Metodo: lectura completa de `migrations/0100..0600`, `tests/01..03` y `docs/seguridad/auditoria-01.md`.
**Nada se ejecuto** (sin Postgres/Supabase). Las migraciones 0100-0600 NO se tocaron; no hizo falta migracion
correctiva (0700): no se encontro ningun error de sintaxis, dependencia ni referencia a objetos inexistentes.

Veredicto: el SQL es coherente (orden de dependencias, columnas, firmas, GRANT/REVOKE finales, contrato NULL /
`too_many_attempts` en los tests). Los hallazgos son de riesgo bajo/medio y de documentacion; ver abajo.
Rutas: `M/` = `supabase/migrations/2026112600`, `T/` = `supabase/tests/`.

## A. Errores seguros (se deducen leyendo; no dependen de ejecutar)

| # | Sev. | Donde | Hallazgo | Fix |
|---|---|---|---|---|
| A1 | Media | `M/0300:27`, `M/0600:20-22`, auditoria L-3 | `alter default privileges IN SCHEMA public revoke ... from public` **no tiene efecto** sobre el EXECUTE implicito de PUBLIC en funciones (ese default es global, y un REVOKE por schema no quita lo concedido globalmente; doc PostgreSQL, ALTER DEFAULT PRIVILEGES). 0600 solo quita lo que Supabase concede por schema a `anon`/`authenticated`. Efecto: **toda funcion nueva en `public` nace con EXECUTE para PUBLIC (=anon)** y, si es `SECURITY DEFINER`, queda invocable en `/rest/v1/rpc/...` hasta que alguien haga `revoke ... from public, anon`. La auditoria L-3 dice "corregido" y es cierto para tablas/secuencias, **no para funciones**. Las 3 RPC actuales si estan revocadas explicitamente (`M/0400:175-177`). | No se aplico (decision de proyecto): regla de equipo "toda funcion nueva en public: `revoke all on function ... from public, anon` + grant explicito". Opcion global (afecta todo lo que cree `postgres` a futuro, incl. extensiones): `alter default privileges for role postgres revoke execute on functions from public;`. Corregir el texto de L-3. |
| A2 | Baja | `M/0200:10,106`, `M/0200:111-112` | `couples.created_by` y `expenses.created_by` son `ON DELETE RESTRICT`, y `expenses.paid_by` -> `couple_members` (`RESTRICT`) mientras `couple_members.user_id` -> `auth.users` es `CASCADE`. Borrar un usuario de Auth (dashboard o `auth.admin.deleteUser`) que creo pareja o tiene gastos **falla** con violacion de FK. README admite que salir/borrar pareja no esta implementado. | Decision de producto: RPC "salir/borrar pareja" antes de permitir borrar cuentas. Hasta entonces, no borrar usuarios con datos desde el dashboard. |
| A3 | Baja | `M/0200:106,159,163` y `couples.created_by:10` | FKs hacia `auth.users` sin indice: `couples.created_by`, `expenses.created_by`, `invitations.created_by`, `invitations.used_by` (regla del DBA: indexar FKs). Tablas pequenas por pareja: impacto real minimo (solo el cascade/restrict al borrar usuario). | Opcional en 0700: `create index if not exists ...` (sin CONCURRENTLY, porque el SQL Editor/CLI ejecuta en una transaccion). No se creo. |
| A4 | Baja | `M/0400:107-112` vs `M/0600:79-98` + trigger `M/0200:39` | **Orden de locks invertido -> posible deadlock**: `create_invitation` toma `couples FOR UPDATE` y luego borra la invitacion pendiente; `accept_invitation` bloquea primero la fila de la invitacion (UPDATE) y luego `couples` (trigger max-2). Si A regenera la invitacion en el mismo instante en que D la acepta, Postgres detecta el deadlock (`40P01`) y aborta una; nada se corrompe, solo hay que reintentar. | Aceptable. Si molesta: en `accept_invitation` bloquear `couples` antes del UPDATE (requiere leer el `couple_id` por hash primero). No aplicado. |
| A5 | Baja | `README.md` (antes de este cambio) | "Todas son idempotentes" es cierto **solo reaplicando la cadena completa en orden**: `M/0300:24-25` hace `revoke all on all tables` (incluye las vistas ya creadas), asi que re-ejecutar 0300 solo despues de 0500/0600 deja las vistas sin `SELECT` para `authenticated` hasta reaplicar 0500/0600. | Documentado en README (reaplicar siempre 0300 -> 0600). |
| A6 | Info | `T/02:162-163,173-174,198-199` | `ok := false;` seguido de `ok := ... is null;` (la primera asignacion es codigo muerto tras adaptar a 0600). Sin efecto. | Cosmetico; no tocado. |
| A7 | Info | `T/*.test.sql` | Los tests no son pgTAP: son bloques `DO` con `assert`. Exito = **ninguna excepcion**. `raise notice 'OK ...'` puede no mostrarse en el SQL Editor. Un fallo con `begin` explicito puede dejar la transaccion abierta/abortada en la conexion. | Documentado en README (ejecutar solo en local/staging; tras un fallo ejecutar `rollback;`). |

## B. Verificado por lectura como correcto (sin hallazgo)

- Orden: 0100 (pgcrypto, `private`, `set_updated_at`) -> 0200 (tablas, trigger usa `private.*`) -> 0300 (helper usa `public.couple_members`)
  -> 0400 (RPC usan `private.seed_couple_template`, `extensions.digest/gen_random_bytes`) -> 0500 (vistas) -> 0600 (tabla `private.invitation_attempts`
  creada antes de la funcion que la usa).
- FKs compuestas con destino unico existente (`uq_budget_groups_couple_id`, `uq_categories_couple_id`, `pk_couple_members`).
- `on conflict (couple_id, lower(btrim(name)))` (`M/0400:38`) coincide con `uq_categories_couple_name_ci` (`M/0200:93-94`); `on conflict (couple_id, name)` con `uq_budget_groups_couple_name`.
- Columna generada `monthly_amount`: expresion inmutable (round/numeric); no esta en ningun `grant update`.
- Grants finales tras 0600: 8 tablas solo con lo de 0300; vistas solo `SELECT` para `authenticated`; `anon` sin nada; `code_hash` fuera del `grant select (...)` de `invitations`;
  RPC con `revoke ... from public, anon` + `grant execute ... to authenticated` (0600:107-108 reafirma `accept_invitation` tras el `create or replace`, que conserva ACL de todos modos).
- `SECURITY DEFINER`: las 5 (`is_couple_member`, `seed_couple_template`, `create_couple`, `create_invitation`, `accept_invitation`) con `set search_path = ''`;
  todos los nombres calificados (`public.`, `extensions.`, `auth.`, `pg_catalog.` explicito en 0600). `auth.uid()` solo via `v_uid`, nunca por parametro.
- plpgsql: sin ambiguedad real entre variables OUT (`code`, `expires_at`) y columnas (todas calificadas; el `insert (... expires_at)` no sustituye variables).
- Contrato final de `accept_invitation` (NULL / `too_many_attempts`) coherente en: `M/0600`, `T/02` (lineas 163, 174, 199), `T/03`, README, auditoria M-1,
  `src/app/onboarding/actions.ts:53` (NULL -> mensaje uniforme), `src/lib/errors.ts:11-12`. `T/03` depende de que `now()` sea constante dentro de la transaccion (lo es) para que los 5 fallos caigan en la ventana.
- Aritmetica de la plantilla en `T/01`: 21 800 / 28 200 / 10 583,34 / 14 categorias / total 60 583,34 / sobrante -10 583,34: cuadra con 0400.
- Archivos con CRLF y sin BOM: inofensivo para psql/SQL Editor (los literales multilinea solo ganan un `\r` en espacios).

## C. Sospechas que solo se confirman ejecutando

| # | Sev. | Donde | Sospecha | Como confirmar |
|---|---|---|---|---|
| C1 | Media | `M/0100:4`, `M/0400:114,122,152`, `M/0600:76` | Se asume pgcrypto instalado en schema `extensions` (cierto en Supabase nuevo y en `supabase start`). En un Postgres que no sea Supabase, o proyecto antiguo con pgcrypto en `public`, `create extension if not exists` no lo mueve y `extensions.digest` falla en tiempo de ejecucion (no al crear la funcion). | `verify.sql` (seccion 9: extension y schema de pgcrypto) y `select extensions.digest('a','sha256');` |
| C2 | Media | `M/0100:9`, `M/0300:6-21` | `authenticated` tiene `USAGE` en `private`. Probablemente **no hace falta** para evaluar politicas (el EXECUTE se chequea por OID, no por nombre de schema) y se podria quitar, pero no se garantiza sin probar: si se revoca y falla RLS ("permission denied for schema private") hay que volver a concederlo. Nota: el verify pedido ("private sin USAGE para anon/authenticated") hoy daria FALSE para `authenticated` **por diseno**. | En staging: `revoke usage on schema private from authenticated;` y correr `T/02` + `T/03`. Si pasan, hacerlo en una 0700. |
| C3 | Baja | `M/0400:93,112` | Variable `i int` y alias `i` en `delete from public.invitations i where i.couple_id ...`. Con `variable_conflict=error` (default) una referencia calificada `i.col` no deberia resolverse como variable escalar, pero es el unico punto con nombre repetido. | Ejecutar `T/02` (cubre create_invitation). Si falla, renombrar el alias en una 0700. |
| C4 | Baja | `M/0300:26-27`, `M/0600:20-22` | `alter default privileges` sin `FOR ROLE` solo afecta al rol que migra. Funciona si se aplica como `postgres` (SQL Editor / CLI). Objetos creados por `supabase_admin` (p. ej. extensiones) no se cubren. | `verify.sql` seccion 7 (`pg_default_acl`). |
| C5 | Baja | `M/0300:20` | Se asume que `postgres` (duenio de funciones DEFINER) salta RLS: en Supabase `postgres` tiene `BYPASSRLS` y, ademas, el duenio salta RLS sin `FORCE`. Sin esto `is_couple_member` recursaria. | `verify.sql` seccion 6. |
| C6 | Baja | `apply-all.sql` | Se asume que el SQL Editor ejecuta el script como una sola transaccion implicita (todo o nada). Si no, un error a mitad deja un estado parcial (no grave: todo es idempotente, reejecutar). | Ejecutar y comprobar `verify.sql`. |
| C7 | Baja | `T/01..03` | `insert into auth.users (id, email)` asume que `auth.users` acepta solo esas columnas (cierto en GoTrue actual) y que no hay triggers propios sobre `auth.users`. `set local role authenticated` requiere que el rol de la conexion sea miembro (en Supabase `postgres` lo es). | Correr los tests en local. |
| C8 | Baja | Advisors de Supabase | Esperables: `authenticated_security_definer_function_executable` (WARN) para las 3 RPC (intencional); `rls_enabled_no_policy` (INFO) para `private.invitation_attempts` (intencional); `function_search_path_mutable` no deberia aparecer. | Dashboard > Advisors tras aplicar. |
| C9 | Info | `M/0500` | `security_invoker` en vistas exige PG15+ (Supabase lo cumple). `create or replace view` con CTE y `union` solo se valida al ejecutar. | Aplicar y `select * from v_monthly_totals limit 1;` |

## D. Fuera de alcance / decisiones ya listadas en la auditoria (no repetidas)
M-4 (CAPTCHA), L-1 (cookies), CSP con nonce, residual de fuerza bruta con N cuentas.
