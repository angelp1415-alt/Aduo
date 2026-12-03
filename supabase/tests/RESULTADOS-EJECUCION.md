# Resultados de ejecucion de las pruebas SQL (supabase/tests)

Proyecto Supabase `<project-ref>` ("Ahorros y Gastos"), conector MCP, solo `execute_sql`.
Cada archivo se ejecuta tal cual (un archivo por llamada, `begin; ... rollback;`, sin `commit`, usuarios de prueba con UUID propios
`00000000-0000-4000-8000-...` y emails `@example.test` creados dentro de la transaccion). No se modifico ninguna migracion ni se aplico nada persistente.

## Resumen final (segunda ejecucion, 2026-12-02)

| Resultado | Cantidad | Tests |
|---|---|---|
| Pasan completos (11 de 11) | 11 | 01, 02, 03, 04, 05, 05b, 06, 07, 08, 09, 10 |
| Fallan | 0 | - |
| Fallos por bug de la MIGRACION / esquema | 0 | - |

Los 5 fallos de la primera ejecucion (03, 05b, 07, 09, 10) eran defectos del TEST, no de las migraciones. Tras corregirlos pasan
completos, incluidas las secciones que antes quedaron sin verificar (05b secciones 1-8; 07 secciones 3-10; 09 fin de la 11 y la 12; 10 secciones 3-5,
incluidos `updated_by` y ON DELETE SET NULL). No se encontro ningun bug real de migracion.

## Segunda ejecucion: tabla por test

| # | Test | 1a ejecucion | 2a ejecucion | Cambio al test |
|---|---|---|---|---|
| 1 | 01_template_totals | PASA | no reejecutado (no usa jkeys ni se modifico) | - |
| 2 | 02_rls_isolation | PASA | no reejecutado | - |
| 3 | 03_security_hardening | FALLA | PASA | El conteo de la linea 30 (bajo `authenticated` = atacante) daba 0 por RLS. Ahora: bajo RLS el atacante ve 0 filas (aserto explicito: aislamiento), luego `reset role` y como duenio se comprueba que la pareja sigue con 1 miembro y que no existe fila del atacante; despues se vuelve a `authenticated` con el `sub` del atacante. Distingue "no ve" de "no entro". |
| 4 | 04_income_adjustments | PASA | no reejecutado | - |
| 5 | 05_money_integrity | PASA | no reejecutado | - |
| 6 | 05b_realtime_and_profile | FALLA | PASA (secciones 0-8 completas) | (a) `p` ambigua: `_bf.p` / `_bf.id` calificados. (b) `jkeys` ahora ignora `id`; se agrego `jkeys_all` (sin filtro) que se usa en `expense`, `expense DELETE` e `income_adjustment`, cuyo payload trae `id` propio (el de la fila; se conserva en las listas esperadas). (c) Hallazgo nuevo al llegar a la seccion 2: el aserto `X no entro a P2` tenia el mismo defecto de RLS que el 03 (contaba como `authenticated`/X, da 0); corregido igual (0 bajo RLS + 1 como duenio + no existe fila de X). |
| 7 | 06_member_name_guard | PASA | no reejecutado | - |
| 8 | 07_leave_couple | FALLA | PASA (secciones 0-10 completas: vistas, salida retroactiva, reingreso, pareja huerfana, indice parcial) | `jkeys` ignora `id` (member_left / member_joined). |
| 9 | 08_expense_payer_active | PASA | no reejecutado | - |
| 10 | 09_finance_settings | FALLA | PASA (secciones 0-12 completas, incl. valores del evento, evento de B, P2 y ex-miembro) | `jkeys` ignora `id` (settings_changed). |
| 11 | 10_shared_split_audit | FALLA | PASA (secciones 0-5 completas, incl. `updated_by` y ON DELETE SET NULL) | `jkeys` ignora `id`; el regex de datos extra aplica `(m.payload - 'id')::text` antes de buscar `"id"`. |

