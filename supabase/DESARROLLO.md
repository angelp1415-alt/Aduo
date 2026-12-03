# Base de datos de DESARROLLO (aduo-dev)

Proyecto Supabase de desarrollo, con el mismo esquema que produccion. Sin datos reales.

- Nombre: `aduo-dev`
- Project ref: `<project-ref-dev>` (region us-east-2, Postgres 17.12)
- Fecha de preparacion: 2026-12-03
- Creacion: proyecto nuevo y vacio creado en la organizacion de Supabase del equipo; el esquema se aplico
  con el conector MCP de Supabase (`apply_migration`, una llamada por archivo de `supabase/migrations/`, en orden).
- No hay secretos en este archivo. Las claves y la URL van en `.env.development.local` (no se versiona).

## ADVERTENCIAS

- Esta base se usa con `next dev` via `.env.development.local`. Produccion usa `.env.local` (proyecto
  `<project-ref-prod>`). No mezclar claves entre ambos archivos.
- No ejecutar nada de esta guia contra produccion. Toda llamada del conector debe llevar `project_id`
  `<project-ref-dev>`.
- Los proyectos pausados `qgdxsswyloneashtrgoy` y `sxkzfnwzpbhwtxywvmli` no se tocan.
- Los tests insertan en `auth.users` dentro de una transaccion con ROLLBACK; no dejan datos.

## Migraciones aplicadas (14, en orden)

| # | Archivo en `supabase/migrations/` | Nombre registrado en el proyecto |
|---|---|---|
| 1 | 20261126000100_extensions_and_utils | extensions_and_utils |
| 2 | 20261126000200_core_tables | core_tables |
| 3 | 20261126000300_rls_and_grants | rls_and_grants |
| 4 | 20261126000400_rpc_functions | rpc_functions |
| 5 | 20261126000500_views | views |
| 6 | 20261126000600_security_hardening | security_hardening |
| 7 | 20261126000700_zero_defaults_and_income_adjustments | zero_defaults_and_income_adjustments |
| 8 | 20261201000800_money_integrity | money_integrity |
| 9 | 20261201000900_realtime_and_member_profile | realtime_and_member_profile |
| 10 | 20261202001000_member_name_guard | member_name_guard |
| 11 | 20261202001100_leave_couple | leave_couple |
| 12 | 20261202001200_expense_payer_active | expense_payer_active |
| 13 | 20261202001300_finance_settings_and_shared_split | finance_settings_and_shared_split |
| 14 | 20261202001400_shared_split_audit | shared_split_audit |

Notas del proceso:

- `apply_migration` asigna su propia version (marca de tiempo del momento de aplicacion, `20261203044117` en
  adelante), distinta del prefijo del archivo. El orden es el mismo.
- Un primer intento de la 0400 fallo con `duplicate key value violates unique constraint "schema_migrations_pkey"`
  porque se lanzaron dos llamadas en paralelo y recibieron la misma version. No era un error del SQL; no
  quedo estado parcial y se reaplico sola. Aplicar siempre de una en una.
- Las migraciones 1000 y 1100 contienen caracteres Unicode invisibles en el literal `c_ws` y en la clase de
  ancho cero del guard `private.guard_member_profile()` (U+00A0, U+1680, U+2000-U+200A, U+2028, U+2029,
  U+202F, U+205F, U+3000 y U+200B-U+200D, U+2060, U+FEFF). Al pasarlas por el conector, los espacios
  especiales se degradaron a espacios ASCII. Se corrigio en la base reconstruyendo el literal con `chr()` a
  partir de los bytes del archivo y se comprobaron los puntos de codigo. La funcion resultante coincide con la
  de los archivos. Consecuencia: el texto registrado en el historial de migraciones de esta base para
  `member_name_guard` y `leave_couple` difiere en esos caracteres del archivo, aunque la funcion final es la correcta.
  Si se rehace desde cero, aplicar esas dos migraciones con una herramienta que conserve los bytes (CLI de
  Supabase o el SQL Editor pegando el archivo), o repetir la correccion con `chr()`.

## Resultado de verify.sql (resumen final, 48 chequeos)

Resultado: todos `true` salvo:

- Chequeo 18 `sin_default_privileges_para_clientes_en_public`: `false` (conocido; las default privileges que
  Supabase configura para `anon`/`authenticated` en proyectos nuevos persisten).
- Chequeo 20 `postgrest_no_expone_private`: `NULL` (conocido; revisar a mano en Dashboard > Settings > API >
  Exposed schemas que `private` no este expuesto).

Los chequeos 3, 27 y 34-48 (dependientes de las migraciones 0800 a 1400) dan `true`, igual que en produccion.

## Resultado de los 11 tests (`supabase/tests/`)

