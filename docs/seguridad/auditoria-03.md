# Auditoria de seguridad 03 - Tiempo real y perfil obligatorio

Fecha: 2026-12-02. Alcance ACOTADO: migracion 0900 (`supabase/migrations/20261201000900_realtime_and_member_profile.sql`),
`supabase/tests/05b_realtime_and_profile.test.sql`, `supabase/verify.sql` (28-33), `RealtimeProvider`, `src/lib/realtime/*`,
layout `(app)`, `/onboarding/perfil`, `src/lib/profile.ts`, `src/lib/session.ts`, `src/proxy.ts`, `joinCoupleAction`, edicion de
nombre/ingreso en Presupuesto, CSP, service worker, dependencias y secretos.
No se repiten hallazgos de `auditoria-01.md`, `auditoria-02.md` ni de `supabase/REVISION.md` seccion F (F1-F12): se citan.
Sin Postgres disponible: la parte SQL es revision por lectura (ver "No verificado en vivo").

## Resumen

| # | Severidad | Hallazgo | Estado |
|---|---|---|---|
| L-1 | Baja | Nombre reservado «Pareja»: normalizacion BD (`btrim`) distinta de la app (`trim` Unicode) y sin control al renombrar un perfil completo (Presupuesto / PostgREST) | CORREGIDO en app + migracion **1000 sin aplicar** |
| L-2 | Baja | El gate de perfil (layout) no cubria las Server Actions: un miembro pendiente podia crear gastos/ajustes | CORREGIDO en app (residual por PostgREST: decision) |
| L-3 | Baja | Spam de eventos: un insert masivo por PostgREST emite un Broadcast por fila (cuota de Realtime compartida por todas las parejas) | PENDIENTE (decision) |
| I-1 | Info | Politica `rt_couple_broadcast_select`: falla cerrado; endurecer con `messages.topic` no es necesario hoy (opinion sobre F3) | Sin cambio |
| I-2 | Info | Canales publicos con el mismo topic si "Allow public access" sigue activo en Realtime | Verificar en el panel |
| I-3 | Info | Funciones/triggers 0900, payloads, emision por clientes, grants por columna, `accept_invitation`: sin hallazgos | - |
| I-4 | Info | App: coupleId/userId, validacion de payload, XSS en avisos, bucles de redireccion, IDOR, mass assignment: sin hallazgos | - |
| I-5 | Info | CSP/SW/secretos: correctos. `npm audit` sigue con `cross-spawn` (ya en auditoria-02 L-2) | - |

No hay hallazgos Criticos ni Altos.

## Bajo

### L-1 Nombre reservado «Pareja»: normalizacion divergente y renombrado tras completar - CORREGIDO (app) + 1000 (sin aplicar)

- `supabase/migrations/20261201000900_realtime_and_member_profile.sql:57`: `lower(btrim(new.display_name)) = 'pareja'`.
  `btrim(x)` sin segundo argumento solo quita U+0020. La app (`src/lib/profile.ts`, antes `name.trim()`) quita tab, saltos,
  NBSP, U+2000-U+200A, U+3000, etc. Ninguno de los dos quitaba ancho cero (U+200B) ni normalizaba ancho completo (`Ｐａｒｅｊａ`).
- `...0900...sql:69`: el trigger solo corre `before update of profile_completed`; un perfil ya completo puede renombrarse
  a «Pareja» (lo admite REVISION F10).
- `src/lib/validation.ts` `updateIncomeSchema` (usado por `src/app/(app)/presupuesto/actions.ts:42`, update en `:109`) no
  aplicaba `isReservedName`: desde Presupuesto un miembro completo podia llamarse «Pareja» (caso reportado).

Impacto concreto: con la anon key y su propio JWT, quien entra por codigo puede completar el perfil con `'Pareja' || chr(160)`,
`'Pareja\t'` o `'Pareja' || U+200B` llamando a PostgREST directo, y cualquier miembro completo puede renombrarse a «Pareja»
desde Presupuesto. La pareja lo ve como el nombre provisional (confusion: "¿se unio o no?"). No da acceso a datos ajenos
ni rompe el aislamiento: es integridad/presentacion, por eso Baja.