Los tests 01, 02, 04, 05, 06 y 08 no usan `pg_temp.jkeys` ni se tocaron, por eso no se reejecutaron (los cambios no les afectan).

Causa comun de los fallos de la 1a ejecucion: `realtime.send` de esta plataforma agrega `id` (uuid) a los payloads objeto que no lo traen
(`pg_get_functiondef('realtime.send(jsonb,text,text,boolean)')`: "Add the generated UUID as 'id' to object payloads that don't have one").
Sin impacto de seguridad. Anotado en `supabase/README.md` (seccion de tiempo real), junto con el estado real de las migraciones 1100-1400 (aplicadas).

## Primera ejecucion (resumen historico)

Pasaron 01, 02, 04, 05, 06 y 08. Fallaron, todos por defecto del test: 03 (`P0004: el atacante no entro`, linea 30, conteo bajo RLS),
05b (`42702: column reference "p" is ambiguous`, linea 52), 07 (`P0004: claves exactas de member_left`, linea 214, clave `id` inyectada),
09 (`P0004: claves exactas del payload`, linea 478, `id` inyectado) y 10 (`P0004: claves exactas`, linea 145, `id` inyectado).

## Linea base antes / despues (solo lectura)

Tomada antes de la 2a ejecucion y despues de CADA test (03, 05b fallido, 05b, 07, 09, 10). Identica en todas las comparaciones.

| Metrica | Antes | Despues (cada test) |
|---|---|---|
| public.couples | 1 | 1 |
| public.couple_members | 2 | 2 |
| public.budget_groups | 3 | 3 |
| public.categories | 14 | 14 |
| public.expenses | 2 | 2 |
| public.goals | 0 | 0 |
| public.monthly_snapshots | 0 | 0 |
| public.invitations | 1 | 1 |
| public.income_adjustments | 0 | 0 |
| public.couple_finance_settings | 0 | 0 |
| auth.users | 2 | 2 (0 usuarios `@example.test` al final) |
| private.invitation_attempts | 0 | 0 |
| suma de expenses.amount | (omitido) | (omitido) |
| couple_members (user_id / left_at / profile_completed) | 24d89cd9-3728-4519-9d56-0913613a022f / null / true; 84698359-79bf-4924-b984-4b8ca684e1c2 / null / true | identico |
| realtime.messages topic `couple:%` | 5 | 5 |
| transaccion abierta (`txid_current_if_assigned()`) | NULL | NULL |

El intento fallido de 05b (aserto en la seccion 2) aborto su transaccion y la linea base se verifico intacta inmediatamente despues.
Un fallo transitorio del conector ("server isn't responding") ocurrio en una consulta de linea base de solo lectura; se repitio y dio el mismo resultado.

---

## Regresión tras 1500 (aduo-dev)

Proyecto de DESARROLLO `aduo-dev` (`<project-ref-dev>`), conector MCP, solo `execute_sql`. Producción y proyectos pausados no se tocaron.
Migración 1500 ya aplicada por dba (y tests 01, 03, 09 hasta la sección 10, y 11 ejecutados por dba). Aquí: 02, 04, 05, 06, 08 completos y 05b, 07, 09 (desde sección 11), 10.
Cada archivo se ejecutó TAL CUAL en UNA llamada (`begin; ... rollback;`, sin `commit`, sin abreviar ni quitar comentarios). Ningún archivo ni migración fue editado.

Entorno: en dev `realtime.messages` no tiene particiones y `realtime.send` no escribe, por lo que todo assert que lee eventos falla por ENTORNO
("no hay mensajes" / "claves exactas" / "= N eventos"), no por la 1500.

### Tabla por test (ejecución literal del archivo)

