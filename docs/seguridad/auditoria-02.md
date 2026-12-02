# Auditoria de seguridad 02 - Ingresos por mes y "todo en cero"

Fecha: 2026-12-01 · Revision corta y acotada a lo nuevo de la 0700 (ya aplicada en Supabase) y su app:
`supabase/migrations/20261126000700_zero_defaults_and_income_adjustments.sql`, `supabase/tests/04_income_adjustments.test.sql`,
`supabase/verify.sql`, `src/app/(app)/presupuesto/{actions.ts,page.tsx,IncomeSection.tsx,AdjustmentSheet.tsx,IncomeSheet.tsx}`,
`src/lib/{income.ts,validation.ts,money.ts}`, `src/app/onboarding/actions.ts`, dependencias y secretos.
No repite lo cerrado en `auditoria-01.md`. **Sin Postgres: lo SQL se reviso solo por lectura** (ver "No verificado en vivo").

## Resumen

| Severidad | # | Estado |
|---|---|---|
| Critico | 0 | - |
| Alto | 0 | - |
| Medio | 2 | M-1 fix en migracion 0800 (sin aplicar); M-2 corregido en app + parte BD en 0800 |
| Bajo | 2 | L-1 fix en 0800 (sin aplicar); L-2 pendiente (decision) |
| Informativo | 6 | sin accion / decisiones documentadas |

Lo central de la 0700 esta bien: RLS por operacion, escritura solo del duenio, columnas de identidad inmutables, FK compuesta,
vistas `security_invoker` sin fuga entre parejas, `create_couple` y la plantilla con `search_path = ''` y EXECUTE correcto.
Los hallazgos son de **integridad del dinero** que un miembro (o una cuenta comprometida) puede provocar sobre los totales
compartidos y que la pareja NO puede revertir (los ajustes y el ingreso base solo los escribe su duenio).

---

## Medio

### M-1 `NaN` pasa los CHECK de dinero y envenena el ingreso y los totales de la pareja - FIX EN 0800 (sin aplicar)
- Evidencia: `20261126000700_...sql:113,123` (`amount numeric(12,2)`, `check (amount >= 0)`);
  `20261126000200_core_tables.sql:23,28` (`monthly_income`, `check (monthly_income >= 0)`); igual en `expenses.amount`
  (`> 0`), `categories.planned_amount`, `goals`, `monthly_snapshots`.
- Por que: `numeric(n,s)` admite `NaN` (el typmod solo rechaza Infinity) y Postgres ordena NaN por encima de todo
  numero, asi que `NaN >= 0` y `NaN > 0` son verdaderos. Via PostgREST basta enviar `"amount": "NaN"` (string) con la anon key
  + el JWT propio; la Server Action no lo permite (zod + `parseMoney`), pero la API directa si.
- Impacto: un miembro inserta un ajuste (o fija su `monthly_income`) en NaN: `v_member_monthly_income.effective_income` y
  `v_monthly_totals.total_income/surplus_*` de la pareja pasan a NaN para ese mes; la app (`toCents`) lo convierte en 0, asi que
  el ingreso de AMBOS desaparece del total y el sobrante queda falso. La pareja no puede borrar ese ajuste ni editar ese ingreso.
- Fix (`supabase/migrations/20261201000800_money_integrity.sql`): `CHECK (col <> 'NaN'::numeric)` en todas las columnas de dinero
  escribibles por el cliente (`couple_members`, `income_adjustments`, `categories`, `expenses`, `goals`, `monthly_snapshots`).
  Los de `expenses/categories/goals/snapshots` son la misma clase de bug fuera del alcance estricto; se incluyen porque el fix
  es identico y alimentan los mismos totales (se pueden quitar si se prefiere).

### M-2 Lectura sin limite de `v_member_monthly_income`: truncado por max-rows de PostgREST - CORREGIDO (app) + 0800
- Evidencia (antes del fix): `src/app/(app)/presupuesto/page.tsx` leia la vista completa de la pareja (todas las filas de
  todos los meses) y calculaba de ahi el mes visto, el historial y `frozenMonthsCount`; `actions.ts` (congelado) leia todos los
  meses pasados sin comprobar si la respuesta venia cortada. En BD `income_adjustments.month` no tiene rango
  (`20261126000700_...sql:111,121`: solo "dia 1").