Fix aplicado (app):
```ts
// src/lib/profile.ts:20 (antes: name.trim().toLowerCase() === 'pareja')
export function normalizeNameForCheck(name: string): string {
  return name.normalize('NFKC').replace(/[​-‍⁠﻿]/g, '').trim().toLowerCase();
}
// src/lib/validation.ts:64 displayNameField ahora incluye .refine(!isReservedName) -> aplica a crear pareja,
// perfil obligatorio y edicion en Presupuesto (profileSchema reutiliza el campo).
```
Fix de esquema (NUEVA, sin aplicar): `supabase/migrations/20261202001000_member_name_guard.sql`
- Misma normalizacion en SQL (NFKC + quitar ancho cero + recortar el mismo conjunto de espacios que `String.prototype.trim`
  + `lower`), inline en el guard (sin helper: el guard corre con el rol del usuario y la regla A1 no concede EXECUTE).
- El trigger pasa a `before update of profile_completed, display_name` con `WHEN` (cambia el flag o cambia el nombre): valida
  al completar y al renombrar un perfil completo. Pendientes pueden seguir con «Pareja»; filas antiguas llamadas «Pareja» (F7)
  no se bloquean salvo que cambien su nombre (en la app, Presupuesto les pedira un nombre real para guardar).
- Prueba: `supabase/tests/06_member_name_guard.test.sql`. Verify: chequeo **34** en `supabase/verify.sql` (false hasta aplicar).
- No se agrego a `apply-all.sql` (es el paquete 0100-0700 + 0900): aplicar la 1000 aparte, despues de la 0900.
- Residual aceptado: homoglifos de otro alfabeto (p. ej. `а` cirilica) no se detectan; `create_couple` en BD no rechaza «Pareja»
  para el creador (la app si).

### L-2 Gate de perfil solo en el layout: las Server Actions no pasaban por el - CORREGIDO (app)

`src/app/(app)/layout.tsx:17-19` redirige a `/onboarding/perfil` si `profile_completed = false`, pero las Server Actions
(`gastos/actions.ts`, `presupuesto/actions.ts`, `pareja/invitar/actions.ts`) llaman a `requireMembership()`, que solo exigia
sesion y pareja. Una Server Action se invoca por POST con su id sin renderizar el layout, asi que un miembro pendiente podia
crear/editar gastos, ajustes y categorias antes de poner su nombre e ingreso.

Fix (`src/lib/session.ts:61-68`): `requireMembership()` aplica `profileRedirect(profileCompleted, 'app')` y redirige al perfil.
`/onboarding/perfil` y `/onboarding` usan `getMembership()` (no `requireMembership`), asi que no hay bucle.

Residual (decision, no corregido): por PostgREST directo (anon key + JWT) un pendiente sigue pudiendo escribir, porque RLS lo
trata como miembro (`private.is_couple_member`). ¿Importa? Poco: ya es miembro legitimo (acepto un codigo de un solo uso de
la pareja); no gana acceso a nada que no tenga al completar el perfil. Exigir `profile_completed` en RLS romperia la lectura de
su propia fila (`getMembership`) y la suscripcion de tiempo real; si se quisiera, habria que hacerlo solo en las politicas de
INSERT/UPDATE/DELETE de `expenses`, `income_adjustments`, `categories`, `budget_groups`, `goals`. Recomendacion: aceptar.

### L-3 Spam de eventos de tiempo real (DoS) - PENDIENTE (decision)

`...0900...sql:319-326`: triggers `for each row`. PostgREST acepta un array en un solo POST (`/rest/v1/expenses` con miles de
filas): cada fila dispara un `realtime.send`. Efectos:
- La pareja recibe miles de mensajes; el cliente aguanta (debounce del refresh que se reinicia con cada evento,
  `RealtimeProvider.tsx:134`; maximo 3 avisos, `:60`), pero procesa cada mensaje y re-renderiza.
- Lo relevante: la cuota de mensajes/segundo de Realtime es por PROYECTO. Un miembro puede saturarla y degradar el tiempo
  real de TODAS las parejas (que caen al respaldo de refrescar al volver/reconectar). Tambien crece `realtime.messages`.
- No se pierden datos ni se filtra nada. La raiz (sin limite de escrituras por usuario) es previa; aqui solo se amplifica.

Opciones (no aplicadas, cambian el contrato de eventos y requieren prueba en vivo):
1. Triggers `for each statement` con tablas de transicion: un mensaje por sentencia y pareja (p. ej. `{op, couple_id, count}`)
   y el cliente solo refresca. Es la mas simple y elimina la amplificacion.
