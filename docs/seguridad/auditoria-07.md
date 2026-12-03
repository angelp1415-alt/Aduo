# Auditoria de seguridad 07 - Moneda y zona horaria por pareja (migracion 1500)

Fecha: 2026-12-03. Alcance acotado: `supabase/migrations/20261203001500_currency_and_time_zone.sql` (identica byte a byte a
`supabase/apply-1500.sql`), `tests/11_currency_time_zone.test.sql`, `verify.sql` (49-52); en la app `lib/currency.ts`, `lib/money.ts`,
`lib/money-server.ts`, `components/money/MoneyProvider.tsx`, `lib/session.ts`, `lib/validation.ts` (`createCoupleSchema` y esquemas de
montos), onboarding (`page.tsx`, `OnboardingForms.tsx`, `actions.ts`, `perfil/*`), Ajustes (seccion de solo lectura), realtime
(`events.ts`, `RealtimeProvider`), `lib/dates.ts`, `lib/budget.ts`, `lib/errors.ts`, `InviteCode.tsx`, `NewExpenseForm.tsx`, `Select.tsx`.
Mas orden de despliegue frente a la app vieja (`HEAD`), `npm audit`, `.env*` y secretos en arbol e historial.

Metodo: lectura + `lint`/`tsc`/`vitest` reales + sonda con vitest (en el scratchpad, borrada) sobre `resolveLocale`/`makeMoneyFormat`/
`parseAmount` con entradas hostiles + SQL de SOLO LECTURA en **aduo-dev** (`<project-ref-dev>`, PostgreSQL 17.12): catalogo de
`pg_timezone_names` y `EXPLAIN ANALYZE` de la validacion de zona. Produccion NO se toco. No se compilo (`next build`) ni se probo la UI:
no hay sesion real. No se repiten hallazgos de auditoria-01..06.

## Resumen

Sin hallazgos **criticos ni altos**. El esquema de la 1500 es correcto en lo esencial: CHECK de forma con longitud acotada, trigger
de inmutabilidad para todos los roles, `create_couple` SECURITY DEFINER con `search_path = ''`, una sola sobrecarga, ACL
`authenticated` (sin `anon`/`PUBLIC`), columnas nuevas legibles solo por miembros activos (RLS `couples_select` + grant de tabla) y
sin UPDATE/INSERT para clientes. La app vieja sigue funcionando tras aplicarla. Lo relevante es un **coste de CPU** en la validacion
de zona (DoS barato) y dos problemas de **robustez/integridad** en la app.

| # | Sev. | Hallazgo | Estado |
|---|---|---|---|
| M-1 | Media | `create_couple` valida la zona con `pg_timezone_names`: 270-450 ms de BD por llamada, repetible sin limite por cualquier usuario sin pareja | Migracion **1600 NUEVA, sin aplicar** + test 12 |
| M-2 | Media | `parseAmount`: separador de miles mal ubicado se aceptaba en silencio: "10.50" en es-ES/es-CO/es-AR = 1050 (100x); "10,50" en es-DO = 1050 | CORREGIDO (app) + tests |
| M-3 | Media | Zona validada con el ICU del servidor; un navegador con ICU mas viejo lanza `RangeError` en `Intl.DateTimeFormat` (Invitar tras generar codigo, guardar gasto "Hoy/Ayer") | CORREGIDO (app) |
| L-1 | Baja | La BD acepta 598 zonas `posix/*` y `right/*` y `Factory` que la app (Intl) rechaza: por PostgREST se guarda una zona que la app muestra como Santo Domingo mientras la BD calcula el mes con la real | Migracion **1600** (mismo cambio) |
| L-2 | Baja | Ventana de cache de esquema de PostgREST tras DROP/CREATE de `create_couple` (PGRST202 unos segundos en la app vieja) | Procedimiento (recargar esquema) |
| L-3 | Baja | Valores validos pero absurdos por PostgREST directo (`ZZZ`, `XAU`, `XTS`, `Etc/GMT+12`): la BD los acepta; la app los muestra sin fallar | Decision (impacto solo en la propia pareja) |
| I-1 | Info | Trigger, grants, NULL, normalizacion, errores, compatibilidad: sin hallazgos | - |
| I-2 | Info | `Accept-Language` / locales raros: nunca tumban la pagina; caen a `es-DO` | - |
| I-3 | Info | Hidratacion: diferencias de ICU servidor/cliente solo pueden dar avisos de texto (sin fuga de datos) | - |
| I-4 | Info | IDOR, mass assignment, XSS en nombres de moneda/zona | Sin hallazgos |
| I-5 | Info | Secretos y dependencias | OK (cross-spawn = auditoria-02 L-2, ya conocido) |