- Impacto: la vista tiene una fila por (mes con gastos o ajustes) x miembro. Supabase corta en `max-rows` (1000 por defecto)
  sin error. Un miembro puede crear via API ajustes en cientos/miles de meses (p.ej. anios 0001-9999, o 2000-2100 desde la UI:
  1212 meses x 2 = 2424 filas) y:
  (a) las filas del mes que mira la pareja quedan fuera => `incomesForMonth` cae al ingreso base sin ajustes (ingreso mostrado
  falso); (b) al cambiar el ingreso base, el congelado de meses pasados solo cubre los primeros 1000 => meses pasados cambian en
  silencio (justo lo que el congelado debia evitar).
- Fix aplicado (app):
  - `page.tsx:31-62`: el mes visto se lee por igualdad (`.eq('month', monthStr)`), el historial con
    `.order('month', desc).limit(24 x 2)` y el numero de meses a congelar con `count: 'exact', head: true`
    (`.lt('month', current).is('replace_amount', null)`), equivalente a `monthsToFreeze`.
  - `actions.ts:70-83`: la consulta de congelado pide `count: 'exact'` y filtra `replace_amount is null`; si
    `count > filas recibidas` aborta SIN tocar el ingreso base (mensaje claro).
  - Fix BD (0800): `ck_income_adjustments_month_range` = mes entre 2000-01-01 y 2100-12-01 (igual que `monthFirstField`).

## Bajo

### L-1 Overflow de `numeric(12,2)` en las vistas de ingreso tumba `/presupuesto` para la pareja - FIX EN 0800 (sin aplicar)
- Evidencia: `20261126000700_...sql:206-209` (`... + added - subtracted ...)::numeric(12,2)`) y `:266`
  (`sum(v.effective_income)::numeric(12,2)`).
- Impacto: alcanzable DESDE LA UI: ingreso base 9,999,999,999.99 (maximo aceptado por `parseMoney`/BD) + cualquier "Sumar"
  => el cast lanza 22003 y TODA consulta que incluya esa fila falla; con dos miembros a ~5e9 tambien falla `total_income`.
  `/presupuesto` responde "No se pudo cargar el presupuesto" para ambos, y la pareja no puede borrar el ajuste causante.
  Requiere montos absurdos (accidente o mala fe), por eso Bajo.
- Fix (0800): `least(..., 9999999999.99)` en `added`, `subtracted`, `effective_income` y `total_income`; mismas columnas, orden
  y tipos (CREATE OR REPLACE valido con `v_monthly_totals` dependiente). Pre-existente y fuera de alcance: `planned`/`spent`
  de `v_monthly_group_totals` tienen el mismo patron (la pareja SI puede borrar esos gastos/categorias).

### L-2 `npm audit`: `cross-spawn` 7.0.6 (critico, GHSA-ghv9-86vm-4v8m) - PENDIENTE (decision)
- Evidencia: `npm ls cross-spawn` => solo `eslint@9.39.5 > cross-spawn@7.0.6` (dependencia de desarrollo, transitiva).
  Advisory nuevo desde la auditoria-01 (antes 0 vulnerabilidades).
- Impacto real bajo: inyeccion de comandos en Windows al lanzar archivos `.bat/.cmd` con argumentos controlados por un atacante;
  eslint no lanza batch con input externo y no va al bundle de produccion.
- No aplicado `npm audit fix`: las versiones corregidas (7.1.0, 7.1.1, 7.1.2) se publicaron el 28-29/11/2026 (hace 2-3 dias),
  tres en 9 horas. Recomendacion: esperar >= 2 semanas, revisar el changelog/diff en GitHub (moxystudio/node-cross-spawn) y
  entonces `npm audit fix` (solo cambia `package-lock.json`).

## Informativo

### I-1 Atomicidad congelado + cambio de ingreso base: NO se recomienda la RPC SECURITY DEFINER
`actions.ts:59-110` hace dos llamadas (insert de `reemplazar` en meses pasados, luego update de `monthly_income`).
- No es un riesgo de seguridad: las dos escrituras son sobre datos PROPIOS (RLS: `member_id`/`user_id = auth.uid()`); nada
  permite tocar el ingreso de la pareja ni de otra pareja. Quien quiera "saltarse" el congelado puede hacer el UPDATE directo
  por API, pero solo altera su propio historial (que tambien puede editar con ajustes): no hay frontera que la RPC proteja.