| Test | Resultado | Error exacto (SQLSTATE, línea del archivo) | Causa |
|---|---|---|---|
| 02_rls_isolation | PASA completo | - | - |
| 04_income_adjustments | PASA completo | - | - |
| 05_money_integrity | PASA completo | - | - |
| 06_member_name_guard | PASA completo | - | - |
| 08_expense_payer_active | PASA completo | - | - |
| 05b_realtime_and_profile | FALLA en sección 5 | P0004 `no hay mensajes: realtime.send no disponible o fallo (ver WARNING rt_*_changed)`, línea 227 (assert `n >= 1`) | ENTORNO (conocido). Secciones 0-4 pasan, incluida la firma de `create_couple` 1500 (5 parámetros, 5 DEFAULT) y el límite de intentos |
| 07_leave_couple | FALLA en sección 2 | P0004 `hay mensajes en el topic de P1 (realtime.send disponible)`, línea 200 | ENTORNO (conocido). Sección 0 (catálogo, incl. firma `create_couple` 1500) y 1 pasan; sección 2 pasa hasta el bloque de tiempo real |
| 09_finance_settings (completo) | FALLA en sección 11 | P0004 `no hay mensajes: realtime.send no disponible o fallo (ver WARNING rt_finance_settings_changed)`, línea 449 | ENTORNO (conocido). Secciones 0-10 pasan (incl. `set_finance_settings` con zona horaria de la pareja, requisito 1500) |
| 10_shared_split_audit | FALLA en sección 3 | P0004 `seccion 2: A marca, B desmarca, B marca = 3 eventos ...`, línea 124 (`n0 = 3`, obtiene 0) | ENTORNO (conocido, tipo "= N eventos"). Secciones 0, 1 y 2 pasan; el assert de la línea 73 (`n0 = 0`) pasa trivialmente |

Resumen de la ejecución literal: pasan 5 (02, 04, 05, 06, 08); fallan 4 (05b, 07, 09, 10), los 4 por el fallo conocido de Realtime sin particiones. Fallos NO atribuibles a Realtime: 0.

### Cobertura de las secciones posteriores al corte (variantes ad hoc, archivos NO editados)

Como cada archivo con Realtime aborta en su primer assert de eventos, las secciones siguientes no se ejecutan. Para no dejarlas sin verificar se corrieron copias
ad hoc en una llamada propia (`begin; ... rollback;`), idénticas al archivo salvo que se OMITEN únicamente los asserts que leen `realtime.messages`:

| Variante | Qué se omitió | Resultado |
|---|---|---|
| 07 sin asserts de realtime | líneas 199-222, 306-310, 364 y 464 del original | PASA: secciones 0-10 completas (vistas, salida retroactiva, reingreso, huérfana, índice parcial, RLS) |
| 09 sin sección 11 | sección 11 completa | PASA: secciones 0-10 y 12 (ex-miembro) |
| 10 sin sección 3 (y sin los 2 asserts de eventos previos de la 1) | sección 3 | PASA: secciones 0, 1, 2, 4 (`updated_by`) y 5 (ON DELETE SET NULL) |
| 05b parcial (sección 5 de actividad + catálogo/funciones de 7 y 8) | todos los asserts de lectura de mensajes (secciones 5 conteos, 6, y lecturas de 7) | PASA: actividad, catálogo de política `rt_couple_broadcast_select`, `couple_topic_id`, anon sin lectura, funciones sin EXECUTE, 4 triggers activos |

Nota 05b: el bloque "authenticated no debe poder insertar en realtime.messages" (líneas 330-338) da en dev `23514 no partition of relation "messages" found for row`
en lugar de `42501`, porque sin particiones el enrutado de la fila falla antes de la comprobación de privilegios. También es ENTORNO; ese assert queda sin verificar en dev
y debe confirmarse en un entorno con particiones (o en el ambiente donde Realtime esté completo). No cubierto en dev: todos los asserts que leen `realtime.messages`
(conteos, claves exactas, valores de eventos, topics visibles por miembro/no miembro).

### Hallazgos