---

## Medio

### M-1 Validacion de zona con `pg_timezone_names`: DoS barato - MIGRACION 1600 (sin aplicar)

- Archivo: `supabase/migrations/20261203001500_currency_and_time_zone.sql:113-117`
  (`not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_time_zone)`).
- Evidencia (aduo-dev, solo lectura): `pg_timezone_names` es una funcion que **recorre y parsea todo tzdata en cada llamada**
  (1196 nombres). `EXPLAIN ANALYZE` del mismo `exists`: **268 ms** con zona inexistente y **447 ms** con una valida (Function Scan,
  sin indice posible).
- Impacto: cualquier `authenticated` **sin pareja activa** (cuenta nueva o tras salir) puede llamar `rpc('create_couple', {..., p_currency:
  'USD', p_time_zone: 'x'})` en bucle: cada llamada falla con `invalid_time_zone`, no deja estado, no esta limitada, y cuesta ~0.3-0.5 s
  de CPU/IO de la BD. Con unas decenas de peticiones concurrentes se degrada la instancia para todas las parejas. El vector existe
  desde que la 1500 este en produccion, independientemente de la app.
- Fix (`supabase/migrations/20261203001600_time_zone_catalog.sql`, NUEVA, sin aplicar):
  - `private.time_zone_names (name text primary key)` con RLS activo, sin politicas y `revoke all` a `public/anon/authenticated`.
  - Snapshot de `pg_timezone_names` **sin** `posix/*`, `right/*`, `Factory`, `posixrules`, `localtime` (cubre L-1), mas toda zona ya
    guardada en `couples` (ninguna pareja queda invalida). Reejecutable (`on conflict do nothing`) si se actualiza tzdata.
  - `create_couple` con `CREATE OR REPLACE` y la MISMA firma, DEFAULT, orden de errores y logica; solo cambia la fuente:
    ```sql
    -- antes (1500)
    or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = p_time_zone)
    -- despues (1600): busqueda por PK
    or not exists (select 1 from private.time_zone_names z where z.name = p_time_zone)
    ```
  - Se reafirman `revoke ... from public, anon` + `grant ... to authenticated`.
- Pruebas: `supabase/tests/12_time_zone_catalog.test.sql` (NUEVO, no ejecutado). `tests/11` (linea 97-98) y `verify.sql` 52 aceptan
  ahora cualquiera de las dos fuentes, para que sigan pasando antes y despues de la 1600.
- Complemento recomendado (no aplicado, fuera de la BD): limite de peticiones por usuario a `/rest/v1/rpc/create_couple` si se
  pone un proxy/WAF delante de PostgREST.

### M-2 Separador de miles mal ubicado multiplicaba el monto por 100 - CORREGIDO

- Archivo: `src/lib/money.ts` (`parseAmount`, antes lineas 89-94: se borraban TODOS los separadores de miles sin mirar posicion).
- Impacto: con la 1500 hay locales de coma decimal (es-ES, es-CO, es-AR, es-UY, de, fr, pt-BR). Quien escribe "10.50" por costumbre
  guardaba **1050** (ingreso, plan de categoria, ajuste de ingreso). En es-DO "10,50" ya daba 1050 antes (heredado), pero ahora el
  ingreso/gasto alimenta el reparto proporcional y el balance entre los dos (auditoria-06): un monto 100x altera lo que uno le debe al
  otro. Ademas el locale del POST (Accept-Language de la Server Action) puede no coincidir con el del render; con grupos validados ese
  desfase falla en vez de reinterpretar en silencio. Sonda: `makeMoneyFormat('EUR','es-ES').parse('10.50')` => `105000` centavos.
