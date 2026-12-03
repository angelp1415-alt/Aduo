# Esquema Supabase - pareja-app

PostgreSQL 15+ (Supabase). Moneda DOP, `numeric(12,2)`. Migraciones 0100..0700 ya aplicadas en el proyecto Supabase del usuario; la 0900 se aplica encima
(la 0800 puede estar aplicada o no: la 0900 es independiente de ella).
Estado (0900 incluida): escrito, **no ejecutado** contra una BD real (revisar al primer `db reset`).

## Orden de aplicacion

| # | Archivo (`supabase/migrations/`) | Contenido |
|---|---|---|
| 1 | `20261126000100_extensions_and_utils.sql` | pgcrypto, schema `private`, trigger `set_updated_at` |
| 2 | `20261126000200_core_tables.sql` | tablas, FKs compuestas, CHECKs, indices, trigger max 2 miembros |
| 3 | `20261126000300_rls_and_grants.sql` | helper `private.is_couple_member`, GRANTs minimos, RLS + politicas por operacion |
| 4 | `20261126000400_rpc_functions.sql` | plantilla sembrada + RPC |
| 5 | `20261126000500_views.sql` | vistas `security_invoker` |
| 6 | `20261126000600_security_hardening.sql` | vistas solo SELECT, default privileges sin `authenticated`, limite de intentos en `accept_invitation` |
| 7 | `20261126000700_zero_defaults_and_income_adjustments.sql` | plantilla con TODOS los montos en 0, `create_couple` sin nombres inventados, tabla `income_adjustments`, vista `v_member_monthly_income`, totales con ingreso efectivo |
| 8 | `20261201000800_money_integrity.sql` | **APLICADA y verificada** (verify.sql chequeo 27 = true; auditoria-02): CHECK `<> 'NaN'` en columnas de dinero; mes de ajustes en 2000-01..2100-12; `v_member_monthly_income` y `v_monthly_totals` acotadas a 9,999,999,999.99 (sin overflow) |
| 9 | `20261201000900_realtime_and_member_profile.sql` | **APLICADA y verificada** (verify.sql chequeos 28-33 = true; independiente de la 0800): tiempo real privado por pareja (Broadcast desde la BD + politica en `realtime.messages`); `couple_members.profile_completed` (+ trigger false->true); `create_couple` / `accept_invitation` lo fijan |
| 10 | `20261202001000_member_name_guard.sql` | guard del nombre con normalizacion Unicode (auditoria-03 L-1); dada por aplicada |
| 11 | `20261202001100_leave_couple.sql` | **APLICADA y verificada (2026-12-02; tests 07-10 pasan contra la base real)** (encima de 0100..1000): salir de la pareja (caso A, soft-leave): `couple_members.left_at`, indice unico parcial, `public.leave_couple()`, solo miembros ACTIVOS en RLS/trigger/RPC, reingreso, vista de ingreso, evento `member_left`. Se aplica con `apply-1100.sql` (identico, verificado con `cmp`) |
| 12 | `20261202001200_expense_payer_active.sql` | **APLICADA y verificada (2026-12-02; tests 07-10 pasan contra la base real)** (auditoria-05, G10; encima de 0100..1100): trigger `BEFORE INSERT OR UPDATE OF paid_by` en `expenses`: un gasto nuevo o un cambio de pagador no puede ir a quien ya salio (`payer_not_active`, 23514). Editar un gasto viejo del exmiembro sin cambiar el pagador sigue permitido. Se aplica con `apply-1200.sql` (identico, verificado con `cmp`); prueba `tests/08_expense_payer_active.test.sql`; `verify.sql` chequeo 41 |
| 13 | `20261202001300_finance_settings_and_shared_split.sql` | **APLICADA y verificada (2026-12-02; tests 07-10 pasan contra la base real)** (encima de 0100..1100; independiente de la 1200: no toca `expenses`): fondo comun (aporte %) + reparto de gastos compartidos. Tabla `couple_finance_settings` (una fila por mes), RPC `set_finance_settings(p_contribution_pct, p_split_mode)`, `categories.is_shared`, vista `v_monthly_shared_paid`, evento realtime `settings_changed`. Se aplica con `apply-1300.sql` (identico, verificado con `cmp`; 17 KB) o por partes con `apply-1300-partes/1..4` (en orden); prueba `tests/09_finance_settings.test.sql`; `verify.sql` chequeos 42-45 |
| 14 | `20261202001400_shared_split_audit.sql` | **APLICADA y verificada (2026-12-02; tests 07-10 pasan contra la base real)** (auditoria-06; requiere la 1300): quien cambio que en el reparto. `categories.shared_changed_by/at` y `couple_finance_settings.updated_by` (los pone un trigger; clientes sin escritura) + evento realtime `category_shared_changed` (uno por sentencia: `op, couple_id, shared_count, unshared_count, category, actor_id, actor_name`). Se aplica con `apply-1400.sql` (identico, verificado con `cmp`; 9 KB); prueba `tests/10_shared_split_audit.test.sql`; `verify.sql` chequeos 46-48 |
| 15 | `20261203001500_currency_and_time_zone.sql` | **APLICADA en DEV (aduo-dev); pendiente en produccion** (encima de 0100..1400): moneda y zona horaria POR PAREJA. `couples.currency` pasa de "solo DOP" a ISO 4217 de 2 decimales (CHECK `ck_couples_currency`), `couples.time_zone text not null default 'America/Santo_Domingo'` (CHECK de forma), trigger de inmutabilidad (`currency_immutable`), `create_couple` con 5 parametros (DROP de la firma vieja de 3) y `set_finance_settings` con el mes de la zona de la pareja. Se aplica con `apply-1500.sql` (identico, verificado con `cmp`; 13 KB) o por partes con `apply-1500-partes/1..3` (en orden); prueba `tests/11_currency_time_zone.test.sql`; `verify.sql` chequeos 49-52 |

