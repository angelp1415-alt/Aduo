# Auditoria de seguridad 06 - Fondo comun (aporte %) y reparto de gastos compartidos (migracion 1300)

Fecha: 2026-12-02. Alcance acotado: `supabase/migrations/20261202001300_finance_settings_and_shared_split.sql`,
`tests/09_finance_settings.test.sql`, `verify.sql` (42-45), `REVISION.md` H; en la app `lib/finance.ts` (+ test), `lib/finance-data.ts`,
`ajustes/actions.ts`, `FinanceSettingsForm.tsx`, `presupuesto/actions.ts` (`setCategorySharedAction`, `setGroupSharedAction`,
`updateCategoryAction`), `CategorySheet.tsx`, `BalanceCard.tsx`, `Toggle.tsx`, Dashboard y Presupuesto (`page.tsx`),
`lib/realtime/events.ts` + `RealtimeProvider`. Mas `npm audit`, `.env.local` y busqueda de secretos en el arbol y en `git log --all -p`.
Metodo: lectura (sin Supabase real: NADA de SQL se ejecuto) + `lint`/`tsc`/`vitest`/`npm audit` en el repo y `next build` en una
copia en el scratchpad (borrada al terminar, `.env.local` incluido). No se repiten hallazgos de auditoria-01..05.

Marco de severidad: es dinero entre DOS personas que se conocen y comparten la pareja, no un atacante externo. Se separa lo que un
miembro puede hacerle al otro **sin que se entere** (integridad) de lo que solo es incomodo o visible.

## Resumen

Sin hallazgos **criticos ni altos**. El aislamiento entre parejas, la RPC y la tabla de ajustes estan bien. El riesgo real es de
**integridad entre los dos miembros**: la marca "Compartida" reescribe el balance de todos los meses sin aviso ni rastro.

| # | Sev. | Hallazgo | Estado |
|---|---|---|---|
| M-1 | Media | `is_shared` reescribe el balance de TODOS los meses (tambien pasados) sin aviso realtime ni rastro de quien lo cambio | Migracion **1400 NUEVA, sin aplicar** (aviso + sello) + app lista para el aviso. Congelar el pasado = decision |
| L-1 | Baja | Editar una categoria con la pantalla vieja marcaba/desmarcaba `is_shared` en silencio (se reenviaba siempre) | CORREGIDO (app) |
| L-2 | Baja | Guardar el fondo comun con la pantalla vieja revertia el campo que la pareja acababa de cambiar | CORREGIDO (app) |
| L-3 | Baja | Modo proporcional: el balance depende del ingreso autodeclarado; cambiar el ingreso BASE por PostgREST (sin el "congelado" de la app) mueve balances pasados y no emite evento | Decision (no corregido) |
| I-1 | Info | Tabla `couple_finance_settings`, RPC `set_finance_settings`, vista y evento `settings_changed`: sin hallazgos | - |
| I-2 | Info | Cambio a mitad de mes rige el mes ENTERO en curso; el pasado queda fijo. Mes de la BD = mes de la app | Por diseno |
| I-3 | Info | `lib/finance.ts`: aritmetica BigInt, half-up, division por cero, signos y orden: correctos | - |
| I-4 | Info | App: IDOR, mass assignment, XSS, CSRF, exposicion del sueldo: sin hallazgos | - |
| I-5 | Info | (fuera de seguridad) "Disponible" de un mes pasado usa los miembros de HOY; el balance usa los de ESE mes | Producto |
| I-6 | Info | Secretos y dependencias | OK (cross-spawn = auditoria-02 L-2, ya conocido) |

## Medio

### M-1 `is_shared` reescribe balances pasados sin aviso ni rastro - MIGRACION 1400 (sin aplicar) + app

- `supabase/migrations/20261202001300_finance_settings_and_shared_split.sql:23-29` (limites a y c), `:187` (`grant update (is_shared)`),
  `:195-204` (la vista filtra por la marca VIGENTE `c.is_shared`).
- `src/app/(app)/presupuesto/actions.ts` `setGroupSharedAction` / `updateCategoryAction`; y PostgREST directo
  (`PATCH /categories?id=eq.<id> {is_shared:false}`), que la RLS `categories_update` permite a cualquier miembro ACTIVO de la pareja.