- Fix: los separadores de miles solo se aceptan en la parte entera y en posiciones validas (primer grupo 1-3 cifras, intermedios 2-3
  para la agrupacion india, ultimo exactamente 3); si no, error "Revisa los separadores: usa «,» para los decimales". Los formatos
  correctos ("1.250,50 €", "$ 1.500.000", "12,34,567.89", `format()`/`input()` de cualquier locale) siguen funcionando.
  ```ts
  // antes
  for (const g of groups) text = text.split(g).join('');
  // despues (resumen): solo en la parte entera y con grupos bien formados
  const chunks = intText.split(/<separadores de miles>/);
  if (chunks.length > 1 && !(/^\d{1,3}$/ primero && /^\d{2,3}$/ intermedios && /^\d{3}$/ ultimo)) return error;
  ```
- Tests: `src/lib/money.test.ts` ("auditoria-07 M-2" y "entradas hostiles"). ReDoS: no hay (regex lineales); 200 000 caracteres se
  rechazan en ~2 ms; el limite de 10 cifras enteras y `MAX_CENTS` siguen vigentes.

### M-3 Zona desconocida para el navegador rompia componentes cliente - CORREGIDO

- Archivos: `src/components/money/MoneyProvider.tsx:32-38` (fix); usos en `src/app/(app)/pareja/invitar/InviteCode.tsx:18-21,78`
  (render) y `src/app/(app)/gastos/nuevo/NewExpenseForm.tsx:135-136` (al guardar).
- Impacto: el servidor normaliza la zona con el ICU de Node (`normalizeCoupleSettings`), pero el cliente la usa tal cual en
  `Intl.DateTimeFormat({ timeZone })`. Un navegador con ICU mas viejo que no conozca una zona reciente o renombrada
  (`America/Ciudad_Juarez`, `Europe/Kyiv`, que Node y la BD si aceptan) lanza `RangeError`: la pantalla de Invitar cae al error boundary
  tras generar el codigo y "Guardar gasto" con Hoy/Ayer lanza en el manejador (el gasto no se guarda). Disponibilidad, no confidencialidad.
- Fix: `MoneyProvider` revalida con `isValidTimeZone` (motor del navegador) y, si no la conoce, usa `America/Santo_Domingo` en el
  cliente (el servidor sigue validando la fecha del gasto con la zona real: no se aceptan fechas futuras).
  ```tsx
  // antes
  () => ({ money: makeMoneyFormat(currency, locale), currency, locale, timeZone })
  // despues
  const safeTimeZone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  return { money: makeMoneyFormat(currency, locale), currency, locale, timeZone: safeTimeZone };
  ```

## Bajo

### L-1 Zonas que la BD acepta y la app no - MIGRACION 1600

- `pg_timezone_names` en aduo-dev: 1196 nombres, de ellos **598 `posix/*` o `right/*`**, mas `Factory`. `isValidTimeZone` (Intl) los
  rechaza (sonda). Por PostgREST directo (`create_couple` con `p_time_zone: 'right/America/New_York'`) la pareja queda con una zona que
  la app muestra y usa como `America/Santo_Domingo` (fallback de `normalizeCoupleSettings`), mientras `set_finance_settings` calcula el
  mes con la real (`right/*` ademas desplaza ~27 s por segundos intercalares). Solo afecta a la propia pareja; sin fallo de pagina.
- Fix: el catalogo de la 1600 excluye esos nombres. Sin cambios de app.

### L-2 Cache de esquema de PostgREST durante la aplicacion de la 1500