0800: con 0100..0700 ya aplicadas, pegar SOLO `migrations/20261201000800_money_integrity.sql` en el SQL Editor (o `supabase db push`)
y después correr `tests/05_money_integrity.test.sql`. Todavía NO está en `apply-all.sql` (añadirla entre la 0700 y la 0900 cuando se apruebe).
0900: con 0100..0700 ya aplicadas, pegar SOLO `supabase/apply-0900.sql` (identico a la migracion; verificado con `cmp`) en el SQL Editor, correr
`tests/05b_realtime_and_profile.test.sql` en local/staging y despues `verify.sql` (chequeos 28-33). `apply-all.sql` = 0100..0700 + 0900 (sin 0800).
1100: con 0100..1000 aplicadas, pegar SOLO `supabase/apply-1100.sql` en el SQL Editor (sin BEGIN/COMMIT; idempotente), correr
`tests/07_leave_couple.test.sql` en local/staging y despues `verify.sql` (chequeos 35-40). `apply-all.sql` NO incluye 0800, 1000 ni 1100.
1300: con 0100..1100 aplicadas (la 1200 es opcional y no interfiere), pegar `supabase/apply-1300.sql` en el SQL Editor (sin BEGIN/COMMIT; idempotente) o,
si el editor se queja del tamano, las 4 partes de `supabase/apply-1300-partes/` EN ORDEN (1-tabla-ajustes, 2-rpc-set-finance-settings,
3-categoria-compartida-y-vista, 4-tiempo-real; cada una re-ejecutable; unidas = `apply-1300.sql`). Despues `tests/09_finance_settings.test.sql` en
local/staging y `verify.sql` (chequeos 42-45). Con la 1300 aplicada el chequeo 3 de `verify.sql` (28 politicas) da false: pasa a 29 (la tabla nueva anade una
politica SELECT); es esperado. Si se reaplica 0300 (revoca los grants por columna: se pierde `update (is_shared)` y el SELECT de la tabla/vista nuevas) o 0500/0600/0700,
reaplicar la 1300. `apply-all.sql` NO incluye la 1300.
1500 (moneda y zona por pareja, requiere 0100..1400): pegar `supabase/apply-1500.sql` en el SQL Editor (sin BEGIN/COMMIT; idempotente; 13 KB) o las 3 partes de
`supabase/apply-1500-partes/` EN ORDEN. Aplicarla ANTES de desplegar la app nueva (la app vieja sigue funcionando: llama create_couple con 3 argumentos y los
DEFAULT dan DOP / Santo Domingo). Despues `tests/11_currency_time_zone.test.sql` en local/staging/dev y `verify.sql` (chequeos 49-52; los 26, 29, 38 y 43 ya
miran la firma nueva de 5 parametros). Tras aplicarla hay que regenerar `database.types.ts`. El DOWN esta comentado al final de la migracion.
1400 (auditoria-06, requiere la 1300): pegar `supabase/apply-1400.sql` en el SQL Editor (sin BEGIN/COMMIT; idempotente; 9 KB, sin partes). Despues
`tests/10_shared_split_audit.test.sql` en local/staging y `verify.sql` (chequeos 46-48). La app ya entiende `category_shared_changed` (antes de aplicar no llega).
Si despues de la 1100 se reaplica 0300 (reescribe `is_couple_member` SIN `left_at`: un ex-miembro recuperaria acceso), 0400 (`create_invitation`),
0600/0700/0900 (`accept_invitation`/`create_couple`), 0800 (`v_member_monthly_income`), 1000 (guard) o 0200 (trigger max 2), reaplicar la 1100 inmediatamente.
Si se reaplica 0300 (o 0600/0700) despues de la 0900, volver a aplicar la 0900: 0300 revoca los grants por columna (incl. `profile_completed`) y
0600/0700 redefinen `accept_invitation`/`create_couple` sin `profile_completed`.

Aplicar, a elegir UNA vía (no mezclar):
- **CLI**: `supabase db reset` (local) o `supabase db push` (remoto): aplica `migrations/` en orden de nombre.
- **Ya aplicaste 0100..0600 (ya hecho)**: pegar SOLO `supabase/apply-0700.sql` en el SQL Editor (es identico a la migracion 0700;
  no reaplica nada anterior) o, con CLI, `supabase db push`. No uses `apply-all.sql` encima de un proyecto ya migrado con otra via.