REVISION H3 lo documento como limite de producto; aqui se evalua como riesgo de integridad. Ni RLS ni la app tienen un fallo de
acceso: la otra pareja no puede tocar nada (verificado: la politica `categories_update` filtra USING y WITH CHECK por
`is_couple_member`, y `T/09` seccion 9 lo prueba). El problema es entre los dos miembros:

**Impacto concreto.** Ana pago la luz todo el año en una categoria compartida; el balance de cada mes dice que Beto le debe la mitad.
Beto desmarca "Luz" (un clic, o el `PATCH` directo) y de inmediato TODOS los meses, tambien los que ya "arreglaron" de palabra,
dejan de contar esos gastos: la deuda de Beto baja o se invierte. Al reves, marcar una categoria que pago mas uno sube lo que le
deben. Hoy Ana no recibe ningun aviso (1300 limite c: `is_shared` no emite evento), no hay registro de quien lo cambio ni cuando, y
la marca se puede volver a poner despues sin dejar huella. Es reversible y visible si alguien mira el balance con atencion, por eso
Media y no Alta; pero es exactamente "lo que uno puede hacerle al otro sin que se entere".

**Fix aplicado (proporcionado, sin cambiar el modelo):** migracion NUEVA `20261202001400_shared_split_audit.sql` (sin aplicar):
1. `categories.shared_changed_by` / `shared_changed_at`: quien y cuando cambio la marca por ultima vez. Los pone un trigger
   `BEFORE INSERT OR UPDATE OF is_shared` (INVOKER, `search_path=''`). Los clientes no pueden escribirlos: sin grant de UPDATE por
   columna, y en INSERT (grant de tabla de la 0300) el trigger pisa lo que mande el cliente.
2. `couple_finance_settings.updated_by`: quien hizo el ULTIMO cambio real de pct/modo del mes (hoy solo queda `created_by`, REVISION H6).
3. Evento realtime `category_shared_changed`, **uno por sentencia y pareja** (marcar un grupo entero = un aviso), con tablas de
   transicion. Payload minimo `{op, couple_id, shared_count, unshared_count, category (solo si cambio 1), actor_id, actor_name}`:
   sin ids de categoria, montos, ingresos ni datos de otra pareja. Un UPDATE sin cambio de la marca (o filtrado a 0 filas por RLS)
   no emite. Fallo de Realtime => WARNING, no revierte.

Los triggers de sello usan lista de columnas a proposito: el `ON DELETE SET NULL` de las FK nuevas hace un UPDATE interno solo de esa
columna y no debe disparar el sello (si lo restaurara, la FK fallaria y no se podria borrar un usuario de Auth). `T/10` seccion 5 lo prueba.

App (ya aplicado, funciona antes y despues de la 1400): `src/lib/realtime/events.ts` entiende `category_shared_changed`
(`z.strictObject`, conteos enteros 0..100000 con al menos 1, ignora el evento propio y el de otra pareja, textos recortados y pintados
como texto) y el aviso dice "Ana quito Luz de compartidas (cambia el balance de todos los meses)"; `RealtimeProvider` lo suscribe
(icono `Scale`) y refresca. Antes de aplicar la 1400 el evento simplemente nunca llega.

Antes / despues (BD):
```sql
-- antes (1300): update public.categories set is_shared = false where id = :luz;   -- sin aviso, sin rastro
-- despues (1400): mismo UPDATE => shared_changed_by = auth.uid(), shared_changed_at = now()
--                 y realtime.send({op:'UPDATE', shared_count:0, unshared_count:1, category:'Luz', actor_name:'Beto', ...})
```

**Riesgo residual (decision):** el pasado sigue siendo reescribible; la 1400 solo lo hace visible. Cerrarlo de verdad = guardar la
marca en cada gasto al crearlo (`expenses.is_shared`) o "cerrar el mes" en `monthly_snapshots`. Ver Decisiones.

## Bajo

### L-1 Editar una categoria con la pantalla vieja cambiaba `is_shared` en silencio - CORREGIDO