2. Tope por pareja dentro del trigger (contador en `private` por ventana de 1 s; si se pasa, no emitir).
3. Rate limit de escrituras en PostgREST/API gateway (fuera del alcance de la app).
Recomendacion: opcion 1 en una migracion futura, tras ver la 0900 funcionando en staging.

## Informativo

### I-1 Politica `rt_couple_broadcast_select` (opinion sobre REVISION F3)

`...0900...sql:348-352`: `extension = 'broadcast' and is_couple_member(couple_topic_id(realtime.topic()))`.
- Falla cerrado: `couple_topic_id` exige `^couple:<uuid en minusculas>$` (anclado); cualquier otra forma, mayusculas o NULL dan
  NULL, `is_couple_member(NULL)` = false. El cliente usa el mismo formato (`coupleTopic`, en minusculas).
- Fuera de Realtime, `realtime.topic()` es NULL (no hay setting) => deniega. PostgREST no permite fijar GUC arbitrarios ni expone
  `set_config`, y el schema `realtime` no esta en "Exposed schemas" por defecto.
- Por eso comparar `realtime.messages.topic = realtime.topic()` no cierra ningun camino explotable hoy. Solo seria defensa si
  alguien expone el schema `realtime` o anade una RPC que fije `realtime.topic`. Mantener F3 como esta (endurecer en una 0901
  solo despues de comprobar en staging que la suscripcion sigue funcionando).
- Sin politica INSERT: los clientes no pueden emitir ni suplantar eventos en canales privados (F4).

### I-2 Canales publicos con el mismo topic

Si "Allow public access" sigue activo en Realtime, un cliente podria unirse al canal PUBLICO `couple:<uuid>` y emitir.
Segun Supabase, los canales privados y publicos estan separados, y el atacante necesitaria el uuid de la pareja (solo lo conocen
sus miembros). Aun en el peor caso, el cliente valida forma y `couple_id` (`src/lib/realtime/events.ts`) y el payload nunca se
usa para totales: solo un aviso falso de <= 40 caracteres por campo y un refresh. Recomendacion: desactivar "Allow public
access" en Realtime > Settings (ya listado en REVISION, "sospechas").

### I-3 Esquema 0900 revisado sin hallazgos nuevos
- SECURITY DEFINER `rt_*`: `search_path = ''`, nombres calificados, sin EXECUTE para nadie (A1), errores capturados (F6).
  `guard_member_profile` no es DEFINER. `couple_topic_id` solo `authenticated` (lo necesita la politica).
- Payloads: claves exactas sin `note`, `created_by`, `spent_on`, ingreso base ni `code_hash` (F5). El topic sale de la fila
  (`couple_id`), no del cliente: no hay fuga entre parejas por esta via. `actor_name` se lee solo dentro de la misma pareja.
- Grants por columna: el unico nuevo es `update (profile_completed)`; `couple_id`, `user_id`, `joined_at` sin UPDATE y la
  politica `couple_members_update` limita a la fila propia (05b seccion 3).
- `accept_invitation`: identica a 0600 salvo `profile_completed = false` (NULL en fallos, `too_many_attempts`, 5 fallos/15 min
  con advisory lock, consumo atomico de `used_at`, trigger de maximo 2). Confirmado por lectura contra 0600.
- Backfill: ya cubierto en REVISION F7 (filas antiguas «Pareja» quedan completas). La 1000 no lo cambia.

### I-4 App sin hallazgos nuevos
- `coupleId`/`userId` del `RealtimeProvider` salen de `requireMembership()` en el layout de servidor; `joinCoupleAction` no
  recibe ids del cliente (el couple sale de la RPC) y redirige a `/onboarding/perfil`.
- `completeProfileAction`: solo `displayName` e `income` del formulario (zod descarta el resto), `user_id` de `getUser()`,
  columnas fijas en el update, 0 filas => error. Sin mass assignment ni IDOR.
- Avisos: `realtimeMessage` arma texto plano y React lo escapa (`<p>{text}</p>`); no hay `dangerouslySetInnerHTML` salvo
  `ThemeScript` (estatico). Recorte a 40 caracteres por campo.
- Bucles: `(app)` pendiente -> `/onboarding/perfil`; perfil completo -> `/`; `/onboarding` con pareja -> `/`. Ninguna ruta
  redirige a si misma. `src/proxy.ts` exige sesion en todo salvo rutas publicas.