- **SQL Editor, proyecto vacio**: pegar `supabase/apply-all.sql` completo y ejecutar una vez. Es la concatenación literal de
  0100..0700 + 0900, sin la 0800 (no añade lógica; si cambia una migración hay que regenerarlo). No agregar BEGIN/COMMIT. Si se añade una
  migración nueva, añadirla al final de `apply-all.sql` con el mismo separador.
- Después: pegar `supabase/verify.sql` (solo lectura). Al correr el archivo entero el editor muestra la última consulta
  (sección 10, resumen): todas las filas deben tener `ok = true`. El detalle y los resultados esperados están comentados
  en cada consulta; la lista de "Exposed schemas" y avisos del dashboard hay que revisarla a mano.

La 0700 es re-ejecutable por si sola (CREATE OR REPLACE / IF NOT EXISTS / DROP POLICY IF EXISTS) y NO revoca nada de 0300.
Idempotencia: cada archivo es re-ejecutable, pero **siempre reaplicar la cadena completa en orden**. Re-ejecutar solo
0300 después de 0500/0600 revoca el SELECT de las vistas hasta reaplicar 0500/0600 (0300 hace `revoke all on all tables`).
Revisión estática y hallazgos abiertos: `supabase/REVISION.md`.
Rollback: cada archivo trae su bloque `DOWN` (comentado; los DROP de tablas son destructivos, confirmar antes).

Pruebas. **No usan pgTAP**: son bloques `DO` con `assert` (plpgsql) que simulan usuarios con `insert into auth.users`,
`set_config('request.jwt.claims', ...)` (lo que lee `auth.uid()`) y `set local role anon|authenticated`; terminan en
`ROLLBACK` y no dejan datos. Éxito = ninguna excepción (`raise notice 'OK ...'` puede no verse en el SQL Editor).
Requieren las migraciones aplicadas y un rol que pueda insertar en `auth.users` y asumir `anon`/`authenticated`
(`postgres` en Supabase). Correrlas solo en local/staging, nunca contra producción.

En el **SQL Editor**: abrir cada `tests/0X_*.test.sql`, pegar el archivo completo y ejecutar (uno por vez, en este orden:
01, 02, 03, 04). Resultado esperado: "Success. No rows returned". Si falla, el mensaje es `assertion failed` + el texto del
`assert`; después ejecutar `rollback;` aparte por si la transacción quedó abierta. `04` requiere la 0700. `03` asume `now()` constante dentro de
la transacción (lo es) y la migración 0600 aplicada.

Por CLI/psql (BD con migraciones aplicadas):
```
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_template_totals.test.sql
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/02_rls_isolation.test.sql
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/03_security_hardening.test.sql
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/04_income_adjustments.test.sql
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/05_money_integrity.test.sql   # requiere la 0800
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/05b_realtime_and_profile.test.sql   # requiere la 0900 (y realtime.send / realtime.messages)
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/06_member_name_guard.test.sql        # requiere la 1000
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/07_leave_couple.test.sql             # requiere 0800 + 0900 + 1000 + 1100 (y realtime.messages)
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/09_finance_settings.test.sql         # requiere 0100..1100 + 1300 (la 1200 es opcional; y realtime.messages)
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/10_shared_split_audit.test.sql       # requiere 0100..1100 + 1300 + 1400 (y realtime.messages)
```
Cada una imprime `OK ...` si todos los `assert` pasan.

## Tablas
`couples`, `couple_members` (ingreso mensual, `profile_completed` (0900), `left_at` (1100: NULL = activo), max 2 ACTIVOS, un usuario = una pareja ACTIVA), `budget_groups` (fijo|variable|hijo),
`categories` (planned_amount, frequency mensual|anual, `monthly_amount` generada: anual = /12), `expenses`,
`goals`, `monthly_snapshots` (unico por pareja y mes), `invitations` (guarda solo hash SHA-256 del codigo),
`income_adjustments` (0700, ver abajo), `couple_finance_settings` (1300: aporte % y modo de reparto por mes; ver "Fondo comun y reparto").
`categories.is_shared` (1300, boolean not null default false): categoria de gasto compartido.

## RPC (todas `SECURITY DEFINER`, `search_path=''`, solo rol `authenticated`, identidad via `auth.uid()`)