- La 1500 hace `DROP FUNCTION create_couple(text,text,numeric)` + `CREATE` de la de 5 parametros. Hasta que PostgREST recarga su cache
  (Supabase lo hace solo con el event trigger de DDL, normalmente en segundos) una llamada puede dar `PGRST202`/`PGRST203`; en la app
  vieja, "Crear pareja" mostraria el error generico en esa ventana. Sin impacto de seguridad.
- Recomendacion: aplicar en horario de poco uso y ejecutar `notify pgrst, 'reload schema';` al terminar.

### L-3 Valores validos pero absurdos por llamada directa - DECISION

- La BD acepta cualquier `^[A-Z]{3}$` fuera de la lista de 0/3 decimales: `ZZZ`, `XAU` (oro), `XTS`, `XXX`; y cualquier zona del catalogo
  (`Etc/GMT+12`, `Pacific/Kiritimati`). La app solo ofrece las 139 de Intl (sin `ZZZ/XAU/XTS/XXX`), pero eso es UX: un cliente puede
  llamar a PostgREST.
- Impacto real (evaluado): solo sobre la PROPIA pareja, que la elige al crearla; quien se une la ve en Ajustes. La app no falla (sonda:
  `makeMoneyFormat('ZZZ', ...)` => "ZZZ 1,234,567.89"; `normalizeCoupleSettings` conserva el codigo). Una zona extrema amplia la franja
  de desfase vista/RPC ya documentada en `REVISION.md` I6 (hasta 12-14 h en vez de 4 h); no permite tocar otra pareja (la RPC no recibe
  `couple_id`, la zona sale de la membresia activa del `auth.uid()`).
- Opcion si se quiere cerrar: allowlist de monedas en la BD (tabla `private.currency_codes` como el catalogo de zonas). No aplicado.

## Informativo

### I-1 Esquema 1500: sin hallazgos

- CHECK de moneda `^[A-Z]{3}$` sobre `char(3)` y CHECK de zona (1-64, `[A-Za-z0-9_+/-]`): sin inyeccion posible (la zona nunca se
  concatena en SQL: `at time zone v_tz` es un parametro; `'UTC; drop table x'` se rechaza en test 11). Todos los nombres de
  `pg_timezone_names` cumplen la forma (test 11).
- Trigger `BEFORE UPDATE OF currency, time_zone`: INVOKER, `search_path = ''`, sin EXECUTE para clientes; se dispara tambien en
  `INSERT ... ON CONFLICT DO UPDATE SET currency`. El otro trigger BEFORE UPDATE de `couples` (`updated_at`, 0200) no toca esas columnas:
  el orden alfabetico no importa. Bypass solo para duenio/superusuario (`DISABLE TRIGGER`, `session_replication_role`): aceptable.
- `create_couple`: DEFINER, `search_path = ''`, objetos calificados, `auth.uid()` como identidad (sin parametros de usuario/pareja),
  NULL explicito => error, `upper(btrim())` en moneda, zona exacta (case-sensitive: guarda la forma canonica). Errores con codigo fijo y
  `hint` generico: no filtran datos (el orden `already_in_couple` primero solo revela el estado del propio llamante).
- DROP de la sobrecarga vieja: su ACL se pierde, pero la nueva hace `revoke from public, anon` + `grant to authenticated`; queda una sola
  sobrecarga (sin ambiguedad). Ninguna otra funcion/vista depende de la firma de 3 argumentos (grep de migraciones).
- `set_finance_settings`: la zona sale de `couples` de la membresia activa (no del cliente), inmutable, aplicada tras el `FOR UPDATE`.
  Mismo orden de bloqueos que 1300/1100.
- Columnas nuevas: SELECT heredado de `grant select on couples to authenticated` + politica `couples_select` (miembros); `anon` sin
  privilegios; UPDATE de clientes solo `name` (0300). No se reabre ningun hallazgo previo (auditoria-01..06).

### I-2 Accept-Language y locales

