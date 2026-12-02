# Auditoria de seguridad 05 - Salir de la pareja (soft-leave, migracion 1100)

Fecha: 2026-12-02. Alcance acotado: `supabase/migrations/20261202001100_leave_couple.sql`, `tests/07_leave_couple.test.sql`,
`verify.sql` (35-40), `REVISION.md` G, y en la app `ajustes/*`, `lib/leave-couple.ts`, `lib/income-freeze.ts`, `lib/session.ts`,
`lib/profile.ts`, `lib/realtime/*`, `RealtimeProvider`, `onboarding/**`, `gastos/actions.ts`, logout/cookies, redirects.
Metodo: lectura (sin Supabase real: nada de SQL se ejecuto) + `lint`/`tsc`/`vitest`/`npm audit` en el repo y `next build` en una
copia en el scratchpad. No se repiten hallazgos de auditoria-01..04 ni las filas de REVISION G salvo para reevaluar su severidad
(lo pidio la mision: G7, G8, G10).

## Resumen

Sin hallazgos **criticos, altos ni medios**. El corte de acceso del que sale es correcto en toda la superficie revisada.

| # | Sev. | Hallazgo | Estado |
|---|---|---|---|
| L-1 | Baja | G10: por PostgREST directo un miembro activo puede crear un gasto (o cambiar el pagador) a nombre de quien ya salio | Migracion **1200 NUEVA, sin aplicar** + mensaje en la app |
| L-2 | Baja | Perfil pendiente sin boton de salir: para irse habia que escribir nombre e ingreso visibles para el otro | CORREGIDO (app) |
| L-3 | Baja | G8: un cliente malicioso que ya salio puede mantener abierto su canal y recibir eventos hasta que caduque su JWT | Decision (config Auth); cliente legitimo ya mitigado |
| I-1 | Info | G7: quien se queda lee base e ingresos del que salio. Reevaluado: no expone NADA nuevo | Sin fix (recomendado) |
| I-2 | Info | Concurrencia leave/accept/invite, indice parcial, guard, reactivacion: sin hallazgos nuevos | - |
| I-3 | Info | Otra pestana/dispositivo del que salio: degrada bien (redirect); aviso de error generico fugaz | Cosmetico |
| I-4 | Info | Funcional (fuera de seguridad): la reactivacion borra el historial de ausencia en la vista de ingresos | Producto |
| I-5 | Info | Secretos y dependencias | OK (cross-spawn = auditoria-02 L-2, ya conocido) |

## Bajo

### L-1 Pagador = exmiembro por PostgREST directo (REVISION G10) - MIGRACION 1200 (sin aplicar)
- Donde: FK compuesta `expenses (couple_id, paid_by) -> couple_members (couple_id, user_id)` (`M/0200:111-112`); politicas
  `expenses_insert`/`expenses_update` (`M/0300:118-122`) solo exigen `is_couple_member(couple_id)`. La fila del que sale se conserva
  (`M/1100:353-355`), asi que la FK la acepta. La app SI lo impide (`src/app/(app)/gastos/actions.ts:65-76` y `:117-138`, `isAllowedPayer`
  con `members` = solo activos).
- Impacto concreto: el que se queda (unico con acceso) puede, con su propio JWT y `POST /rest/v1/expenses`, registrar gastos nuevos
  "pagados" por quien salio o reasignarle gastos existentes. Falsea el reparto "quien pago" de SU propia pareja. **No** cruza parejas
  (la FK compuesta ya da `foreign_key_violation` con un `paid_by` ajeno, T/02), no da acceso a nadie y el exmiembro no lo ve.
  Por eso es Baja: es integridad de datos propios, no control de acceso.
- Fix (esquema, NUEVA, sin aplicar): `supabase/migrations/20261202001200_expense_payer_active.sql` (+ `apply-1200.sql` identico,
  `cmp` OK). Trigger `BEFORE INSERT OR UPDATE OF paid_by` en `expenses`, funcion `private.enforce_expense_payer_active()`
  SECURITY **INVOKER**, `search_path=''`, sin EXECUTE para clientes. Lanza `payer_not_active` (23514) solo si el pagador tiene fila en
  ESA pareja con `left_at` no nulo. Diseno para no romper contratos: un UPDATE que conserva el mismo `paid_by` pasa (la app reenvia
  `paid_by` siempre al editar); pagador de otra pareja sigue siendo `foreign_key_violation`; un no-miembro no ve la fila (RLS) y sigue
  recibiendo 42501 de la politica (T/02 y T/07 lineas 180-182 intactos).
  ```sql
  if tg_op = 'UPDATE' and new.paid_by is not distinct from old.paid_by then return new; end if;
  if exists (select 1 from public.couple_members m
              where m.couple_id = new.couple_id and m.user_id = new.paid_by and m.left_at is not null) then
    raise exception 'payer_not_active' using errcode = 'check_violation', ...;
  ```
  Prueba: `supabase/tests/08_expense_payer_active.test.sql` (catalogo, insert/update rechazados, edicion conservando pagador,
  reasignar a activo, FK/RLS previos intactos, reingreso, escritura como duenio). `verify.sql` chequeo **41** (false hasta aplicarla).
  README de supabase actualizado (fila 12).