```
public.create_couple(p_name text default 'Nuestra pareja', p_display_name text default 'Yo',
                     p_monthly_income numeric default 0, p_currency text default 'DOP',
                     p_time_zone text default 'America/Santo_Domingo') returns uuid  -- couple_id; siembra plantilla (montos en 0, desde 0700); 5 parametros desde 1500
public.create_invitation(p_ttl_hours integer default 48)
                     returns table (code text, expires_at timestamptz)          -- codigo 10 chars, visible solo aqui
public.accept_invitation(p_code text) returns uuid                              -- couple_id, o NULL si el codigo es invalido/usado/expirado (0600; desde 0900 el miembro nuevo entra con profile_completed = false; desde 1100 reactiva la fila si ya fue miembro de ESA pareja)
public.leave_couple() returns void                                              -- 1100: sin parametros; marca left_at = now() en la fila activa de auth.uid()
public.set_finance_settings(p_contribution_pct numeric default null,
                            p_split_mode text default null) returns void        -- 1300: fija aporte % y/o modo del MES ACTUAL (ver "Fondo comun y reparto")
```
Desde 0700 `create_couple` ya NO inventa nombres: nombre de pareja o propio vacio/NULL => `invalid_name` (errcode 22023). La firma
(`text, text, numeric`) no cambia; los DEFAULT de los parametros se conservan porque `CREATE OR REPLACE` no permite quitarlos
(quitarlos = DROP + CREATE, args requeridos en `database.types.ts` y tests con `create_couple('x')` rotos). La app siempre envia los 3.
Desde 1500 la firma es de 5 parametros (la de 3 se ELIMINA con DROP: dos sobrecargas con DEFAULT serian ambiguas para PostgREST). `p_currency` y
`p_time_zone` tienen DEFAULT ('DOP' / 'America/Santo_Domingo') SOLO por compatibilidad con la app vieja durante el despliegue (en produccion la 1500 se
aplica ANTES de desplegar la app nueva); cuando no quede ningun cliente viejo se pueden quitar con DROP + CREATE. La app nueva debe enviar los 5.
Errores nuevos (22023): `invalid_currency` (no son 3 letras A-Z tras `upper(btrim())`, esta vacia/NULL, o es una moneda que no usa 2 decimales) e
`invalid_time_zone` (no existe en `pg_timezone_names`; nombre exacto). Orden de validacion: `not_authenticated`, `already_in_couple`, `invalid_name`,
`invalid_currency`, `invalid_time_zone`.
Errores (mensaje): `invalid_name` (0700), `not_authenticated`, `already_in_couple`, `not_in_couple`, `couple_full`,
`invalid_ttl`, `too_many_attempts` (5 fallos / 15 min por usuario, 0600). Desde 0600 `accept_invitation` ya NO lanza
`invalid_or_expired_invitation`: devuelve NULL para que el intento fallido quede registrado.

## Perfil pendiente (0900): `couple_members.profile_completed boolean not null`
- Miembros existentes = `true` (backfill por `ADD COLUMN ... DEFAULT true`, sin reescribir la tabla); luego el DEFAULT pasa a `false`.
- `create_couple` => `true` (el creador ya dio nombre e ingreso). `accept_invitation` => `false`, con `display_name = 'Pareja'` e ingreso 0 como antes.
  `accept_invitation` es la de 0600 sin cambios (misma firma `(p_code text) returns uuid`, NULL ante codigo invalido/usado/expirado,
  `too_many_attempts`, 5 fallos/15 min, uso unico atomico, maximo 2 miembros) salvo `profile_completed = false`.
- La app debe redirigir al paso obligatorio mientras el miembro tenga `profile_completed = false` y al terminar hacer UNA actualizacion:
  `update couple_members set display_name = $1, monthly_income = $2, profile_completed = true where user_id = auth.uid()`
  (RLS limita a la fila propia; `authenticated` solo tiene UPDATE de `display_name, monthly_income, profile_completed`).
- Trigger `trg_couple_members_profile_guard` (todos los roles): `profile_completed` solo `false -> true` (si no, `invalid_profile_transition`,
  SQLSTATE 23514) y al completar el nombre no puede ser vacio ni `Pareja` (cualquier mayuscula/espacios) => `invalid_name` (22023).

## Tiempo real entre parejas (0900): Broadcast privado desde la BD
**Decision: (b) Broadcast desde la BD con canal PRIVADO por pareja, no `postgres_changes`.** En `postgres_changes` los DELETE no pasan por
RLS y no admiten filtro por columna (el cliente recibiria ids de borrados de otras parejas); con REPLICA IDENTITY DEFAULT el `old` solo trae la PK
(sin `couple_id` para filtrar) y con FULL traeria la fila entera (monto, nota, `created_by`); ademas difunde la fila completa y evalua RLS por
suscriptor. Con Broadcast el payload lo arma el trigger (minimo) y la autorizacion es una politica sobre `realtime.messages`.
Las tablas NO se agregan a la publication `supabase_realtime` (verify chequeo 33).

- Topic: `couple:<couple_id>` (uuid en minusculas, forma exacta; otra forma => sin acceso). Politica `rt_couple_broadcast_select`
  (SELECT, `authenticated`, solo `extension = 'broadcast'`): `private.is_couple_member(private.couple_topic_id(realtime.topic()))`.
  Sin politica INSERT: los clientes NO pueden emitir ni suplantar eventos; solo los triggers SECURITY DEFINER (`realtime.send(..., private => true)`).
  Un fallo de Realtime en un trigger se captura (WARNING) y no revierte la escritura del usuario.
- Nota de plataforma: `realtime.send` de Supabase agrega una clave `id` (uuid aleatorio, sin datos) a todo payload objeto que no la traiga. Los eventos `expense` e `income_adjustment` ya llevan `id` propio (el de la fila); `member_joined`, `member_left`, `settings_changed` y `category_shared_changed` llegan con un `id` adicional que NO esta en las tablas de payload de abajo. El cliente debe ignorarlo; los tests lo excluyen al comparar claves (`pg_temp.jkeys` filtra `id`).
- Estado (2026-12-02): las migraciones 1100, 1200, 1300 y 1400 ya estan APLICADAS en la base real y verificadas con `tests/07..10` (ejecutados con rollback, sin alterar datos).
- Eventos (nombre del evento Broadcast -> `payload`); `op` = `INSERT | UPDATE | DELETE`:

| Evento | Se emite en | Payload (claves exactas) |
|---|---|---|
| `expense` | INSERT/UPDATE/DELETE de `expenses` | `op, id, couple_id, amount, category_id, category, actor_id, actor_name` |
| `income_adjustment` | INSERT/UPDATE/DELETE de `income_adjustments` | `op, id, couple_id, member_id, kind, amount, label, actor_id, actor_name` |
| `member_joined` | INSERT de `couple_members` cuando ya habia otro miembro (no el creador) | `op:'INSERT', couple_id, user_id, display_name` (`'Pareja'` hasta que complete el perfil) |
| `member_profile_completed` | UPDATE `profile_completed` false->true | `op:'UPDATE', couple_id, user_id, display_name` |
| `member_left` (1100) | UPDATE `left_at` NULL -> NO NULL (`leave_couple()`) | `op:'UPDATE', couple_id, user_id, display_name` |
| `member_joined` (1100, reingreso) | UPDATE `left_at` NO NULL -> NULL (`accept_invitation` reactiva la fila) | `op:'UPDATE', couple_id, user_id, display_name` (el alta nueva sigue siendo `op:'INSERT'`; el nombre es el que ya tenia, no `'Pareja'`) |
| `settings_changed` (1300) | INSERT/UPDATE de `couple_finance_settings` (`set_finance_settings`); un UPDATE sin cambio de pct ni modo NO emite | `op, couple_id, effective_from, contribution_pct, split_mode, actor_id, actor_name` |

  `actor_id` = `auth.uid()` de quien hizo el cambio (si no hay JWT, `created_by`); `actor_name` = su `display_name`. NUNCA viajan: `note`, `created_by`,
  `spent_on`, `month`, ingresos base, `code_hash`/codigo ni nada de otra pareja. El cliente debe ignorar los eventos con `actor_id` = su propio user id
  (el emisor tambien recibe el mensaje) y, ante cualquier evento, refrescar con una consulta normal (RLS) en lugar de fiarse del payload para los totales.
- Suscripcion del cliente (supabase-js v2 reciente):
  ```ts
  await supabase.realtime.setAuth()            // JWT del usuario ANTES de suscribir (y cuando el token se renueve)
  const ch = supabase.channel(`couple:${coupleId}`, { config: { private: true } })
    .on('broadcast', { event: 'expense' }, ({ payload }) => { /* ... */ })
    .on('broadcast', { event: 'income_adjustment' }, ({ payload }) => { /* ... */ })
    .on('broadcast', { event: 'member_joined' }, ({ payload }) => { /* ... */ })
    .on('broadcast', { event: 'member_profile_completed' }, ({ payload }) => { /* ... */ })
    .on('broadcast', { event: 'member_left' }, ({ payload }) => { /* 1100: si payload.user_id es el propio usuario => removeChannel + ir a /onboarding; si no, refrescar */ })
    .on('broadcast', { event: 'settings_changed' }, ({ payload }) => { /* 1300: ignorar si payload.actor_id es el propio usuario; si no, avisar "<actor_name> cambio el fondo comun" y releer couple_finance_settings */ })
    .subscribe()
  // al desmontar / cerrar sesion: supabase.removeChannel(ch)
  ```
  Si la suscripcion termina en `CHANNEL_ERROR`/`TIMED_OUT` es que no es miembro del topic (o falta `setAuth`/`private: true`).
- Ajustes del proyecto (a mano): Dashboard > Realtime > Settings: desactivar "Allow public access"; no exponer el schema `realtime` en la Data API.

## Salir de la pareja (1100, caso A: soft-leave)
Decision de producto: cada persona puede salirse de SU pareja; NO existe "quitar a la otra persona" ni "borrar la pareja". La fila de
`couple_members` NO se borra (los gastos guardan `paid_by` con FK compuesta y el historial debe conservarse): se marca `left_at = now()`.
- `public.leave_couple() returns void`: SECURITY DEFINER, `search_path=''`, sin parametros (identidad = `auth.uid()`), `revoke ... from public, anon` +
  `grant execute ... to authenticated`. Errores: `not_authenticated`, `not_in_couple` (sin fila activa; tambien la 2da llamada de un doble clic o de
  una llamada concurrente: el cliente puede tratarlo como "ya saliste"). Permitido con `profile_completed = false` y al unico miembro activo.
  Efecto: `left_at = now()` y se BORRAN las invitaciones pendientes de la pareja (equivale a caducarlas); quien se queda debe generar un codigo nuevo.
- "Miembro" = fila con `left_at is null`: `private.is_couple_member` (RLS y politica de `realtime.messages`), trigger de max 2 (cuenta activos; tambien en
  la reactivacion), indice unico parcial `uq_couple_members_active_user (user_id) where left_at is null` (reemplaza `uq_couple_members_user`; la pk
  `(couple_id, user_id)` sigue siendo el destino de las FK compuestas), `create_couple`/`accept_invitation` (`already_in_couple` solo con pareja activa) y
  `create_invitation` (pareja y limite de 2 = solo activos; quien salio recibe `not_in_couple`).