`src/app/(app)/presupuesto/actions.ts:215-231` (`updateCategoryAction`) escribia `is_shared` en CADA guardado con el valor del
interruptor de `CategorySheet.tsx`, que nace del valor con que se pinto la pantalla. Como cambiar la marca no avisa en tiempo real
(M-1), la pantalla del otro queda vieja: si Beto marca "Luz" como compartida y Ana, sin refrescar, corrige el monto planeado de
"Luz", el guardado de Ana la desmarca sin que nadie lo note (y con ello reescribe todos los balances). No es malicioso, es probable.

Fix: el formulario manda el valor con que se abrio (`isSharedPrev`, campo oculto, `CategorySheet.tsx:113`) y la accion escribe
`is_shared` SOLO si la persona lo cambio en ese formulario. Un cliente viejo sin el campo = `false`: solo escribe si llega marcada.
```ts
// antes
.update({ name, planned_amount, frequency, is_shared: parsed.data.isShared })
// despues
const sharedChanged = parsed.data.isShared !== parsed.data.isSharedPrev;
.update({ name, planned_amount, frequency, ...(sharedChanged ? { is_shared: parsed.data.isShared } : {}) })
```
Prueba: `validation.test.ts` "updateCategorySchema: isSharedPrev".

### L-2 Guardar el fondo comun con la pantalla vieja revertia el cambio de la pareja - CORREGIDO