- Fix (app, aplicado): `src/lib/errors.ts:55-60` traduce `payer_not_active` a "Esa persona ya no está en la pareja. Elige quién pagó."
  (carrera: la otra persona sale entre la validacion de la accion y el insert). Tests en `src/lib/errors.test.ts`.

### L-2 Perfil pendiente sin salida (forzado a revelar nombre/ingreso para irse) - CORREGIDO
- Donde: `src/app/onboarding/perfil/page.tsx` (antes solo formulario + cerrar sesion). `leave_couple()` permite salir con
  `profile_completed = false` (`M/1100:327`, T/07 seccion 6) y `leaveCoupleAction` no exige perfil (`ajustes/actions.ts:21-23`), pero
  el unico boton estaba en `/ajustes`, detras del gate de perfil completo.
- Impacto: no habia bloqueo duro (se podia completar con un nombre cualquiera e ingreso 0 y luego salir), pero quien entro con un
  codigo equivocado o enganado tenia que escribir un nombre e ingreso que la otra persona ve al instante (evento
  `member_profile_completed` con `display_name`) solo para poder irse; sin hacerlo quedaba ocupando un lugar y sin poder crear/unirse
  a otra pareja (`already_in_couple`).
- Fix: `src/app/onboarding/perfil/page.tsx:8,59-65` anade una seccion "¿Te uniste por error?" con el mismo `LeaveCoupleButton`
  (confirmacion SweetAlert2, misma Server Action, identidad solo por sesion). Sin cambios de BD.

### L-3 Canal Realtime ya abierto de quien salio (REVISION G8) - DECISION (configuracion)
- Donde: politica `rt_couple_broadcast_select` (`M/0900:347-353`) usa `is_couple_member` (solo activos tras 1100). Segun la
  documentacion de Supabase Realtime Authorization, la politica se evalua al unirse al canal y el resultado se mantiene durante la
  conexion; se reevalua cuando el cliente envia un token nuevo (`setAuth`/refresh) y el canal se cierra al caducar el JWT. **No** se
  reevalua por mensaje (no verificado en vivo).
- Cliente legitimo: ya mitigado. Esta pestana: `LeaveCoupleButton.tsx:42-47` hace `removeAllChannels()` sobre el cliente singleton
  (`lib/supabase/client.ts:5-13`, el mismo que usa `RealtimeProvider`) ANTES de llamar a la accion, y lo rehace si falla. Otras
  pestanas/dispositivos: reciben su propio `member_left` (el trigger lo emite despues de fijar `left_at`, pero el canal ya estaba
  autorizado) y `RealtimeProvider.tsx:139-145` (`isSelfLeave`) cierra el canal y navega a `/onboarding?salio=1`. Si estaban sin red o
  en segundo plano, al volver `refresh` -> el layout redirige (getMembership = null) y el canal no se puede volver a unir (RLS).
- Riesgo residual real: solo un cliente **modificado** del que salio (que ignore `member_left` y no refresque el token) puede seguir
  recibiendo `expense`/`income_adjustment` (monto, nombre de categoria, nombre del actor, etiqueta de ajuste; nunca notas, fechas ni
  ingresos base) durante lo que le quede de JWT: como maximo `JWT expiry` del proyecto (3600 s por defecto). Sin escritura: toda
  escritura pasa por RLS y falla al instante. Es Baja: la persona veia esos mismos datos minutos antes.
- Nada util que hacer en la BD (la cache es del servidor Realtime). Opcion de configuracion (decision): bajar
  Auth > JWT expiry (p. ej. 900-1800 s) acota la ventana; coste: mas refrescos de token. No se cambio nada.

## Informativo