- `resolveLocale` (`lib/currency.ts:188-207`): corta a 512 caracteres y 20 entradas, `Intl.getCanonicalLocales` y `supportedLocalesOf`
  en `try/catch`. Sonda con `x-foo`, `i-klingon`, `*`, 5000 caracteres, `q=abc`, `es-u-nu-xxxxxxx`, `ar`, `fa`, `th-u-nu-thai`, `und`,
  `root`: ninguna lanza; `makeMoneyFormat` fuerza digitos latinos (`numberingSystem: 'latn'`) y cae a `es-DO`/`DOP` ante valores malformados.
- La cabecera solo se lee (`money-server.ts:24`); no se refleja en cabeceras de respuesta (sin inyeccion de cabeceras). El locale viaja
  al cliente como prop serializada (escapada por React).
- Menor (sin impacto): `parse(format(x))` falla en locales RTL (`ar`, `fa`) por las marcas bidi de Intl; la app nunca reenvia `format()`
  a `parse` (usa `input()`, que si roundtripea). Falla cerrada.

### I-3 Hidratacion

- El servidor calcula `{currency, locale, timeZone}` y el cliente los recibe: no depende del idioma del navegador. Si el ICU del
  navegador formatea distinto (simbolo, espacios) o no soporta el locale, React registra un aviso de hidratacion y re-renderiza en el
  cliente; no hay error visible ni fuga de datos (son los mismos datos del usuario). DOP/es-DO usa el formato manual historico (estable).
  Las listas del onboarding se calculan en el servidor (correcto).

### I-4 App: IDOR, mass assignment, XSS

- `createCoupleAction`: zod en servidor (`isSupportedCurrency`, `isValidTimeZone`), solo se envian los 5 parametros conocidos; identidad
  por sesion (la RPC no recibe usuario ni pareja). Moneda/zona de la sesion en todas las demas acciones (`requireMembership`), nunca del
  formulario. Nombres de moneda/zona salen de `Intl` y se pintan como texto (React, Tom Select con renderizado escapado por defecto,
  SweetAlert2 con `text`). El valor reflejado `state.values.timeZone` solo vuelve al mismo usuario y se pinta escapado.
- Ajustes: seccion de solo lectura, sin accion de cambio. `errors.ts` mapea `invalid_currency`, `invalid_time_zone`, `currency_immutable`.

### I-5 Secretos y dependencias

- `.env.local` y `.env.development.local` ignorados (`.gitignore:18 .env*.local`); versionado solo `.env.example`. Ambas claves son
  `sb_publishable_` (clasificadas sin imprimir valores). Arbol: 0 secretos (solo menciones de texto en auditorias previas). Historial
  (`git log --all -p`): 11 coincidencias, todas texto de documentacion de auditorias; ningun valor.
- `npm audit`: 1 critica, `cross-spawn` 7.0.6 via `eslint` (dev, transitiva) = auditoria-02 L-2, ya conocida; sin cambios.

---

## Despliegue y orden (punto 3)

- **App nueva antes que la 1500: ROMPE.** `session.ts:62` selecciona `couples.time_zone`; sin la columna PostgREST devuelve error,
  `getMembership` lanza "No se pudo leer la pareja" y cae toda pagina con sesion. Ademas el onboarding envia `p_currency`/`p_time_zone`
  a una funcion de 3 argumentos (PGRST202).
- **1500 antes que la app vieja: SEGURO (revisado contra `HEAD`).**
  - `HEAD:src/app/onboarding/actions.ts:26-30` llama `rpc('create_couple', { p_name, p_display_name, p_monthly_income })` con
    argumentos nombrados: PostgREST resuelve la firma de 5 con DEFAULT (`DOP`/`America/Santo_Domingo`); test 11 seccion 4 lo cubre.
  - `HEAD:src/lib/session.ts:50` lee `couples.select('id, name')`: la columna nueva no le afecta. La app vieja no escribe `currency`
    ni `time_zone` (solo `name`).
  - `set_finance_settings`: misma firma; para parejas en Santo Domingo (todas las existentes y las creadas por la app vieja) el mes es
    identico al de antes y al que calcula la app vieja (zona fija).
  - Parejas existentes: el CHECK nuevo se valida sobre `DOP` (unico valor posible por el CHECK anterior); `time_zone` toma el DEFAULT
    sin reescribir la tabla.
  - Unica ventana: cache de esquema de PostgREST (L-2).