- Quien salio: sin acceso a NADA de esa pareja (ni a su propia fila antigua); queda libre para `create_couple` o `accept_invitation` en otra.
- Quien se queda: conserva todo, lee `couple_members` con la fila del que salio (`left_at` no nulo, `display_name` para mostrar quien pago) y puede invitar.
- Pareja "huerfana": si sale el unico miembro activo, la pareja queda con 0 activos, sin acceso para nadie, datos intactos y sin forma de unirse
  (sus invitaciones se borraron y nadie activo puede crear otra). Borrado definitivo = caso C futuro (no implementado).
- Reingreso a la MISMA pareja (invitacion nueva): `accept_invitation` REACTIVA la fila (`left_at = NULL`, `profile_completed = false`) en vez de insertar;
  `display_name` y `monthly_income` se conservan (cambiarlos reescribiria sus meses pasados). El guard de perfil permite ese unico `true -> false`
  (cuando `left_at` pasa de NO NULL a NULL; los clientes no pueden). Si la pareja ya tiene 2 activos => `couple_full` y todo hace rollback.
- `left_at` lo escribe solo la RPC: `authenticated` no tiene INSERT/UPDATE sobre esa columna (si SELECT), sin DELETE en `couple_members`.
- Ingreso del que salio (vista `v_member_monthly_income`, y por tanto `v_monthly_totals.total_income`): su fila existe solo en meses ANTERIORES a
  `date_trunc('month', left_at)`; del mes de salida en adelante desaparece (tambien su `base_income`). Los gastos que pago se conservan en todos los meses.
  Consecuencia: al salir uno, el `total_income` del mes actual y futuros baja a lo de quien se queda; los meses pasados no cambian.
  Limite conocido: el que se queda aun puede leer `couple_members.monthly_income` (base vigente) y los `income_adjustments` del que salio por la tabla.
- Contrato del cliente (tiempo real, 1100): evento `member_left` `{op:'UPDATE', couple_id, user_id, display_name}` por el topic `couple:<id>`; un reingreso emite
  `member_joined` con `op:'UPDATE'`. Quien salio debe hacer `supabase.removeChannel(ch)` en el mismo momento: Realtime valida la politica al suscribir,
  asi que un canal ya abierto podria seguir recibiendo hasta que se renueve el token o se reconecte (ver REVISION G).

## Vistas (`security_invoker = true`, heredan RLS)
- `v_monthly_group_totals(couple_id, month, group_id, group_name, kind, planned, spent, remaining, pct_used)`
- `v_member_monthly_income(couple_id, month, member_id, display_name, base_income, replace_amount, added, subtracted, effective_income)` (0700):
  ingreso efectivo por miembro y mes. `base_income` = `couple_members.monthly_income`; si hay un `reemplazar` ese mes el base se sustituye
  por su monto (`replace_amount`, NULL = sin reemplazo); luego `+ added - subtracted`; `effective_income = greatest(..., 0)`.
  Meses = con gastos + con ajustes + mes actual.
- `v_monthly_totals(couple_id, month, total_income, total_planned, total_spent, surplus_planned, surplus_real)`
  (`surplus_planned = ingreso - plan`, `surplus_real = ingreso - gasto real`). Desde 0700 `total_income` = suma del ingreso EFECTIVO
  de los miembros ese mes (mismas columnas y orden que antes).
- `pct_used` (grupos) es **NULL cuando `planned = 0`** (sin plan no hay porcentaje; no hay division por cero). Con todo en cero es NULL en todas las
  filas; el gasto sin plan se ve en `remaining < 0`. La app debe tratar NULL como "sin plan".

- `v_monthly_shared_paid(couple_id, month, paid_by, shared_total)` (1300): por pareja, mes (dia 1) y pagador (`user_id`), suma de los gastos de categorias con
  `is_shared = true`. `security_invoker`, solo SELECT para `authenticated`, `shared_total` acotado a 9,999,999,999.99 (sin overflow, como 0800). Un mes/pagador sin
  gastos compartidos NO tiene fila (la app lo trata como 0). Incluye gastos pagados por quien ya salio (historial; ver abajo).

## Fondo comun y reparto (1300)
Decision de producto: cada persona aporta un PORCENTAJE de su ingreso EFECTIVO del mes al fondo comun (`aporte_i = ingreso_efectivo_i * pct / 100`; disponible = suma de
aportes). Los gastos de categorias marcadas COMPARTIDAS se reparten segun un modo por pareja. La BD guarda el ajuste y expone lo pagado; **el balance lo calcula la app**
(funcion pura en centimos enteros: `debeA = round(S*shareA)`, `debeB = S - debeA`, `balance = pago - debe`; ingresos totales 0 => 50/50). Sin gastos personales ni pagos entre ustedes.
- Tabla `couple_finance_settings(couple_id, effective_from, contribution_pct numeric(5,2), split_mode, created_by, created_at, updated_at)`, PK `(couple_id, effective_from)`,
  FK a `couples` (cascade). `effective_from` = dia 1 (CHECK, 2000-01..2100-12). `contribution_pct` 0..100 y no NaN. `split_mode` in `off | 50_50 | proporcional`
  (`proporcional` = proporcional a los APORTES; con el mismo % equivale a proporcional a ingresos). El % es de la PAREJA (el mismo para los dos).
  RLS: SELECT solo para miembros ACTIVOS (`is_couple_member`); sin INSERT/UPDATE/DELETE para clientes (ni grants ni politicas); `anon` sin nada.
