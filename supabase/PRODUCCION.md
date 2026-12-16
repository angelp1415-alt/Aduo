# Registro de migraciones aplicadas en PRODUCCION

Proyecto Supabase `<project-ref>` (produccion). Aplicado con el conector MCP (`apply_migration`, una llamada por migracion).
Fecha: 2026-12-03. Ambas migraciones ya estaban probadas en el proyecto de desarrollo; no se toco ningun otro proyecto.

## Migraciones aplicadas

| Orden | Archivo | Nombre registrado | Version registrada | Bytes | md5 (archivo = texto registrado) |
|---|---|---|---|---|---|
| 1 | `20261203001500_currency_and_time_zone.sql` | `currency_and_time_zone` | `20261203055052` | 13096 | `b253a02a3ea1c90b0c0ff3a95124c5d9` |
| 2 | `20261203001600_time_zone_catalog.sql` | `time_zone_catalog` | `20261203055116` | 5767 | `ddfb2b0c11e79ac9ab4755c77f80f841` |

El md5 del texto guardado en `supabase_migrations.schema_migrations` (statements) se comparo con el del archivo local: identico en las dos.
`apply_migration` asigna la version con la hora de aplicacion (UTC), por eso no coincide con el prefijo del nombre de archivo.

## Nota sobre el historial de migraciones

Antes de esta operacion produccion NO tenia el esquema `supabase_migrations` (el esquema se habia aplicado por el SQL Editor con los
`apply-*.sql`). `apply_migration` lo creo y ahora contiene SOLO estas dos filas (1500 y 1600). Las migraciones 0100..1400 estan
aplicadas pero no figuran en el historial; no hay que reaplicarlas. Si en el futuro se usa `supabase db push`/`migration list`,
habra que reconciliar el historial (`supabase migration repair`).

## Verificacion posterior

- `create_couple`: una sola sobrecarga, `(p_name, p_display_name, p_monthly_income, p_currency, p_time_zone)`, 5 DEFAULT
  (la app vieja que llama con 3 argumentos nombrados sigue funcionando). `set_finance_settings(numeric, text)` conserva firma.
- Todas las parejas existentes: moneda DOP y zona America/Santo_Domingo.
- `private.time_zone_names`: 597 filas, 0 filas posix/right/Factory/posixrules/localtime; RLS activo sin politicas (intencional).
- `verify.sql` (resumen, 52 chequeos): todos true salvo 18 (false, conocido: default privileges) y 20 (NULL, revisar a mano en el Dashboard).
- Pruebas SQL (`begin; ... rollback;`, sin commit) ejecutadas en produccion: 01, 02, 03, 05b, 07, 09, 10, 11, 12: todas pasan.
  Omitidas (ya pasaron en dev tras la 1500, no dependen de Realtime ni de la 1500): 04, 05, 06, 08.
- Datos de negocio: conteos de todas las tablas y huellas md5 (gastos, parejas sin la columna nueva, miembros) identicos antes y despues
  de cada migracion y de cada prueba. `realtime.messages` sin cambios (11 filas antes y despues).
- Avisos de seguridad: los conocidos (5 funciones SECURITY DEFINER ejecutables por authenticated, INFO de `private.invitation_attempts`,
  proteccion de contrasenas filtradas desactivada) mas un INFO nuevo e intencional sobre `private.time_zone_names` (RLS sin politicas).

## Reversion

Los DOWN estan comentados al final de cada archivo. Solo son validos si todas las parejas siguen en DOP; no ejecutar sin revisar datos.

---

## Migracion 1700 (v0.4.0) - gastos desde el QR de una factura DGII

- Archivo: `supabase/migrations/20261216001700_invoice_scan.sql` (md5 `f32b02ad53dbde2d6a47268c87ba0880`). Solo ADITIVA e idempotente:
  `expenses.merchant_rnc`, `expenses.invoice_ncf` (ambas NULL o ambas validas), indice unico parcial `uq_expenses_invoice`
  por pareja e indice `idx_expenses_merchant`. Sin backfill, sin cambios de RLS ni de GRANT de UPDATE (columnas inmutables).
- Estado: aplicada y verificada en `aduo-dev`. **No aplicada en produccion** (hacerlo solo con autorizacion y ANTES de desplegar la
  version que la usa: con `NEXT_PUBLIC_*` sin cambios, el codigo nuevo inserta `merchant_rnc`/`invoice_ncf` solo al escanear).
- Verificacion tras aplicar: 2 columnas, 2 indices, 1 constraint `ck_expenses_invoice_ref`, `has_column_privilege('authenticated',
  'public.expenses','merchant_rnc','UPDATE') = false`.
- Cambio de cabecera: `Permissions-Policy: camera=(self)` (antes `camera=()`) para poder usar la camara en el escaner.