### I-1 G7 reevaluado: lectura del ingreso del que salio - sin fix
`couple_members_select` (`M/0300:87-88`) e `income_adjustments_select` (`M/0700:160-161`) dejan a quien se queda leer la fila y los
ajustes del que salio. Pero tras salir, el exmiembro **no puede escribir** en esa pareja (UPDATE de `couple_members` exige
`user_id = auth.uid() AND is_couple_member` -> falso para su fila vieja, T/07:187-188; INSERT/UPDATE de ajustes exige miembro activo),
y si entra a otra pareja tiene una fila NUEVA (otra `couple_id`) que la anterior no ve (T/07:291). Es decir: lo legible es exactamente
lo que ambos compartian el dia de la salida; no hay fuga de informacion futura. La app ademas minimiza: `gastos/page.tsx:69-77` solo
manda al cliente `userId`/`name` de los exmiembros. Recomendacion: **no** tocar (quitar el SELECT de tabla romperia `select('*')` y
poner el ingreso a 0 reescribiria meses pasados, E3). Si el producto quiere "olvido", es el caso C (borrado) futuro.

### I-2 Esquema 1100 revisado sin hallazgos nuevos
- `leave_couple()` (`M/1100:331-364`): DEFINER, `search_path=''`, sin parametros (identidad = `auth.uid()`), revoke public/anon +
  grant authenticated. Doble clic/2 pestanas: la segunda espera el `FOR UPDATE` de `couples` y el UPDATE re-evalua `left_at is null`
  -> `not_in_couple`, que la app trata como exito (`lib/leave-couple.ts:39-45`).
- `is_couple_member` solo activos: revisadas TODAS las politicas (0300, 0700, realtime 0900), vistas (`security_invoker`) y RPC
  (`create_couple`, `create_invitation`, `accept_invitation`, `leave_couple`). Ningun camino sigue contando a quien salio. Las
  funciones DEFINER que leen `couple_members` sin filtrar `left_at` (`rt_expense_changed`/`rt_income_adjustment_changed`,
  `M/0900:238-239,269-270`; `rt_member_changed` INSERT, `:295-296`) solo resuelven el NOMBRE del actor o deciden si emitir: no dan
  acceso. Payload de `member_left`/`member_joined(UPDATE)`: `{op, couple_id, user_id, display_name}`, topic fijado por la fila
  (sin fuga entre parejas; T/07:213-222).
- Guard de perfil (`M/1100:111-113`): la salida temprana exige `left_at` NOT NULL -> NULL. Un cliente no puede provocarla:
  `authenticated` solo tiene UPDATE en `display_name, monthly_income, profile_completed` (`M/0300:33`, `M/0900:77`), sin INSERT (no hay
  upsert por PostgREST), y la politica de UPDATE no le deja tocar su fila vieja (verify 35, T/07:427-434). Reactivarse sin
  invitacion: imposible (solo `accept_invitation` con un codigo vigente que solo un miembro ACTIVO puede generar; los pendientes se
  borran al salir).
- Carrera `accept_invitation` vs `leave_couple` con un codigo vigente (pareja con 1 activo): (a) leave confirma primero -> la fila
  de la invitacion ya no existe, el UPDATE del accept afecta 0 filas -> NULL uniforme y cuenta como intento fallido; (b) accept
  confirma primero -> entra y el que sale se va: queda el nuevo como unico activo (legitimo: lo invito); (c) se cruzan -> 40P01 y una
  aborta (clase A4/G5, ya conocida). En ningun orden alguien entra a una pareja huerfana.
- Indice unico parcial + advisory lock por usuario: no puede haber dos filas activas del mismo usuario aunque se crucen
  `create_couple`/`accept_invitation`. Trigger max 2 cubre la reactivacion (`update of left_at`). `accept_invitation`: firma,
  NULL uniforme y limite de 5 fallos / 15 min intactos.
- `v_member_monthly_income` sigue `security_invoker`; el exmiembro no ve nada (T/07:174-178).

### I-3 El que sale con otra pestana/dispositivo abierto
Server Actions: `requireMembership()` -> `getMembership()` = null -> `redirect('/onboarding')` (`lib/session.ts:72-79`). Lecturas: RLS
devuelve 0 filas. En `NewExpenseForm.tsx:145-155` y `EditExpenseSheet.tsx:60-64` el `catch` generico atrapa el error NEXT_REDIRECT y
pinta "No se pudo guardar..." un instante, pero el router de Next igual navega (verificado en
`next/dist/.../server-action-reducer.js:236-258`: rechaza la promesa Y completa la navegacion). Cosmetico, sin fix.
`?salio=1`: clave fija, nunca se refleja (`lib/leave-couple.ts:16-18`). Cookies de invitacion borradas en salida y logout
(`ajustes/actions.ts:30-32`, `(auth)/actions.ts:93-95`) con el mismo `path: '/'` con que se crean. CSRF: Server Action con chequeo
Origin/Host de Next (sin `allowedOrigins` extra en `next.config.ts`). Sin IDOR ni mass assignment: `leaveCoupleAction` no recibe datos.