- **Valores efectivos para un mes M** (la app debe aplicar esta regla): la fila con mayor `effective_from <= M` (M = `YYYY-MM-01`); **sin fila => 100 y `off`**
  (un mes anterior a la primera fila tambien vale 100/`off`). Sin cifras precargadas: una pareja nueva no tiene filas.
- Vigencia: los cambios valen desde el MES ACTUAL (en la zona horaria de la pareja, `couples.time_zone`; antes de la 1500 era siempre America/Santo_Domingo) hacia adelante. Cada mes tiene su fila (append por mes); la RPC solo escribe la fila del mes
  actual (calculada en la BD, nunca por fecha del cliente), asi que los meses pasados conservan el ajuste con que se calcularon. Cambios dentro del mismo mes
  actualizan esa fila; el primer cambio de un mes nuevo crea una fila nueva (hereda lo vigente en el campo que no se envia).
- `public.set_finance_settings(p_contribution_pct numeric default null, p_split_mode text default null) returns void`: SECURITY DEFINER, `search_path=''`, identidad solo
  `auth.uid()` (la pareja se deduce de la membresia ACTIVA; no hay `couple_id` en la firma), `revoke ... from public, anon` + `grant execute ... to authenticated`.
  NULL = "conservar el valor vigente de ese campo" (la app envia ambos; si solo cambia uno, el otro conserva lo que rige hoy; ambos NULL => `nothing_to_change`).
  Cualquiera de los DOS miembros activos puede llamarla. Un miembro con `profile_completed = false` NO puede (`profile_incomplete`): su % se aplicaria a un ingreso que
  aun no declaro. Serializa con `couples FOR UPDATE` y revalida la membresia tras el bloqueo. El % se redondea a 2 decimales.
  Errores (mensaje): `not_authenticated` (28000), `not_in_couple` (P0001; tambien quien ya salio), `profile_incomplete` (P0001), `invalid_contribution_pct`
  (22023: NaN, Infinity, <0 o >100), `invalid_split_mode` (22023), `nothing_to_change` (22023).
- `categories.is_shared boolean not null default false`: ninguna categoria nace compartida (ni la plantilla ni las existentes). `authenticated` recibe `update (is_shared)`
  (los grants por columna son aditivos: `couple_id`, `id`, `monthly_amount`, `created_at` siguen sin UPDATE); la politica `categories_update` (miembro activo de la propia pareja)
  no cambio. El INSERT de tabla de 0300 ya cubre crear una categoria con `is_shared`.
- LIMITES: (a) `is_shared` es un valor vigente, NO historico: marcar/desmarcar una categoria cambia `v_monthly_shared_paid` de TODOS los meses (como el plan y el ingreso base,
  REVISION E3); el modo y el % si son historicos (fila por mes). (b) `v_monthly_shared_paid` incluye lo pagado por quien ya salio (su fila de `couple_members` se conserva);
  su ingreso, en cambio, desaparece de `v_member_monthly_income` desde el mes de su salida (1100): la app debe decidir como mostrar/omitir el balance de esos meses.
  (c) Cambiar `is_shared` no emite evento realtime; solo `settings_changed` avisa del aporte y del modo.
- Contrato del cliente (tiempo real): evento `settings_changed` en `couple:<couple_id>`, payload `{op:'INSERT'|'UPDATE', couple_id, effective_from:'YYYY-MM-DD',
  contribution_pct:number, split_mode, actor_id, actor_name}`. El emisor tambien lo recibe: ignorar `actor_id` propio; ante el evento releer `couple_finance_settings` (RLS) en
  vez de fiarse del payload. Un fallo de Realtime no revierte el cambio (WARNING).
- App (pendiente): regenerar/actualizar `database.types.ts` (tabla, RPC con args opcionales, columna `is_shared`, vista), leer ajustes y `v_monthly_shared_paid`, funcion pura de balance,
  UI de ajuste y de marcar categorias, suscripcion a `settings_changed`.

## Moneda y zona horaria por pareja (1500)
- Cada pareja tiene UNA moneda (`couples.currency`, char(3)) y UNA zona (`couples.time_zone`, text), elegidas en `create_couple` y **inmutables** (v1, sin
  conversion de monedas): el trigger `trg_couples_locale_immutable` (BEFORE UPDATE OF currency, time_zone) lanza `currency_immutable` (23514) para TODOS los
  roles, duenio incluido; los clientes ya no tenian UPDATE sobre esas columnas (solo `name`, 0300) y no se amplia. Un UPDATE que reasigna el mismo valor pasa.