`src/app/(app)/ajustes/actions.ts` comparaba lo enviado con lo VIGENTE y mandaba todo lo distinto. Con un formulario abierto
antes de que la pareja cambiara el modo (p. ej. de `off` a `proporcional`), cambiar solo el % reenviaba el modo viejo `off` y
revertia el de la pareja. Menos grave que L-1 porque `settings_changed` si avisa (el otro ve "Ana cambio el fondo comun a 40 % y el
reparto a apagado"), pero el revert no era intencional. Fix: el formulario manda los valores con que se abrio
(`FinanceSettingsForm.tsx:105`, `prevContributionPct`/`prevSplitMode`, opcionales y descartados si son invalidos) y la funcion pura
`financeChanges` (`src/lib/finance.ts:168`) envia un campo solo si la persona lo toco Y difiere de lo vigente; el otro viaja NULL (la
RPC lo conserva). Pruebas: `finance.test.ts` "financeChanges", `validation.test.ts` (valores previos).

### L-3 Proporcional: el balance depende del ingreso autodeclarado - DECISION

En modo `proporcional` la parte de cada uno sale del aporte = ingreso efectivo * pct. Cada miembro controla su propio ingreso:
los ajustes del mes (`income_adjustments`, solo los propios por RLS) emiten `income_adjustment`, asi que el otro se entera; pero el
ingreso BASE (`couple_members.monthly_income`, grant de UPDATE de la 0300) no emite evento y es global (REVISION E3): la app
"congela" los meses pasados antes de cambiarlo (`lib/income-freeze.ts`), pero un `PATCH` directo a PostgREST se salta ese congelado y
reescribe el ingreso de todos los meses sin `reemplazar`, y con ello el reparto proporcional pasado. Requiere uso deliberado de la API
y los numeros quedan visibles en Presupuesto, por eso Baja. Opciones (no aplicadas): congelado en la BD (trigger) o un evento
`member_income_changed`; o el cierre mensual de M-1, que tambien lo resuelve.

## Informativo

### I-1 Esquema 1300: sin hallazgos

- `couple_finance_settings`: RLS activo, una politica SELECT (`is_couple_member`: solo ACTIVOS), `revoke all` + solo `grant select`.
  No hay camino de escritura directa: sin grants INSERT/UPDATE/DELETE/TRUNCATE (tabla ni columnas); solo la RPC DEFINER escribe.
  Un ex-miembro no lee (T/09 s.12).
- `set_finance_settings`: DEFINER, `search_path=''`, identidad solo por `auth.uid()` (no recibe `couple_id`: un miembro NO puede
  tocar el ajuste de otra pareja; T/09 s.7), `couples FOR UPDATE` + revalidacion tras el bloqueo, `effective_from` calculado en la BD
  (`America/Santo_Domingo`; el cliente no puede elegir mes ni tocar el pasado), NaN/±Infinity/rango rechazados antes de redondear
  (100.004 => error, 99.996 => 100.00), perfil pendiente => `profile_incomplete`, ex-miembro => `not_in_couple`. `anon` sin EXECUTE.
- Spam de cambios: cada cambio real emite un evento; sin limite. Misma clase que auditoria-03 L-3 (no se repite). Las filas no
  crecen: una por pareja y mes (UPSERT).
- `v_monthly_shared_paid`: `security_invoker` (RLS de `expenses` y `categories`), join por `couple_id` + `id`: sin fuga entre
  parejas. Expone solo total por pagador y mes, que cada miembro ya puede sumar desde la lista de gastos. Acotada sin overflow.
- `rt_finance_settings_changed`: DEFINER sin EXECUTE para clientes; topic fijado por la fila; payload minimo (sin `created_*`,
  ingresos ni categorias); el nombre del actor se busca dentro de la MISMA pareja.

### I-2 Vigencia y meses

El % y el modo quedan historicos: los meses pasados conservan su fila y la RPC solo escribe la del mes actual. Un cambio rige el
mes en curso COMPLETO (tambien los gastos ya hechos ese mes); cambiarlo el ultimo dia afecta ese mes entero. Es por diseno y avisa
con `settings_changed`. `currentMonth()` de la app (`lib/budget.ts:180`) usa la misma zona (`America/Santo_Domingo`); en el
milisegundo del cambio de mes la accion podria comparar contra el mes anterior, pero como la RPC recibe NULL en lo no tocado y el
mes nuevo hereda la fila anterior, el resultado es el mismo.

### I-3 `lib/finance.ts`

Productos en BigInt (ingreso max ~1e12 centavos * 10000 no pierde precision); `roundDiv` half-up correcto para n >= 0; total de
aportes 0 => 50/50 (sin division por cero); `debeB = S - debeA` y `balanceA + balanceB = 0` (no se inventan centavos); orden estable
por `user_id`. Entradas negativas, no enteras o no seguras lanzan `RangeError` (la pagina muestra error, no un numero engañoso);
la BD las hace inalcanzables (`amount > 0`, ingreso efectivo con `greatest(..., 0)`, sumas acotadas). `pctToHundredths` lleva NaN /
basura a 100 % y acota 0..100. Un porcentaje gigantesco o negativo no llega: zod (`parsePctInput`), RPC y CHECK lo rechazan.

### I-4 App

- IDOR / mass assignment: `setCategorySharedAction`/`setGroupSharedAction` usan `requireMembership()` (sesion + pareja + perfil),
  filtran por `couple_id` de la sesion (ademas de RLS), escriben SOLO `is_shared`; la de grupo excluye inactivas.
  `saveFinanceSettingsAction` valida con zod (claves extra descartadas) y no envia `couple_id` ni mes. `setCategorySharedAction`
  no la importa ningun cliente (no queda expuesta como accion); si se usara, es segura.
- XSS: `actor_name`, nombres y categorias se pintan como texto React (recortados a 40); `settings_changed` es `strictObject` y se
  ignora el evento propio; los textos de `appConfirm` del formulario salen de constantes y del % ya validado.
- CSRF: Server Actions (chequeo de Origin de Next) + cookies de sesion; sin cambios respecto de auditorias anteriores.
- Sueldo de la pareja: la vista previa de Ajustes usa los mismos ingresos efectivos del mes que ya muestra Presupuesto
  ("Ingresos del mes"); "Para ti" muestra solo lo propio; el % de reparto proporcional es derivable de esos mismos ingresos. Nada nuevo.

### I-5 (fuera de seguridad) Miembros del mes vs activos de hoy

`src/app/(app)/page.tsx:92` calcula el "Disponible" con los miembros ACTIVOS de hoy (`incomesForMonth(doneMembers, ...)`); el
balance (`finance-data.ts`) usa los miembros de ESE mes segun `v_member_monthly_income`. En un mes pasado en que la pareja aun estaba,
el disponible omite su aporte. Funcional, no de seguridad; no se toco.

### I-6 Secretos y dependencias

- `.env.local` ignorado (`.gitignore:18`) y no versionado; solo contiene URL, clave publishable/anon y URL del sitio (nombres
  revisados, valores no impresos). Ningun `NEXT_PUBLIC_*` con `sb_secret_`. Nada de service role en `src/`.
- Arbol (sin `node_modules`/`.next`/`.git`) e historial (`git log --all -p`, 2 commits): 0 coincidencias de `sb_secret_<16+>`,
  `sb_publishable_<16+>`, JWT `eyJ...<20+>.<20+>`, `AKIA...`; `sk_live_` solo aparece como texto en `auditoria-05.md`. Las cadenas
  base64/URL de 80+ caracteres del historial son `integrity`/`resolved` de `package-lock.json`. Las claves pegadas en el chat NO
  estan en el repo.
- `npm audit`: 1 critica, `cross-spawn` 7.0.6 (GHSA-ghv9-86vm-4v8m), ya reportada en auditoria-02 L-2; sin novedades.

## Migracion nueva (NO aplicada)

`supabase/migrations/20261202001400_shared_split_audit.sql` (= `supabase/apply-1400.sql`, verificado con `cmp`; 9 KB, sin partes).
Requiere la 1300. Idempotente, sin BEGIN/COMMIT. Prueba: `supabase/tests/10_shared_split_audit.test.sql`. `verify.sql` chequeos
46-48 (false hasta aplicarla; no anade politicas, el chequeo 3 no cambia por ella). README actualizado (fila 14 y como aplicarla).
No se edito ninguna migracion existente.

## Fixes aplicados en app

- `src/lib/validation.ts`: `updateCategorySchema.isSharedPrev`; `financeSettingsSchema.prevContributionPct/prevSplitMode`.
- `src/app/(app)/presupuesto/actions.ts`, `CategorySheet.tsx`: L-1.
- `src/lib/finance.ts` (`financeChanges`), `src/app/(app)/ajustes/actions.ts`, `FinanceSettingsForm.tsx`: L-2.
- `src/lib/realtime/events.ts`, `src/components/realtime/RealtimeProvider.tsx`: evento `category_shared_changed` (M-1).
- Pruebas: `finance.test.ts`, `validation.test.ts`, `realtime/events.test.ts`.

## No verificado en vivo

- Toda la 1400 (sin Postgres): tablas de transicion dentro de una funcion SECURITY DEFINER de trigger por sentencia; que
  `realtime.send` funcione desde ese trigger; que el `ON DELETE SET NULL` no dispare los triggers `UPDATE OF` (comportamiento
  documentado de PG); el texto exacto de `pg_get_triggerdef` que comparan los chequeos 46-48; y que `T/10` pase.
- Que el aviso `category_shared_changed` llegue y se pinte en un navegador real (solo probado el parser con vitest).
- L-1 / L-2 en navegador con dos sesiones (solo probada la logica pura y el esquema zod; la accion no tiene test de integracion).
- El chequeo de Origin de las Server Actions de Next en el despliegue real.

## Resultados de verificacion (reales, 2026-12-02)

- `npm run lint`: sin errores ni advertencias.
- `npx tsc --noEmit`: sin errores.
- `npm test` (vitest): 17 archivos, 321 pruebas, todas pasan.
- `next build` en copia del repo en el scratchpad: compila (17 rutas); copia borrada (incluido `.env.local`).
- `npm audit`: 1 critica (`cross-spawn`, conocida, auditoria-02 L-2).

## Decisiones para el usuario

1. Aplicar la 1400 (aviso + rastro de quien cambio la marca y el fondo). Recomendado.
2. Congelar el pasado del reparto (cierre real de M-1 y L-3): guardar `is_shared` en cada gasto al crearlo, o un "cerrar mes" que
   fije el balance en `monthly_snapshots`. Es decision de producto.
3. Tras aplicar la 1400, mostrar en la app "Marcada como compartida por X el ..." (CategorySheet) y "Ultimo cambio por X" (Ajustes).
   No se cableo ahora porque leer las columnas nuevas fallaria mientras la 1400 no este aplicada.
4. L-3: decidir si el cambio del ingreso base por API debe congelar los meses pasados en la BD o emitir un evento.
5. `cross-spawn` (auditoria-02 L-2) sigue pendiente.