- Integridad: fallo entre llamadas => quedan reemplazos con el valor anterior (los meses pasados siguen igual; reintento
  idempotente porque esos meses ya no se vuelven a congelar). Doble envio concurrente => ambos intentan insertar el mismo
  `reemplazar` y el indice unico parcial (`uq_income_adjustments_replace_month`) hace fallar al segundo (23505), que NO
  actualiza el base. Ventana residual minima: un mes pasado que aparece entre la lectura y el update (p.ej. la pareja registra
  un gasto con fecha antigua en un mes nuevo en ese mismo instante) no queda congelado; una RPC lo reduciria pero no resuelve
  el problema de fondo (ver I-5).
- Coste de la RPC: nueva funcion SECURITY DEFINER que salta RLS (mas superficie que hoy, ver auditoria-01 I-1). Conclusion:
  inconveniente acotado, no riesgo; se documento la decision en el comentario de `actions.ts`. Si en el futuro se quiere
  historial exacto, la solucion correcta es un historial de ingreso base con vigencia (no una RPC sobre este modelo).

### I-2 Esquema 0700: sin hallazgos de control de acceso
- RLS `income_adjustments` (`:160-170`): SELECT por pareja; INSERT exige `member_id = auth.uid()` y `created_by = auth.uid()`;
  UPDATE/DELETE solo filas propias (USING + WITH CHECK). La FK compuesta `(couple_id, member_id)` impide apuntar a un miembro de
  otra pareja aun saltando RLS. `couple_id/member_id/created_by/id/timestamps` sin privilegio de UPDATE (`:147-149`).
- Grants (regla A1): tabla y las 3 vistas con `revoke all ... from public, anon, authenticated` + grant minimo; `seed_couple_template`
  sin EXECUTE para nadie; `create_couple` solo `authenticated`. Sin TRUNCATE/REFERENCES/TRIGGER.
- Vistas `security_invoker`: los tres origenes de meses (`expenses`, `income_adjustments`, `couples`) y `couple_members` pasan
  por RLS del que consulta => sin filas de otra pareja. Exponen a la pareja el ingreso base, ajustes, `label` y `note` del otro:
  es el diseno pedido ("la pareja lee").
- `create_couple` (`:60-99`): SECURITY DEFINER, `search_path = ''`, identidad solo por `auth.uid()`, valida antes de insertar,
  `invalid_name` sin efectos (cubierto en el test 04). Ingreso negativo => CHECK; > 12 digitos => 22003; mas de 2 decimales se
  redondea (la app siempre envia 2).
- `reemplazar` unico: indice parcial por `(couple_id, member_id, month)`; el `max()` de la vista es correcto con <= 1 fila.

### I-3 App: IDOR, validacion, mass assignment, XSS - sin hallazgos
- `member_id` y `couple_id` salen SIEMPRE de `requireMembership()`; nunca del formulario. Update/delete filtran ademas por
  `member_id = user.id` y `couple_id` (defensa en profundidad) y devuelven "no encontrado" si 0 filas.
- zod en servidor en las 5 acciones; objetos de insert/update armados campo a campo (zod descarta claves extra).
  `copyPreviousAdjustmentsAction(month)` y `deleteIncomeAdjustmentAction(id)` validan sus argumentos (`monthFirstField`, `uuidField`).
- PostgREST: solo `.eq/.lt/.in/.is` con valores validados; sin `.or()`/`.filter()` con strings armados.
- XSS: `label`, `note` y nombres se pintan con JSX (escapado). SweetAlert2 recibe datos de usuario solo en `titleText`/`text`
  (`IncomeSection.tsx:79-85` con `item.label`); `confirmText/cancelText` son constantes. Sin `html`/`innerHTML`.

### I-4 Secretos y configuracion
- `.env.local` ignorado (`.gitignore:18 .env*.local`), no rastreado y nunca commiteado (`git log --all --name-only`: solo
  `.env.example`). Contiene solo `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`.
- Busqueda de la clave secreta pegada en el chat: `sb_secret_[A-Za-z0-9_-]{8,}` y JWT (`eyJhbGciOi`) en todo el arbol
  (excepto `node_modules`), en `.env.local`, en `.next/` y en `git log --all -p` (1 commit): **0 coincidencias**. En `.next/`
  solo aparece el literal `sb_secret_` dentro del codigo de supabase-js (chequeo de prefijo), no una clave.
- Recomendacion: como la clave secreta quedo en el historial de un chat, **rotarla** en Supabase (Settings > API Keys) y no
  usarla en esta app (no la necesita).

