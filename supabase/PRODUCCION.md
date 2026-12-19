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

---

## Migracion 1800 (v0.5.0) - registro de comercios (DGII) para sugerir categorias

- Archivo: `supabase/migrations/20261216001800_merchant_registry.sql` (md5 `eeaa167a9f63284e8cedafb6ea47036f`). Aditiva e idempotente:
  tabla PRIVADA `private.merchant_registry` (RLS sin politicas + REVOKE a clientes) y `public.merchant_lookup(p_rnc)`
  (SECURITY DEFINER, `search_path=''`, solo `authenticated` con pareja activa, formato validado, una fila por consulta).
- Prueba: `supabase/tests/13_merchant_registry.test.sql` (ejecutada y OK en `aduo-dev`).
- Estado: aplicada en `aduo-dev` con una muestra de 24 comercios. **No aplicada en produccion.** Orden en produccion:
  1) aplicar la 1800, 2) cargar el registro con `scripts/rnc/` (ver su README; la hace el dueno con su `DATABASE_URL`), 3) desplegar.
  Si se despliega antes de cargar, la app funciona igual (sin nombre de comercio ni pista) y la sugerencia por memoria sigue activa.
- Verificacion: tabla sin acceso para `authenticated`/`anon`; `merchant_lookup` devuelve 0 filas a quien no tiene pareja.

---

## Migracion 1900 (v0.6.0) - gastos recurrentes (fijos)

- Archivo: `supabase/migrations/20261217001900_recurring_expenses.sql` (md5 `4239023cb1f3b523683f8361e17a37d5`). Aditiva e idempotente:
  tablas `recurring_expenses` (plantilla) y `recurring_occurrences` (vencimiento resuelto, PK por fijo+mes), RLS por pareja, GRANT de
  columnas minimo (couple_id y start_month inmutables) y `confirm_recurring` / `skip_recurring` (SECURITY INVOKER: crean el gasto y
  el vencimiento en una sola transaccion; doble confirmacion = 23505 sin gasto duplicado).
- Prueba: `supabase/tests/14_recurring_expenses.test.sql` (ejecutada y OK en `aduo-dev`).
- Estado: aplicada en `aduo-dev`. **No aplicada en produccion.** Orden: 1) aplicar la 1900, 2) desplegar. Si el codigo sale antes que la
  migracion, el Inicio sigue funcionando (la tarjeta de fijos tolera el fallo) pero la pagina /gastos/fijos daria error.

---

## Migracion 2000 (v0.7.0) - metas de ahorro con aportes

- Archivo: `supabase/migrations/20261217002000_goals_contributions.sql` (md5 `19cefbd959f4876d562be3a612a45710`). Aditiva e idempotente:
  `goals.target_date` y `goals.is_paused`, `UNIQUE (couple_id, id)` en goals, tabla `goal_contributions` (RLS por pareja, FK compuestas
  por pareja, GRANT minimo: `goal_id`, `couple_id` y `contributed_by` inmutables) y se retira el UPDATE de `goals.accumulated`
  (el ahorro es la suma de los aportes; esa columna ya no se usa). No hay metas en produccion: sin backfill.
- Prueba: `supabase/tests/15_goals_contributions.test.sql` (ejecutada y OK en `aduo-dev`).
- Estado: aplicada en `aduo-dev`. **No aplicada en produccion.** Orden: 1) aplicar la 2000, 2) desplegar. Si el codigo sale antes, la
  pantalla de Metas daria error (consulta columnas/tabla nuevas).

---

## Migracion 2100 (v0.8.0) - avisos push a la pareja (Web Push)

- Archivo: `supabase/migrations/20261217002100_push_notifications.sql` (md5 `e0e2ca3a093ae95b6bbd3aae51db6b52`). Aditiva e idempotente:
  `push_subscriptions` (solo lectura/borrado propio; el alta es por RPC), `notification_prefs` y 3 RPC SECURITY DEFINER
  (`save_push_subscription`, `partner_push_targets`, `prune_push_subscription`) solo para `authenticated`.
- Prueba: `supabase/tests/16_push_notifications.test.sql` (ejecutada y OK en `aduo-dev`).
- Estado: aplicada en `aduo-dev`. **No aplicada en produccion.**
- Variables de Vercel (produccion): `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (publica, tipo plain) y `VAPID_PRIVATE_KEY` (SECRETA, tipo
  sensitive; la pega el dueno). Generar un par NUEVO para produccion: `npx web-push generate-vapid-keys`. `VAPID_SUBJECT` es opcional
  (si no es `https://` o `mailto:` se usa el sitio). Sin las dos claves la funcion queda apagada: Ajustes no muestra "Avisos" y nada se envia.
- Orden: 1) aplicar la 2100, 2) crear las variables, 3) desplegar (la clave publica se incrusta al construir: sin redespliegue no aplica).

---

## Migracion 2200 (v0.9.0) - Empezar de cero (`reset_my_space`)

- Archivo: `supabase/migrations/20261217002200_reset_my_space.sql` (md5 `5af829eff27b04fcf5a28ae084ef815f`). Solo agrega UNA funcion
  `public.reset_my_space()` (SECURITY DEFINER, `search_path=''`, solo `authenticated`). Sin cambios de tablas ni de politicas.
- Que hace: si quien llama es el UNICO miembro activo de su espacio (modo Personal, o su pareja ya salio), borra gastos, gastos fijos,
  metas y aportes, ajustes de ingreso, cierres mensuales, fondo comun, invitaciones, categorias y grupos (los recrea de la plantilla
  en cero), retira las filas de quienes salieron, pone el ingreso en 0 y el nombre del espacio en 'Mis finanzas'. Conserva cuenta,
  perfil, moneda y zona. Con otra persona activa lanza `not_alone` y NO borra nada.
- Prueba: `supabase/tests/17_reset_my_space.test.sql` (ejecutada y OK en `aduo-dev`).
- Estado: aplicada en `aduo-dev`. **No aplicada en produccion.** Orden: 1) aplicar la 2200, 2) desplegar (sin la funcion, el boton daria error).
- Operacion DESTRUCTIVA por diseno: la app exige confirmacion escrita ("REINICIAR") y el servidor valida "solo yo" ademas de la BD.

---

## Migracion 2300 (v0.10.0) - Comparador de precios (`price_*`)

- Archivo: `supabase/migrations/20261217002300_price_reference.sql` (md5 `316eaa6eb0c4691f486d3d30334445e3`). Crea 4 tablas de
  SOLO LECTURA (`price_stores`, `price_products`, `price_observations`, `price_averages`) y la funcion `public.price_search(text)`.
  No toca tablas ni politicas existentes. Nace vacia.
- Seguridad: RLS con una sola politica de lectura para `authenticated`; sin politicas ni permisos de escritura; `anon` no ve
  nada. La funcion es SECURITY INVOKER (respeta RLS), `search_path` vacio, sin EXECUTE para `anon`.
- Datos: SIDIP 3.0 (Pro Consumidor). Se cargan con `scripts/precios/` (ver su README): 13 supermercados, 127 productos,
  ~1,400 precios por supermercado y ~1,000 puntos de promedio. Carga idempotente.
- Prueba: `supabase/tests/18_price_reference.test.sql` (ejecutada y OK en `aduo-dev`).
- Estado: aplicada y con datos en `aduo-dev`. **No aplicada en produccion.** Orden: 1) migracion 2300, 2) cargar los datos
  (la pantalla muestra "sin resultados" mientras este vacia, no falla), 3) desplegar.