### I-5 Configuracion, dependencias y secretos
- CSP construida en `next.config.ts`: `connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co` (comprobado en
  `.next/routes-manifest.json` tras `npm run build`). `NEXT_PUBLIC_SUPABASE_URL` debe existir EN EL BUILD: si falta, la CSP
  queda en `'self'` y la app no puede hablar con Supabase (falla cerrado, no inseguro). Sugerencia: verificarla en el CI.
- `public/sw.js` ignora otros origenes (`url.origin !== self.location.origin`) y un service worker no puede interceptar
  WebSocket: el canal Realtime no pasa por el SW.
- Secretos: busqueda de `sb_secret_...`, JWT (`eyJ...`), `service_role` con valor y tokens largos en el arbol (incluidos no
  versionados, sin node_modules/.next) y en `git log --all -p`: 0 claves (solo menciones en texto/regex). `.env.local` ignorado
  (`git check-ignore` -> `.gitignore:18`), solo `.env.example` versionado, con placeholders.
- `npm audit`: 1 critica, `cross-spawn` 7.0.6 (ya documentada en auditoria-02 L-2; sigue pendiente de `npm audit fix`).

## Migracion nueva (NO aplicada)
- `supabase/migrations/20261202001000_member_name_guard.sql` (L-1). Aplicar despues de la 0900; idempotente; sin cambios de datos.
- Prueba: `supabase/tests/06_member_name_guard.test.sql`. `supabase/verify.sql` chequeo 34.
- DOWN: reaplicar la seccion 1 (guard + trigger) de la 0900.

## Fixes aplicados en app
- `src/lib/profile.ts`: `normalizeNameForCheck` (NFKC, ancho cero, trim Unicode, minusculas) usado por `isReservedName`.
- `src/lib/validation.ts`: `displayNameField` rechaza «Pareja» (crear pareja, perfil, Presupuesto); `profileSchema` lo reutiliza.
- `src/lib/session.ts`: `requireMembership()` exige perfil completo (cubre Server Actions).
- Tests: `src/lib/profile.test.ts` (variantes invisibles), `src/lib/validation.test.ts` (Presupuesto y crear pareja).

## No verificado en vivo
- Ninguna migracion ni prueba SQL se ejecuto (no hay Postgres): ni la 0900 ni la 1000, ni `05b`/`06`, ni `verify.sql`.
  Tampoco se verifico que 0100-0700/0900 esten aplicadas ni si la 0800 lo esta.
- Sintaxis y comportamiento de la 1000: escapes `\uXXXX` y `\t\v...` dentro de corchetes en ARE, `normalize(..., NFKC)`
  (requiere BD UTF8), `pg_get_triggerdef` con `UPDATE OF profile_completed, display_name` (formato usado por test/verify).
- Como Realtime evalua la politica al suscribir (fila de prueba) y si comparar `messages.topic` la romperia (I-1/F3).
- Que canales publicos y privados con el mismo topic esten aislados y el estado de "Allow public access" (I-2).
- Cuotas reales de Realtime del plan y efecto del spam (L-3).
- Que `redirect()` dentro de las Server Actions de gastos (invocadas por fetch, no por formulario) navegue al perfil en el
  navegador: comportamiento documentado de Next.js, no probado en vivo (solo build).

## Resultados de verificacion (reales, 2026-12-02)
- `npm run lint`: OK (sin errores ni warnings).
- `npx tsc --noEmit`: OK (exit 0).
- `npm test`: 14 archivos, 168 tests, todos OK.
- `npm run build`: OK (exit 0), 14 rutas, CSP con `wss://` del host de Supabase.
- `npm audit`: 1 vulnerabilidad critica (`cross-spawn` 7.0.0-7.0.6, GHSA-ghv9-86vm-4v8m), fix disponible con `npm audit fix`.

## Decisiones para el usuario
1. Aplicar la 1000 (despues de la 0900) en staging, correr `06_member_name_guard.test.sql` y `verify.sql` (34).
2. L-2 residual: aceptar que un pendiente pueda escribir por PostgREST directo (recomendado) o restringir solo las politicas de
   escritura.
3. L-3: decidir si se pasa a triggers por sentencia (recomendado) en una migracion futura.
4. Desactivar "Allow public access" en Realtime (I-2) y confirmar que `realtime` no esta en "Exposed schemas".
5. `npm audit fix` para `cross-spawn` (pendiente desde auditoria-02).