### I-4 (fuera de seguridad) Meses de ausencia tras un reingreso
La reactivacion pone `left_at = NULL` (`M/1100:301-305`): la vista vuelve a contar el ingreso base del que reingresa tambien en los
meses en que estuvo fuera (y se pierde la fecha de la salida anterior). Es calculo/producto, no acceso; se anota para quien mantenga
G11.

### I-5 Secretos y dependencias
- `.env.local` ignorado (`git check-ignore`: `.gitignore:18 .env*.local`); nunca commiteado (`git log --all -- .env.local .env` vacio).
  Contiene solo `NEXT_PUBLIC_SUPABASE_URL`, la clave publishable (`sb_publishable_...`) y `NEXT_PUBLIC_SITE_URL`; sin `sb_secret_` ni
  service_role.
- Arbol (versionado + no ignorado) y `git log --all -p` (1 commit): 0 coincidencias de `sb_secret_…`, `sb_publishable_…`, JWT `eyJ…\.…`,
  `sk_live_`, `AKIA…`. Las unicas cadenas base64 de 80+ caracteres del historial son `integrity` de `package-lock.json`. Las menciones
  de `service_role`/`eyJhbGciO` en docs son texto/regex, no claves. No se imprimio ningun valor.
- `npm audit`: 1 critica, `cross-spawn` 7.0.6 via `eslint` (dev) = auditoria-02 L-2, ya documentada. `npm audit --omit=dev`: 0.

## Fixes aplicados (archivos)
- `src/app/onboarding/perfil/page.tsx` (L-2): seccion "¿Te uniste por error?" con `LeaveCoupleButton`.
- `src/lib/errors.ts` + `src/lib/errors.test.ts` (L-1): mensaje para `payer_not_active`.
- Esquema (NUEVO, NO aplicado): `supabase/migrations/20261202001200_expense_payer_active.sql`, `supabase/apply-1200.sql`,
  `supabase/tests/08_expense_payer_active.test.sql`, `supabase/verify.sql` (chequeo 41 + nota de cabecera), `supabase/README.md` (fila 12).
- Migraciones 0100-1100: sin tocar.

## No verificado en vivo
- Toda la parte SQL (1200, T/08, verify 41) esta escrita sin Postgres: sintaxis, mensajes de error y orden "trigger BEFORE antes que
  WITH CHECK de RLS" (por eso el trigger solo lanza cuando quien escribe ve la fila) solo se confirman ejecutando T/02, T/07 y T/08.
- Comportamiento real de Realtime: que la autorizacion se cachee por conexion, se reevalue con `setAuth`/refresh y cierre el canal al
  caducar el JWT (L-3). Que `member_left` llegue al propio canal del que sale antes de que Realtime lo cierre.
- Flujos de UI con sesion real: salir desde `/ajustes` y desde `/onboarding/perfil`, otra pestana abierta, reingreso con prellenado.
  No hay Supabase de prueba; solo se valido por lectura, tipos, lint, tests unitarios y build.

## Resultados de verificacion (reales, 2026-12-02)
Con los fixes ya aplicados:
- `npm run lint`: exit 0, sin avisos. `npx tsc --noEmit`: exit 0.
- `npm test` (vitest 5.1.2): 16 archivos, 237 tests, todos OK (incluye los 2 nuevos de `errors.test.ts`).
- `npm audit`: 1 critica (`cross-spawn` via eslint, dev; auditoria-02 L-2). `npm audit --omit=dev`: 0.
- `next build` (Next 16.4.6, Turbopack) en una copia del repo en el scratchpad (sin `.git`, sin `.env.local`, sin `.next`; `npm ci`):
  compilado OK, TypeScript OK, 17 paginas, `/onboarding/perfil` dinamica; exit 0. Copia borrada despues. El `next dev` (:3000), el
  posible `next start` (:3123) y el `.next` del repo no se tocaron.
- SQL: nada ejecutado (sin BD).

## Decisiones para el usuario
1. Aplicar la **1200** (L-1) en staging: `apply-1200.sql` -> `tests/02`, `tests/07`, `tests/08` -> `verify.sql` (41 = true).
2. L-3: decidir si se baja el JWT expiry de Auth para acotar la ventana de un cliente malicioso que ya salio.
3. I-1/G7: confirmar que se acepta (recomendado) que quien se queda conserve la lectura de lo que ya compartian.