### I-5 Limitaciones de modelo (integridad, no seguridad)
- Meses sin fila en la vista (sin gastos ni ajustes) muestran el ingreso base VIGENTE; si luego se registra un gasto con fecha
  de ese mes, aparece con el base nuevo, no el de entonces.
- La vista une todos los miembros a todos los meses de la pareja: quien se unio despues "tiene ingreso" en meses previos a su
  ingreso (y el congelado crea `reemplazar` en esos meses). Decision de producto pendiente (p.ej. `joined_at`).

### I-6 Fuera de alcance (anotado)
- `expenses.spent_on` no tiene rango en BD (la app exige 2000-01-01..hoy): por API se pueden crear meses arbitrarios en las
  vistas. Recomendado `check (spent_on between '2000-01-01' and current_date + 1)` en una migracion futura (cuidado: `current_date`
  en CHECK no es inmutable; usar un limite fijo o trigger).

## Migracion nueva (NO aplicada)
`supabase/migrations/20261201000800_money_integrity.sql` (idempotente, con DOWN y consulta de diagnostico):
1. CHECK `<> 'NaN'` en 6 tablas (M-1). 2. `ck_income_adjustments_month_range` 2000-01..2100-12 (M-2).
3. `v_member_monthly_income` y `v_monthly_totals` con `least(..., 9999999999.99)` (L-1); re-afirma revoke/grant y `security_invoker`.
Prueba: `supabase/tests/05_money_integrity.test.sql`. `verify.sql`: chequeo 27 (false hasta aplicar 0800). `README.md`: fila 8 y
como aplicarla. **No se anadio a `apply-all.sql`** (pendiente de aprobacion; anadirla al final cuando se apruebe).
Riesgo al aplicar: si existe alguna fila NaN o un ajuste fuera de rango, el ALTER falla y no cambia nada (correr antes el
diagnostico del final del archivo). Lock ACCESS EXCLUSIVE breve en 6 tablas pequenas.

## Fixes aplicados en app
- `src/app/(app)/presupuesto/page.tsx` (M-2): 3 consultas acotadas en vez de la vista completa.
- `src/app/(app)/presupuesto/actions.ts` (M-2 + I-1): congelado con `count: 'exact'` y aborto si la respuesta viene cortada;
  comentario "PENDIENTE PARA FURY" reemplazado por la decision de atomicidad.

## No verificado en vivo
1. **La 0800 y el test 05 no se ejecutaron** (sin Postgres): posibles errores de sintaxis/semantica. En particular confirmar
   que `'NaN'::numeric(12,2)` se acepta en la version del proyecto (premisa de M-1, la valida el primer assert del test 05).
2. **El test 04 de la 0700 tampoco se ha ejecutado** (la 0700 esta aplicada pero no hay evidencia de que 04 pase).
3. Valor real de `max-rows` de la Data API del proyecto (Dashboard > Settings > API) y comportamiento de `count: 'exact'` sobre
   la vista `security_invoker` (coste: cuenta con RLS; con pocas filas es despreciable).
4. Que el insert de "NaN" via PostgREST llega como `NaN` numerico (probarlo en staging con un usuario de prueba, no en prod).
5. La app no se probo contra Supabase real (solo lint/tsc/vitest/build); `/presupuesto` con las nuevas consultas queda por
   verificar con sesion real.

## Resultados de verificacion (reales, 2026-12-01)
- `npm run lint`: exit 0, sin errores ni warnings.
- `npx tsc --noEmit`: exit 0.
- `npm test`: 10 archivos / 123 pruebas, todas pasan. (Pruebas SQL no ejecutadas.)
- `npm run build`: OK (13 paginas, `/presupuesto` dinamica).
- `npm audit`: **1 critica** (`cross-spawn` 7.0.6 via eslint, dev) => L-2, no corregida a proposito.

## Decisiones para el usuario
1. Aprobar y aplicar la 0800 (pegar el archivo en el SQL Editor tras el diagnostico) y correr `tests/05` en staging/local;
   decidir si los CHECK NaN se quedan tambien en `expenses/categories/goals/snapshots` (recomendado: si).
2. Rotar la clave secreta de Supabase que se pego en el chat.
3. `cross-spawn`: esperar ~2 semanas a que las versiones 7.1.x maduren y luego `npm audit fix` (o aceptar el riesgo dev-only).
4. Atomicidad del congelado: aceptar la decision de NO usar RPC (I-1) o, si se quiere historial exacto, planificar un historial
   de ingreso base con vigencia.
5. Producto (I-5): ingreso de un miembro en meses anteriores a su union.
