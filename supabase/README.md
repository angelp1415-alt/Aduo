# Esquema Supabase - pareja-app

PostgreSQL 15+ (Supabase). Moneda DOP, `numeric(12,2)`. Sin proyecto Supabase aun: SQL listo para aplicar.
Estado: escrito, **no ejecutado** contra una BD real (revisar al primer `db reset`).

## Orden de aplicacion

| # | Archivo (`supabase/migrations/`) | Contenido |
|---|---|---|
| 1 | `20261126000100_extensions_and_utils.sql` | pgcrypto, schema `private`, trigger `set_updated_at` |
| 2 | `20261126000200_core_tables.sql` | tablas, FKs compuestas, CHECKs, indices, trigger max 2 miembros |
| 3 | `20261126000300_rls_and_grants.sql` | helper `private.is_couple_member`, GRANTs minimos, RLS + politicas por operacion |
| 4 | `20261126000400_rpc_functions.sql` | plantilla sembrada + RPC |
| 5 | `20261126000500_views.sql` | vistas `security_invoker` |
| 6 | `20261126000600_security_hardening.sql` | vistas solo SELECT, default privileges sin `authenticated`, limite de intentos en `accept_invitation` |

Aplicar, a elegir UNA vía (no mezclar):
- **CLI**: `supabase db reset` (local) o `supabase db push` (remoto): aplica `migrations/` en orden de nombre.
- **SQL Editor (sin CLI)**: pegar `supabase/apply-all.sql` completo y ejecutar una vez. Es la concatenación literal de
  0100..0600 (no añade lógica; si cambia una migración hay que regenerarlo). No agregar BEGIN/COMMIT. Si se añade una
  migración 0700+, añadirla al final de `apply-all.sql` con el mismo separador.
- Después: pegar `supabase/verify.sql` (solo lectura). Al correr el archivo entero el editor muestra la última consulta
  (sección 10, resumen): todas las filas deben tener `ok = true`. El detalle y los resultados esperados están comentados
  en cada consulta; la lista de "Exposed schemas" y avisos del dashboard hay que revisarla a mano.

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
01, 02, 03). Resultado esperado: "Success. No rows returned". Si falla, el mensaje es `assertion failed` + el texto del
`assert`; después ejecutar `rollback;` aparte por si la transacción quedó abierta. `03` asume `now()` constante dentro de
la transacción (lo es) y la migración 0600 aplicada.

Por CLI/psql (BD con migraciones aplicadas):
```
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_template_totals.test.sql
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/02_rls_isolation.test.sql
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/03_security_hardening.test.sql
```
Cada una imprime `OK ...` si todos los `assert` pasan.

## Tablas
`couples`, `couple_members` (ingreso mensual, max 2, un usuario = una pareja), `budget_groups` (fijo|variable|hijo),
`categories` (planned_amount, frequency mensual|anual, `monthly_amount` generada: anual = /12), `expenses`,
`goals`, `monthly_snapshots` (unico por pareja y mes), `invitations` (guarda solo hash SHA-256 del codigo).

## RPC (todas `SECURITY DEFINER`, `search_path=''`, solo rol `authenticated`, identidad via `auth.uid()`)

```
public.create_couple(p_name text default 'Nuestra pareja', p_display_name text default 'Yo',
                     p_monthly_income numeric default 0) returns uuid          -- couple_id; siembra plantilla
public.create_invitation(p_ttl_hours integer default 48)
                     returns table (code text, expires_at timestamptz)          -- codigo 10 chars, visible solo aqui
public.accept_invitation(p_code text) returns uuid                              -- couple_id, o NULL si el codigo es invalido/usado/expirado (0600)
```
Errores (mensaje): `not_authenticated`, `already_in_couple`, `not_in_couple`, `couple_full`,
`invalid_ttl`, `too_many_attempts` (5 fallos / 15 min por usuario, 0600). Desde 0600 `accept_invitation` ya NO lanza
`invalid_or_expired_invitation`: devuelve NULL para que el intento fallido quede registrado.

## Vistas (`security_invoker = true`, heredan RLS)
- `v_monthly_group_totals(couple_id, month, group_id, group_name, kind, planned, spent, remaining, pct_used)`
- `v_monthly_totals(couple_id, month, total_income, total_planned, total_spent, surplus_planned, surplus_real)`
  (`surplus_planned = ingreso - plan`, `surplus_real = ingreso - gasto real`).

## Seguridad
- RLS activo en las 8 tablas; `anon` sin ningun privilegio; politicas separadas SELECT/INSERT/UPDATE/DELETE.
- IDOR: politicas por `couple_id` + FKs compuestas `(couple_id, x_id)` que impiden referenciar filas de otra pareja;
  `couple_id` no es actualizable (privilegio de columna); `expenses.created_by` debe ser el usuario.
- `couples`/`couple_members`/`invitations`: sin INSERT/DELETE directo, solo por RPC. `code_hash` no es legible.
- Helper `private.is_couple_member` fuera de schema expuesto; el schema `private` NO debe agregarse a "Exposed schemas".

## Supuestos
- Plantilla: Fijos 21,800; Variables 28,200; Hijo(a) 10,583.34 mensual (anuales /12 redondeado a 2 decimales).
- Un usuario pertenece a una sola pareja; ambos miembros tienen permisos iguales; miembros solo editan su propio ingreso.
- Salirse de una pareja / borrar pareja no esta implementado (requeriria RPC aparte).
- `monthly_snapshots` los inserta/actualiza la app (sin DELETE); no hay RPC de cierre de mes.
- Vistas: meses = meses con gastos + mes actual; el plan es constante cada mes.
- Brute-force de codigos: 32^10 combinaciones + limite de 5 fallos / 15 min por usuario en la propia RPC (0600; un
  limite en la app no sirve porque la RPC es invocable directo por PostgREST con la anon key + JWT).
- `gen_random_uuid()` (v4) en PKs: tablas pequenas por pareja, sin problema de fragmentacion relevante.
