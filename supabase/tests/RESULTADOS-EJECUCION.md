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