- Regresión real de la 1500: NINGUNA. No hay fallos que no sean el conocido de Realtime sin particiones.
- Un error de proceso propio: en la primera ejecución del 10 se omitió por error el `rollback;` final al transcribir el archivo. La transacción abortó por el error del assert
  (y el servidor la revirtió); se verificó de inmediato `txid_current_if_assigned() = NULL` y línea base idéntica. El resultado del test (fallo en línea 124) no cambia.

### Línea base antes / después (solo lectura)

Tomada antes de la primera ejecución y verificada tras el 10, tras las variantes y al final. Idéntica en todas las comparaciones.

| Métrica | Antes | Después |
|---|---|---|
| public.couples | 0 | 0 |
| public.couple_members | 0 | 0 |
| public.categories | 0 | 0 |
| public.expenses | 0 | 0 |
| auth.users | 0 | 0 (0 usuarios `@example.test`) |
| budget_groups / goals / invitations / income_adjustments / couple_finance_settings | (no medidos antes) | 0 / 0 / 0 / 0 / 0 |
| private.invitation_attempts / realtime.messages | (no medidos antes) | 0 / 0 |
| transacción abierta (`txid_current_if_assigned()`) | NULL | NULL |

## Migración 1600 en aduo-dev (catálogo de zonas horarias; auditoría-07 M-1 / L-1)

Proyecto aduo-dev (`<project-ref-dev>`), 2026-12-03. Producción y proyectos pausados NO se tocaron.

- Aplicada con `apply_migration` (una llamada, nombre `time_zone_catalog`, versión registrada `20261203053859`). El texto registrado coincidió byte a byte con el
  archivo en ese momento (md5 `aefe3fdca891544f313fcd30aa693627`, 5753 bytes, ASCII). Después se corrigió UN comentario (ver "Bug encontrado"): el archivo actual
  pesa 5767 bytes (md5 `ddfb2b0c11e79ac9ab4755c77f80f841`) y la función viva en dev se reemplazó con el bloque 4 corregido (`create or replace`, vía `execute_sql`,
  mismo ACL). El registro de migraciones de dev conserva el texto original (solo difiere ese comentario).
- Catálogo `private.time_zone_names`: 597 filas (pg_timezone_names tiene 1196; se excluyen 598 posix/right + Factory/posixrules/localtime); 0 filas posix/right/Factory.
  Una sola sobrecarga de `create_couple`.
- Rendimiento de la validación de zona INVÁLIDA ('Mars/Phobos'), medido con `clock_timestamp()` en un bucle: antes (pg_timezone_names) 35,7 ms por llamada en
  caliente (5 iteraciones; la auditoría midió 270-450 ms con EXPLAIN ANALYZE en frío); después (catálogo por PK) 0,011 ms por llamada (1000 iteraciones). Mejora ~3300x en caliente.
- Bug encontrado y corregido: el comentario dentro del cuerpo de `create_couple` mencionaba `pg_catalog.pg_timezone_names`; como `prosrc` incluye comentarios, el assert
  "create_couple usa el catalogo" del test 12 (`prosrc not like '%pg_timezone_names%'`) fallaba. Se reescribió el comentario sin ese nombre. Sin cambio de lógica.

| Test | Resultado |
|---|---|
| 12_time_zone_catalog | primera ejecución FALLA en 'create_couple usa el catalogo' (causa: el comentario, ver arriba); tras el fix PASA completo |
| 11_currency_time_zone | PASA completo (ejecutado sin las líneas de comentario del archivo; lógica idéntica) |
| 01_template_totals | PASA |
| 02_rls_isolation | PASA |
| 03_security_hardening | PASA |

- verify.sql: 52 chequeos; todos `true` salvo 18 (`false`) y 20 (`NULL`), conocidos (se ejecutó la consulta de resumen sin la columna `detalle`, filtrada a ok distinto de true).
- Línea base antes y después (couples, couple_members, categories, expenses, auth.users): 0/0/0/0/0 en ambos momentos; idéntica.