- `ck_couples_currency`: `currency ~ '^[A-Z]{3}$'` y NO en JPY, KRW, CLP, ISK, UGX, VND, PYG, XOF, XAF, XPF, KMF, GNF, RWF, DJF, BIF, VUV, KWD, BHD, OMR, JOD,
  TND, IQD, LYD (monedas que no usan 2 decimales: el esquema es numeric(12,2)). No hay lista blanca ISO: cualquier otro codigo de 3 letras se acepta.
- `ck_couples_time_zone_shape`: longitud <= 64 y `^[A-Za-z0-9_+/-]+$` (solo la FORMA; la existencia se valida en la RPC contra `pg_timezone_names`).
- Las parejas existentes quedan EXACTAMENTE como estaban: `DOP` y `America/Santo_Domingo` (el DEFAULT de la columna nueva rellena las filas).
- Lectura: `couples` ya se lee por SELECT a nivel de tabla + politica `couples_select`; las columnas nuevas heredan ese privilegio (authenticated si, anon no).
- `set_finance_settings` calcula el mes actual con `couples.time_zone` de la pareja (misma firma y errores que en 1300).
- Las vistas `v_member_monthly_income` / `v_monthly_*` NO usan la zona de la pareja (ver REVISION seccion I).

## income_adjustments (0700)
Ajustes de ingreso de un miembro en un mes: `(id, couple_id, member_id, month, kind, amount, label, note, created_by, created_at, updated_at)`.
- `month` = primer dia del mes (CHECK). `kind` in `sumar | restar | reemplazar`. `amount numeric(12,2) >= 0`, **sin default** (omitirlo = error).
  `label` 1..80 chars, `note` opcional <= 500.
- FK compuesta `(couple_id, member_id) -> couple_members (couple_id, user_id)` (`member_id` = `user_id` del miembro). Un unico `reemplazar`
  por miembro y mes (indice unico parcial `uq_income_adjustments_replace_month`).
- RLS: la pareja lee todo; cada miembro inserta/actualiza/borra SOLO los suyos (`member_id = auth.uid()`; INSERT exige `created_by = auth.uid()`).
  Politicas separadas por operacion. UPDATE solo en `month, kind, amount, label, note` (`couple_id`, `member_id`, `created_by` inmutables).
  Meses pasados editables. `anon` sin ningun privilegio.
- LIMITACION (sin snapshot): el ingreso base es UN valor vigente (`couple_members.monthly_income`), no historico. Cambiarlo cambia el
  ingreso efectivo de **todos los meses sin `reemplazar`**, incluidos los pasados (el plan tampoco es historico: ver Supuestos).
  Para congelar un mes pasado hay que registrar un `reemplazar` en ese mes (la app puede hacerlo al cambiar el ingreso base).
  `monthly_snapshots` sigue siendo el mecanismo de cierre de mes, a cargo de la app.

## Seguridad
- RLS activo en las 9 tablas (8 + income_adjustments, 0700) y en `couple_finance_settings` (1300; 29 politicas en total); `anon` sin ningun privilegio; politicas separadas SELECT/INSERT/UPDATE/DELETE.
- IDOR: politicas por `couple_id` + FKs compuestas `(couple_id, x_id)` que impiden referenciar filas de otra pareja;
  `couple_id` no es actualizable (privilegio de columna); `expenses.created_by` debe ser el usuario.
- `couples`/`couple_members`/`invitations`: sin INSERT/DELETE directo, solo por RPC. `code_hash` no es legible.
- Helper `private.is_couple_member` fuera de schema expuesto; el schema `private` NO debe agregarse a "Exposed schemas".

## Supuestos
- Plantilla (desde 0700): 3 grupos (Fijos, Variables, Hijo(a)) y 14 categorias con nombres fijos, **todos los montos planeados en 0**; Cumpleaños y
  Navidad conservan frecuencia `anual`. Todo (montos, ingresos, ajustes) lo introduce el usuario. La plantilla nunca pisa montos ya fijados.
  (Antes de 0700: Fijos 21,800; Variables 28,200; Hijo(a) 10,583.34.) Parejas creadas antes de 0700 conservarian esos montos (hoy no hay ninguna).
- Defaults restantes a nivel de tabla (no son montos y la app los sobreescribe): `couples.name` = 'Nuestra pareja', `couple_members.display_name` = 'Yo'
  y el 'Pareja' que `accept_invitation` inserta (la app lo reemplaza en el onboarding). No se tocaron.
- Un usuario pertenece a una sola pareja ACTIVA (puede tener filas historicas con `left_at`); ambos miembros tienen permisos iguales; miembros solo editan su propio ingreso.
- Salirse de una pareja: `leave_couple()` (1100, soft-leave). Quitar a la otra persona / borrar la pareja (caso C) NO esta implementado.
- `monthly_snapshots` los inserta/actualiza la app (sin DELETE); no hay RPC de cierre de mes.
- Vistas: meses = meses con gastos + mes actual; el plan es constante cada mes.
- Brute-force de codigos: 32^10 combinaciones + limite de 5 fallos / 15 min por usuario en la propia RPC (0600; un
  limite en la app no sirve porque la RPC es invocable directo por PostgREST con la anon key + JWT).
- `gen_random_uuid()` (v4) en PKs: tablas pequenas por pareja, sin problema de fragmentacion relevante.