| Test | Resultado | Detalle |
|---|---|---|
| 01_template_totals | PASA | |
| 02_rls_isolation | PASA | |
| 03_security_hardening | PASA | |
| 04_income_adjustments | PASA | |
| 05_money_integrity | PASA | |
| 05b_realtime_and_profile | FALLA (entorno) | Secciones 0 a 4 pasan. Falla en la primera asercion de Realtime: `no hay mensajes: realtime.send no disponible o fallo` |
| 06_member_name_guard | PASA | |
| 07_leave_couple | FALLA (entorno) | Falla en su primera asercion de Realtime (0 mensajes en el topic). Reproducido con un fragmento equivalente, no con el archivo completo |
| 08_expense_payer_active | PASA | |
| 09_finance_settings | FALLA (entorno) | Secciones 0 a 10 pasan. Falla en la asercion de la seccion 11 (`settings_changed`): 0 mensajes. Se ejecuto el archivo hasta esa asercion, no el resto |
| 10_shared_split_audit | FALLA (entorno) | Secciones 0 a 2 pasan. Falla en la asercion de la seccion 3 (eventos `category_shared_changed`: esperaba 3, hay 0) |

### Causa de los 4 fallos: entorno, no bug del test ni de la migracion

`realtime.messages` es una tabla particionada por `inserted_at` y en este proyecto recien creado tiene 0
particiones. `realtime.send(...)` no escribe nada y no lanza error, por eso los triggers de Realtime (que
capturan fallos y solo emiten WARNING) no dejan mensajes y las aserciones que leen `realtime.messages` fallan.
El rol del conector no tiene permiso para crear particiones (`permission denied for schema realtime`); las crea
el servicio Realtime.

Las verificaciones estructurales de Realtime (verify.sql 30, 31, 32, 33, 40, 45 y 48: politica privada por pareja,
triggers, funciones SECURITY DEFINER, `realtime.send` disponible) dan `true`. Lo que no se pudo ejecutar son las
secciones de los tests que leen eventos reales (y todo lo que va despues de ellas en 05b, 07, 09 y 10).

Pendiente para cerrar la cobertura: volver a ejecutar 05b, 07, 09 y 10 cuando Realtime haya creado sus
particiones (suele ocurrir al conectarse el primer cliente Realtime al proyecto, por ejemplo al usar la app en
`next dev`), o ejecutarlos con la CLI de Supabase contra una base con Realtime activo.

## Avisos de seguridad (get_advisors, tipo security)

- INFO `rls_enabled_no_policy` en `private.invitation_attempts`: intencional. Solo las funciones SECURITY
  DEFINER escriben en ella; sin politicas, nadie mas accede.
- WARN `authenticated_security_definer_function_executable` (5): `accept_invitation`, `create_couple`,
  `create_invitation`, `leave_couple` y `set_finance_settings`. Intencional: son las RPC que usa la app. La
  identidad sale de `auth.uid()`, tienen `search_path` vacio y `anon` no tiene EXECUTE (verify.sql 10 y 11).

## Diferencias conocidas con produccion

- Chequeo 18 (false) y 20 (NULL): iguales a los de produccion segun lo esperado.
- Realtime sin particiones: ver arriba. Tras la primera actividad de Realtime deberia quedar igual que produccion.
- Version de Postgres 17.12 en dev; verificar la de produccion si importa.

## Migracion 1500 (moneda y zona horaria por pareja) en aduo-dev

- Aplicada con `apply_migration` (una llamada, nombre `currency_and_time_zone`, version `20261203050123`). El texto registrado es identico al archivo
  `migrations/20261203001500_currency_and_time_zone.sql` (md5 `b253a02a3ea1c90b0c0ff3a95124c5d9`, 13096 bytes, 100% ASCII).
- verify.sql: 52 chequeos; todos `true` salvo 18 (`false`) y 20 (`NULL`), conocidos.
- Tests ejecutados contra aduo-dev (transaccion + ROLLBACK): 11 (nuevo) PASA completo; 01, 03 PASAN completos; 09 PASA hasta la seccion 10 (la 11 depende
  de Realtime, ver arriba). Los demas (02, 04, 05, 05b, 06, 07, 08, 10) NO se reejecutaron tras la 1500 (solo se actualizaron las asercion de firma de 04, 05b y 07).

## Migración 1600 (catálogo de zonas horarias) en aduo-dev

- Aplicada con `apply_migration` (nombre `time_zone_catalog`, versión `20261203053859`). Crea `private.time_zone_names` (597 filas, RLS sin políticas, sin grants a clientes)
  y reemplaza `create_couple` (misma firma/DEFAULT/ACL) para validar la zona por PK. Detalle, tiempos y tests: `tests/RESULTADOS-EJECUCION.md`.
- Validación de zona inválida: de ~36 ms (en caliente; 270-450 ms medidos en la auditoría) a ~0,011 ms.
- Tras aplicarla: tests 11, 12, 01, 02 y 03 PASAN; verify.sql 52 chequeos, todos `true` salvo 18 y 20 (conocidos).
- Se corrigió en el archivo un comentario dentro de `create_couple` (mencionaba `pg_timezone_names` y rompía el assert del test 12). La función viva en dev ya tiene el
  texto corregido; el registro de migraciones de dev conserva el texto original (solo difiere ese comentario). En producción se aplicará el archivo corregido.
- La versión registrada por el conector (`20261203053859`) no coincide con el prefijo del archivo (`20261203001600`); igual que con las anteriores.