## Migracion nueva (NO aplicada)

- `supabase/migrations/20261203001600_time_zone_catalog.sql` (M-1, L-1). Requiere 1500. No aplicada en aduo-dev ni en produccion.
- `supabase/tests/12_time_zone_catalog.test.sql` (no ejecutado). `tests/11` y `verify.sql` 52 ajustados para aceptar 1500 o 1600.

## Fixes aplicados en app

- `src/lib/money.ts` (`parseAmount`): validacion de posicion de separadores de miles (M-2).
- `src/lib/money.test.ts`: casos M-2 (es-ES, es-DO, en-IN) y entradas hostiles largas.
- `src/components/money/MoneyProvider.tsx`: zona revalidada en el navegador con fallback (M-3).

## No verificado en vivo

- No hay sesion real: no se probo ninguna pantalla (onboarding, Ajustes, Invitar, Nuevo gasto) ni la hidratacion en navegadores reales.
- M-3: no se reprodujo en un navegador con ICU viejo; deducido del codigo (`Intl.DateTimeFormat` lanza `RangeError` con zona desconocida).
- La 1600 y el test 12 no se ejecutaron (instruccion: no aplicar esquema). Tampoco se re-ejecuto el test 11 tras ajustar su asercion.
- `EXPLAIN ANALYZE` medido en aduo-dev (instancia de desarrollo); en produccion el coste puede ser algo menor, pero el patron (lectura
  completa de tzdata por llamada) es el mismo.
- No se ejecuto `next build` (los cambios son de logica pura y un componente cliente; `tsc` y `lint` pasan).
- No se verifico en produccion que no existan sobrecargas o datos distintos a los de aduo-dev (prohibido tocarla).

## Resultados de verificacion (reales, 2026-12-03)

- `npx vitest run`: 18 archivos, **381 tests OK**.
- `npx tsc --noEmit`: exit 0.
- `npx eslint .`: exit 0.
- `npm audit`: 1 critica (cross-spawn via eslint, ya conocida).
- SQL solo lectura en aduo-dev: `version()`, conteos de `pg_timezone_names`, dos `EXPLAIN ANALYZE` (268 ms / 447 ms).

## Conclusion: ¿es seguro aplicar la 1500 en produccion y desplegar la app?

**SI, con condiciones.**

1. **Orden obligatorio:** 1500 en produccion PRIMERO, comprobar `verify.sql` 49-52 = `true`, `notify pgrst, 'reload schema';`, y solo
   despues desplegar la app nueva. La app vieja sigue funcionando entre ambos pasos (revisado contra `HEAD`). Al reves la app cae.
2. **M-1:** el DoS existe desde que la 1500 este en produccion. Recomendado: probar la 1600 en aduo-dev (aplicarla + tests 11 y 12 +
   `verify.sql`) y aplicarla en produccion **junto con la 1500 o inmediatamente despues**, antes de anunciar la funcion. No bloquea la
   correccion funcional, pero no deberia quedar semanas abierta.
3. Desplegar la app con los fixes M-2 y M-3 de esta auditoria (ya en el arbol de trabajo, sin commit).

Justificacion: ningun hallazgo permite leer o modificar datos de otra pareja ni cambiar moneda/zona despues de creada; la compatibilidad
con la app vieja esta verificada por lectura y por el test 11; los problemas encontrados son de disponibilidad (M-1, M-3) e integridad de
montos propios (M-2), dos ya corregidos en app y uno con migracion lista.

## Decisiones para el usuario

- Aplicar la 1600 (y cuando): recomendado junto con la 1500.
- L-3: ¿allowlist de monedas tambien en la BD? Hoy solo la app la impone.
- M-2 cambia el comportamiento historico en es-DO: "10,50" ahora da error en vez de 1050. Recomendado mantenerlo.
