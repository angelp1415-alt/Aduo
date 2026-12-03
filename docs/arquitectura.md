# Arquitectura · Pareja (PWA)

Next.js 16 (App Router, TypeScript estricto) + Tailwind 3.4 + Supabase (`@supabase/ssr`). Desplegable en Vercel.
Diseño: `docs/diseno/*`. Esquema: `supabase/migrations/*` (fuente de verdad).

## Puesta en marcha

```bash
npm install
cp .env.example .env.local   # NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY (nunca service_role)
npm run dev                  # http://localhost:3000
npm run lint && npm run typecheck && npm test && npm run build
```

Sin `.env.local` la app compila y sirve las páginas públicas; login/registro muestran el aviso "no está conectada a Supabase".
En Supabase Auth → URL Configuration: agregar `https://<dominio>/auth/callback` (y `http://localhost:3000/auth/callback`) a Redirect URLs.

## Estructura

```
src/
  proxy.ts                      # Next 16 "proxy" (antes middleware): refresca sesión y protege rutas
  app/
    layout.tsx                  # <html lang="es-DO">, Nunito, metadata PWA/iOS, theme-color, ThemeScript, registro SW
    globals.css                 # tokens light/dark (tripletes RGB) + clases de componentes + tema SweetAlert2/Tom Select
    (auth)/                     # login, registro (públicas) + actions.ts (login/signup/logout)
    (auth)/unirse/              # invitación por enlace: [codigo]/route.ts (GET, guarda cookie y redirige) + page.tsx (registro/login o confirmación) + actions.ts (Sí, unirme / No, ahora no)
    auth/callback/route.ts      # confirmación de correo (PKCE ?code= y ?token_hash=&type=signup; otros tipos rechazados: auditoria-04 M-1)
    onboarding/                 # crear pareja (create_couple) o unirse (accept_invitation); enlace/route.ts = unión (exige cookies de invitación e intención)
    (app)/                      # TODO lo autenticado y con pareja; layout = requireMembership() + AppShell
      page.tsx                  # Dashboard: heroe de sobrante proyectado, alertas, tarjetas por grupo, tip (+ AlertList.tsx)
      gastos/                   # page (listado mensual + filtros), ExpenseList/EditExpenseSheet, actions.ts (crear/editar/borrar)
      gastos/nuevo/             # Agregar gasto: page + NewExpenseForm (teclado propio, chips, toast Deshacer)
      metas/page.tsx            # Metas              (PLACEHOLDER)
      presupuesto/              # Presupuesto completo (page server + BudgetView/Sheets cliente + actions);
                                # IncomeSection (Ingresos del mes), IncomeSheet (ingreso base), AdjustmentSheet (ajustes)
      pareja/invitar/           # genera y muestra el código UNA vez (create_invitation)
      ajustes/                  # Ajustes (1100): "Tu pareja" + "Fondo común y reparto" (1300: FinanceSettingsForm) + "Zona de cuidado" (Salir de la pareja): page, LeaveCoupleButton, actions.ts
      BalanceCard.tsx           # Dashboard (1300): tarjeta "Balance del mes" (solo modo != off y 2 miembros)
    instalar/                   # guía PWA iOS/Android + selector de tema (pública, con AppShell)
  components/
    layout/  AppShell, BottomNav (4 destinos + FAB), PageHeader/PageMain, LogoutButton
    ui/      Field/FormError, SubmitButton, Sheet (<dialog>), Select (Tom Select), Money, ProgressBar,
             StatusBadge, CategoryIcon, Toggle (interruptor role=switch)
    theme/   ThemeScript (anti-parpadeo), ThemeToggle (Sistema/Claro/Oscuro)
    pwa/     ServiceWorkerRegister
  lib/
    budget.ts      # lógica pura de totales/prorrateo/estado (testeada)  ← reutilizar en el dashboard
    income.ts      # ingreso efectivo por persona y mes, meses a congelar, copiar ajustes, historial (testeada)
    finance.ts     # 1300: fondo común (aporte %), disponible, reparto de gastos compartidos y balance; aritmética ENTERA con BigInt (testeada)
    finance-data.ts # 1300: lecturas de couple_finance_settings y v_monthly_shared_paid + loadSplitForMonth (server-only)
    money.ts       # centavos enteros; makeMoneyFormat(currency, locale) -> MoneyFormat inmutable (format/ariaLabel/input/parse)
    currency.ts    # 1500: monedas admitidas, sugerencias por región/zona, validación de zona IANA, Accept-Language -> locale, defaults defensivos
    money-server.ts # 1500 (server-only): getRequestLocale / getMoneySettings / getMoneyFormat (sesión + Accept-Language)
    validation.ts  # esquemas zod compartidos cliente/servidor
    errors.ts      # mensajes en español para errores RPC/Auth/SQLSTATE (nunca mostrar el error crudo)
    session.ts     # getUser / getMembership / requireMembership (cacheados por request); members = ACTIVOS, formerMembers = quienes salieron
    leave-couple.ts  # lógica pura de salir de la pareja: decisión del resultado de la RPC, destino y aviso, texto de confirmación (testeada)
    income-freeze.ts # congelar meses pasados antes de cambiar el ingreso base (Presupuesto y perfil de reingreso)
    dialogs.ts     # appConfirm / appAlert / appToast (SweetAlert2; nunca alert/confirm nativos)
    icons.ts       # iconos Lucide por grupo/categoría (docs/diseno/03-iconos.md)
    routes.ts      # rutas públicas + safeNextPath (anti open-redirect)
    supabase/      # client.ts (browser), server.ts, proxy.ts, env.ts, database.types.ts
public/  manifest.webmanifest, icons/, sw.js, offline.html
```

## Convenciones

- **Dinero**: siempre centavos enteros (`Cents`) en la app. Leer con `toCents(row.amount)`, escribir con `fromCents()`. Mostrar con `<Money cents>` (cliente, usa `useMoney()`; aria-label "N pesos dominicanos" o el nombre de la moneda de la pareja). Server Components: `await getMoneyFormat()`. Ver "Moneda y zona horaria (migración 1500)".
- **Totales**: `computeBudget()` replica `categories.monthly_amount` (anual = round(/12, 2)) y las vistas `v_monthly_*`. Estados: `<80%` ok, `80–99%` warn, `>=100%` over (`usageStatus`, comparación exacta).
- **Fecha del gasto**: `todayIn(couple.timeZone)` (`lib/dates.ts`) calcula "hoy" en la zona de la PAREJA (1500); la app envia `spent_on` SIEMPRE explicito (el default `current_date` de la BD es UTC y a las 8 pm de Santo Domingo ya seria "manana"). El servidor rechaza fechas futuras (segun hoy en la zona de la pareja).
- **Estados de uso (Dashboard)**: `dashboardStatus()` en `lib/budget.ts`: `<80%` En orden; `80%..<100%` Cerca del limite; **exactamente 100% = Pagado/Aportado** (plan cumplido, no es exceso); **solo >100% = Excedido**. Comparacion exacta en centavos. `usageStatus()` (Presupuesto) conserva `>=100%` = excedido: ver "Pendiente para Fury".
- **Sobrante proyectado**: `projectedSurplusCents()` = ingreso - suma por categoria de `max(planeado, real)`.
- **Mes**: `currentMonth(couple.timeZone)` usa la zona de la pareja (Vercel corre en UTC). No hay zona fija en ningún cálculo. Rango de gastos: `monthRange()` → `[start, end)` sobre `spent_on`.
- **Datos**: Server Components leen con `requireMembership()` (devuelve `supabase`, `user`, `coupleId`, `members`). Mutaciones con Server Actions en `actions.ts` junto a la ruta: validan con zod, filtran por `couple_id` de la sesión (además de RLS), mapean errores con `lib/errors`, y `revalidatePath('/', 'layout')`.
- **Formularios**: `useActionState` + `ActionState<K>` (`lib/action-state.ts`), `<Field>` (label visible, `aria-invalid`, `aria-describedby`), `<SubmitButton>` (deshabilitado + "Guardando..."). `noValidate` + validación zod en cliente opcional y SIEMPRE en servidor.
- **UI**: solo `lucide-react` (sin emojis), `aria-hidden` en iconos decorativos, botones solo-icono con `aria-label`. Diálogos con `lib/dialogs` (si hay un `<Sheet>` abierto, SweetAlert2 se monta dentro del `<dialog>` para quedar encima). Selects con `<Select>` (Tom Select). Zonas táctiles ≥44px (`icon-btn`, `btn-sm`, `min-h-tap`).
- **Estilos**: utilidades Tailwind sobre tokens (`bg-surface`, `text-muted`, `text-accent`, `bg-ok-soft`…) y clases de `globals.css` (`card`, `btn btn-primary|secondary|ghost`, `input`, `label`, `seg`, `badge-*`, `bar`, `icon-box`, `sticky-cta`). No hardcodear colores hex.
- **Seguridad**: solo anon key en cliente; identidad por `auth.uid()` en BD; nunca confiar en `couple_id`/`user_id` del cliente; `safeNextPath` para `?next=`; el código de invitación no se loguea ni se pone en URL (el enlace `/unirse/<codigo>` lo guarda en cookie y redirige a `/unirse`).

## Todo en cero e ingresos por mes (migración 0700)

- **Cero por defecto**: la plantilla (3 grupos, 14 categorías) nace con TODOS los montos en 0; `create_couple` ya no inventa nombres (`invalid_name`). Onboarding: nombre de la pareja y nombre propio vacíos y obligatorios; ingreso vacío = 0. La app no trae cifras de ejemplo (los tests usan fixtures explícitos). Nombre del grupo hijo: `Hijo(a)`.
- **Monto 0 válido** en categorías (`categorySchema`: vacío = 0). En gastos sigue siendo > 0. Negativos y más de 2 decimales se rechazan.
- **Sin plan**: `pct_used` NULL / plan 0 => `usagePct` devuelve `null` y el estado es `'noplan'` ("Sin plan"). `ProgressBar` no se dibuja sin plan; un gasto sin plan se rotula "Gasto sin plan" (no 0%, no "Excedido"), sin división por cero ni NaN. Los gastos sin plan no generan alertas de exceso.
- **Estados vacíos guiados** (Dashboard): ingresos en 0 => "Empieza agregando tus ingresos" (enlace a Presupuesto > Ingresos); luego plan en 0 => "Define tu presupuesto"; luego sin gastos => "Agregar el primer gasto". Presupuesto: tarjeta "Define tu presupuesto" mientras el plan total es 0.
- **Ingreso efectivo** = `max(0, (reemplazar ?? base) + sumar − restar)` por persona y mes. Dashboard y Presupuesto lo leen de `v_member_monthly_income` (`incomesForMonth` en `lib/income.ts`); si la vista no trae fila para ese mes (mes sin gastos ni ajustes que no es el actual) se usa el base vigente. Ya no se usa `couple_members.monthly_income` directamente para los totales.
- **Ajustes** (`income_adjustments`): sección "Ingresos de <mes>" en `/presupuesto` (no hay ruta nueva; la barra inferior no cambia). Cada quien crea/edita/borra solo los suyos (el `member_id` sale de la sesión, filtro `couple_id` + `member_id` además de RLS); lo de la pareja es solo lectura. "Copiar ajustes del mes anterior" omite repetidos y un segundo "reemplazar". Meses pasados (antes del mes actual en hora de RD) se pueden editar con aviso SweetAlert2. Un solo "reemplazar" por persona y mes: el choque con el índice único (23505) muestra un mensaje claro.
- **Cambiar el ingreso base propio** (`updateMyIncomeAction`): por cada mes pasado de la vista, de esa persona y sin "reemplazar", se inserta primero un ajuste "reemplazar" = base anterior con nombre "Ingreso base anterior" y solo después se actualiza el base (así los meses pasados no cambian). La hoja muestra antes un aviso SweetAlert2. Si la inserción falla NO se actualiza el base.

## Perfil obligatorio de quien se une (migración 0900, `profile_completed`)

- **Flujo**: el creador pone su nombre e ingreso en `create_couple` (perfil completo). Quien entra con un código (`accept_invitation`) queda con `profile_completed = false` y la acción redirige a `/onboarding/perfil`. El formulario de "Tengo un código" ya solo pide el código.
- **Ruta**: `src/app/onboarding/perfil/` (fuera de `(app)`: sin bucles y sin `RealtimeProvider`). Nombre obligatorio (no «Pareja», sin importar mayúsculas/espacios; `isReservedName`) e ingreso obligatorio sin valor por defecto; 0 pide confirmación SweetAlert2 en cliente. `completeProfileAction` valida con `profileSchema` (zod, cliente y servidor) y hace UNA actualización `display_name + monthly_income + profile_completed = true` filtrando por el `user_id` de la sesión (nunca del formulario). Errores `invalid_name` / `invalid_profile_transition` se mapean en `lib/errors.ts`.
- **Gate**: `src/app/(app)/layout.tsx` usa `profileRedirect(profileCompleted, 'app')` (`lib/profile.ts`): pendiente -> `/onboarding/perfil`; la página de perfil usa `'profile'`: completo -> `/`. `requireMembership()` devuelve `profileCompleted`. `proxy.ts` no cambia (la ruta es privada, solo exige sesión). El cierre de sesión está en la página de perfil.
- **Totales**: Dashboard, Presupuesto y el pagador de "Nuevo gasto" usan `completedMembers()`: el miembro pendiente (nombre provisional «Pareja», ingreso 0) no suma ni se muestra. Rótulo "Total de los dos" solo con ambos completos (`incomeHeading`). Estado de la pareja (`partnerState`): "Aún no se ha unido" / "Se unió, falta su ingreso" / "Pareja completa" en `/pareja/invitar`; tarjeta guía en el Dashboard.
- **Tiempo real**: los avisos `member_joined` y `member_profile_completed` ya existían (`lib/realtime/events.ts`) y no se duplicaron; el refresco hace que el Dashboard del creador cambie de "Esperando..." a "Total de los dos".

## Cómo agregar una pantalla

1. Crear `src/app/(app)/<ruta>/page.tsx` (Server Component). Ya queda protegida por `proxy.ts` y por el layout `(app)` (sesión + pareja) y con tab bar.
2. Cabecera: `<PageHeader title=… actions=…/>` y contenido en `<PageMain>` (gutter 16px, gap 12px, `id="main"` para el skip-link).
3. Datos: `const { supabase, coupleId } = await requireMembership();` y consultas filtradas por `couple_id`.
4. Interacción en un componente `'use client'` hermano; mutaciones en `actions.ts` (`'use server'`).
5. Si es un destino de la barra: editar `NAV_ITEMS` en `components/layout/BottomNav.tsx` (máx. 4 + FAB).
6. Ruta pública: agregarla a `PUBLIC_PATHS` en `lib/routes.ts` (y fuera del grupo `(app)`).
7. Tests de lógica pura en `src/lib/*.test.ts` (vitest).

## PWA

- `public/manifest.webmanifest` enlazado vía `metadata.manifest`; meta iOS (`apple-mobile-web-app-*`, apple-touch-icon), `viewport-fit=cover`, `theme-color` light/dark.
- `public/sw.js` (registrado solo en producción): precache de `offline.html`, manifest e iconos; cache-first SOLO para estáticos inmutables del mismo origen (`/_next/static`, `/icons`, fuentes). Las navegaciones van siempre a la red (fallback `offline.html`) y **nunca se cachea HTML, RSC ni llamadas a Supabase** (datos autenticados). Al cambiar la política, subir `VERSION`.
- La cola offline de gastos (diseño, pantalla 3) NO está implementada.

## Tiempo real (cliente, migración 0900)

Contrato de BD (topics, payloads, política): `supabase/README.md`, sección "Tiempo real entre parejas". Aquí, el lado cliente.

- **Dónde**: `src/components/realtime/RealtimeProvider.tsx`, montado en `src/app/(app)/layout.tsx`. `coupleId` y `userId` salen de `requireMembership()` (sesión validada en servidor con `getUser`), nunca de la URL ni de `localStorage`. Fuera de `(app)` (login, onboarding) no hay canal.
- **Lógica pura** (testeada con vitest, sin WebSocket): `src/lib/realtime/events.ts` (validación zod, descarte, textos) y `src/lib/realtime/schedule.ts` (debounce, backoff).
- **Canal**: `await supabase.realtime.setAuth()` y `supabase.channel('couple:<id>', { config: { private: true } })` con un `.on('broadcast', { event })` por cada evento: `expense`, `income_adjustment`, `member_joined`, `member_profile_completed`. Un solo canal por pestaña (el cliente de navegador es singleton).
- **Validación**: cada payload pasa por zod (uuid, `op` permitido por evento, `kind` de ingreso, `amount` numérico). Se ignora en silencio: evento desconocido, forma inválida, `couple_id` distinto al de la sesión y eventos propios (`actor_id` = yo; en `member_*`, `user_id` = yo). Las claves extra se descartan.
- **Qué se refresca**: el payload NO se usa para totales. Un evento válido dispara `router.refresh()` con debounce de 400 ms (una ráfaga = un refresco); el servidor vuelve a consultar con RLS. Además muestra un aviso breve.
- **Avisos**: región `role="status"` + `aria-live="polite"` (no roba foco), máximo 3, 4,5 s, botón "Cerrar aviso", iconos Lucide, animación anulada por `prefers-reduced-motion`. Textos de usuario (`actor_name`, `category`, `label`) se pintan como texto de React (escapado), recortados a 40 caracteres; nunca HTML ni SweetAlert2.
- **Respaldo y reconexión**:
  - `CHANNEL_ERROR` / `TIMED_OUT`: se quita el canal y se rehace (con `setAuth` de nuevo) con backoff exponencial 1 s → 30 s con jitter, máximo 8 intentos seguidos. Al volver a `SUBSCRIBED` tras un corte se refresca una vez (pudo perderse algún evento).
  - `visibilitychange` (visible), `online` y `pageshow` (PWA reabierta desde bfcache): refresco + si el canal no está `joined` (o la app estuvo oculta ≥ 20 s, caso iPhone que suspende el WebSocket, o volvió la red) se rehace el canal con los intentos reiniciados.
  - La renovación del JWT la propaga supabase-js sola (`_handleTokenChanged` → `realtime.setAuth`).
  - Desmontar: se cancelan timers y listeners y se hace `removeChannel`. Antes de crear el canal se quita cualquier canal vivo con el mismo topic (`supabase.channel()` reutiliza por topic), así StrictMode no duplica suscripciones.
- **CSP**: `connect-src` incluye el origen https y `wss://<host>` de `NEXT_PUBLIC_SUPABASE_URL` (`next.config.ts`, sin comodines; en dev además `ws:` para HMR). La variable debe existir al hacer `next build`, o el WebSocket quedará bloqueado en producción. `public/sw.js` no toca el WebSocket (los WebSocket no pasan por `fetch` del SW y además ignora otros orígenes).
- **Límites**: Broadcast no garantiza entrega ni orden; si el canal cae, los eventos de ese hueco se pierden (lo cubre el refresco al reconectar/volver). Con la app en segundo plano en iOS no llega nada hasta reabrir. No hay notificaciones push.

### Pasos manuales en Supabase (Dashboard)

1. **Realtime → Settings**: desactivar **"Allow public access"** (solo canales privados; sin esto un canal público con el mismo nombre no pasa por la política).
2. **API → Exposed schemas**: NO exponer el schema `realtime` (solo `public`).
3. Confirmar que existe la política `rt_couple_broadcast_select` en `realtime.messages` y que `expenses`, `income_adjustments` y `couple_members` NO están en la publication `supabase_realtime` (`supabase/verify.sql`).

### Comprobación manual con dos sesiones (pendiente: no probado contra Supabase real)

Dos navegadores distintos (o uno normal y uno privado), A y B en la misma pareja, ambos en el Dashboard:

1. A agrega un gasto → B ve "A agregó <categoría> RD$ X" y el total cambia sin recargar; A no ve aviso propio.
2. A edita y borra ese gasto → B ve "editó un gasto" / "borró un gasto" y los totales se ajustan.
3. A registra ajuste sumar / restar / reemplazar → B ve los tres textos y su Presupuesto/Dashboard se actualiza.
4. Un tercer usuario acepta una invitación de una pareja con un solo miembro → el miembro existente ve "Pareja se unió a la pareja"; al completar perfil, "<nombre> completó su perfil".
5. DevTools → Network → WS de B: el `phx_join` a `realtime:couple:<id>` responde `ok`; cambiar a mano el topic a otra pareja debe ser rechazado (política).
6. B sin red 1 min (DevTools offline) mientras A agrega gastos → al volver la red B refresca y muestra los datos correctos.
7. iPhone (PWA instalada) en segundo plano > 20 s, A agrega un gasto, reabrir → se ve el dato nuevo sin recargar.
8. Navegar entre pestañas de la app varias veces → en WS solo un `phx_join` vivo por pestaña (sin duplicados).
9. Consola sin errores de CSP (`connect-src`) en el build de producción.
10. **Enlace y confirmación** (sesión previa + enlace malicioso): B con sesión y sin pareja abre `/unirse/<CODIGO de A>` -> ve "Te invitaron a unirte a una pareja" y **NO queda unido** hasta pulsar "Sí, unirme" (comprobar en BD que no hay fila nueva en `couple_members`).
11. "Sí, unirme" -> B queda unido y va a `/onboarding/perfil`; las cookies `pareja_invite` y `pareja_invite_intent` desaparecen (DevTools > Application > Cookies).
12. "No, ahora no" -> va a `/onboarding`, sin unir y sin cookie `pareja_invite`; reabrir `/unirse` muestra "No encontramos tu invitación".
13. Registro desde `/unirse/<CODIGO>` en un navegador limpio (confirmación de correo desactivada) -> se une solo y llega a `/onboarding/perfil`. Igual con "Ya tengo cuenta" (login desde `/unirse`).
14. Confirmación de correo activa: registrarse desde `/unirse`, confirmar en el mismo navegador < 15 min -> se une solo; confirmar en otro navegador o tras 15 min -> ve la pantalla de confirmación (o "Tengo un código").
15. Usuario con sesión Y pareja abre un enlace -> "Ya perteneces a una pareja." y la cookie `pareja_invite` desaparece.
16. `curl -I <origen>/unirse/<CODIGO>` en producción -> `Referrer-Policy: no-referrer` y `Cache-Control: no-store`.

## Estado del paso 4 (hawkeye)

Hecho: Dashboard, Agregar gasto, listado `/gastos` (filtros persona/categoria, editar, borrar), toast "Deshacer".
`/gastos` no esta en la barra inferior (ya tiene 4 destinos + FAB): se llega desde la tarjeta "Gastos del mes" del Dashboard.

## Pendiente para Fury (decisiones/arquitectura)
- **Invitación por enlace (intención)**: (a) la regla `Referrer-Policy: no-referrer` solo cubre `/unirse/:codigo`; `/onboarding/enlace` también fija `no-referrer` en el handler y la regla global lo pisa (sin fuga: solo redirige a rutas internas); decidir si se añade la misma regla. (b) `/unirse?aviso=en-pareja` muestra "Ya perteneces a una pareja." a quien abra esa URL a mano (texto inocuo, no revela datos). (c) La intención no está atada a un usuario ni a un código concretos (cookie de 15 min); es suficiente porque solo la crean acciones del propio usuario, pero una cookie firmada con el id de usuario sería más estricta. (d) No se probó contra Supabase real.

- **Atomicidad al cambiar el ingreso base**: congelar meses pasados (insert de "reemplazar") y actualizar `couple_members.monthly_income` son dos llamadas separadas. Si falla la segunda quedan reemplazos con el valor anterior (inofensivos) y se reintenta; dos cambios concurrentes podrían congelar con un base intermedio. Propuesta: RPC `SECURITY DEFINER` en una migración nueva que haga ambos pasos en una transacción. No implementado.
- **Miembro nuevo hereda su base en meses anteriores a su ingreso** (REVISION E4): al unirse con `accept_invitation` y fijar su ingreso, los meses pasados de la pareja lo suman. Decidir si hace falta filtrar por `joined_at` o congelar al unirse.
- **Plan no histórico**: cambiar el monto de una categoría cambia también los meses pasados (igual que el ingreso base antes de este cambio); el cierre real es `monthly_snapshots`.

- **Regla 100%**: el Dashboard y el toast usan "exactamente 100% = Pagado/Aportado", pero `usageStatus()` (Presupuesto) y `docs/diseno/01-pantallas.md` dicen `>=100%` = excedido. Unificar (y actualizar el diseno) o dejar solo el Dashboard.
- **Agregados en cliente**: Dashboard/Presupuesto suman `expenses` del mes en la app; PostgREST limita a 1000 filas por consulta. Pasado ese volumen habria que agregar en BD (vista por categoria en una migracion nueva).
- **Fecha "Otra"**: `<input type="date">` nativo; el diseno pide Flatpickr (dependencia nueva, requiere aprobacion).
- **Toast Deshacer**: 5 s (diseno), se pausa con foco/puntero; quien use solo teclado puede perder la ventana, pero siempre puede borrar desde `/gastos`.
- "Mover al ahorro" (heroe), alertas push, Metas y cola offline de gastos: fuera de alcance de este paso.

## Invitación por enlace

Lógica pura y testeada: `src/lib/invite-link.ts`. No cambia el esquema: el código sigue siendo de un solo uso y 48 h; el enlace solo lo transporta.

1. **Generar** (`/pareja/invitar`): `createInvitationAction` crea el código (`create_invitation`) y arma `${siteOrigin()}/unirse/<CODIGO>` en el servidor
   (NEXT_PUBLIC_SITE_URL; nunca cabeceras Host/Origin; sin origen confiable no hay enlace). Se muestra una sola vez, con "Copiar enlace" y "Compartir"
   (`navigator.share` con respaldo a copiar). No se guarda en localStorage.
2. **Abrir** `GET /unirse/[codigo]` (route handler público): valida con zod el formato exacto (10 símbolos del alfabeto de `create_invitation`; sin guiones,
   espacios ni otros caracteres), guarda el código en la cookie `pareja_invite` (httpOnly, SameSite=Lax, Secure en producción, path=/, 1 h) y redirige a `/unirse`
   sin código en la URL. Formato inválido: borra la cookie y redirige igual (sin eco). No consume la invitación (una vista previa de mensajería no la gasta).
3. **`/unirse`** (pública): decide con `inviteFlowDecision` (tabla abajo). Sin sesión + cookie: pestañas "Crear cuenta" (`SignupForm embedded`) y "Ya tengo cuenta"
   (`LoginForm embedded`, `next=/onboarding`); ambos mandan el campo oculto `fromInvite=1`. Sin cookie: "No encontramos tu invitación". Con sesión sin pareja: **pantalla de
   confirmación** (`JoinConfirm`). El código no está en el HTML ni en JS: solo en la cookie, y no se muestra ningún dato de la pareja que invita ni si el código existe.
4. **El enlace por sí solo NO une (intención explícita)**. La unión exige la cookie de intención `pareja_invite_intent` (httpOnly, SameSite=Lax, Secure en producción, path=/,
   15 min, valor = id del usuario que expresó la intención; solo vale para esa cuenta: auditoria-04 L-1), que solo se establece en dos sitios, siempre tras una acción del usuario:
   - `signupAction` / `loginAction` con éxito, **si** el formulario trae `fromInvite=1` **y** existe `pareja_invite` (`markJoinIntent`, `src/app/(auth)/actions.ts`).
   - `confirmJoinAction` ("Sí, unirme", `src/app/(auth)/unirse/actions.ts`): Server Action (POST) con la protección CSRF de Next (compara `Origin` con `Host`); exige sesión y cookie de invitación.
   `GET /onboarding/enlace` es el único consumidor: llama a `accept_invitation` solo con sesión + sin pareja + **ambas** cookies, y **borra las dos** al intentar la unión
   (éxito o fallo). Una intención sin invitación no hace nada. `GET /unirse/<codigo>` borra siempre la intención al guardar (o rechazar) un código: un enlace ajeno no puede
   reutilizar una intención vigente. Redirecciones: éxito -> `/onboarding/perfil`; NULL -> `/onboarding?enlace=invalido`; `too_many_attempts` -> `?enlace=espera`;
   `already_in_couple` -> `/`. Es un route handler (no la página) porque un Server Component no puede borrar cookies. Un formato inválido en la cookie no llama a la RPC.
   Amenaza cerrada: quien ya tiene sesión sin pareja y abre un enlace malicioso `/unirse/<CODIGO>` ya no queda unido a la pareja de otra persona: ve la confirmación y debe pulsar "Sí, unirme".
5. **Confirmación de correo activa** (Supabase la exige): `signupAction` fija la intención al enviar el formulario (sin sesión aún). Si la persona confirma **en el mismo navegador dentro de
   15 min**, el regreso por `/auth/callback?next=/onboarding` conserva ambas cookies y se une sola. Pasados 15 min, o en otro navegador (sin cookies), cae con sesión en la
   pantalla de confirmación (si conserva `pareja_invite`, 1 h) y decide; sin ninguna cookie usa "Tengo un código" en `/onboarding`.

   Tabla de decisión (`inviteFlowDecision` + `inviteCookiesToClear`, `src/lib/invite-link.ts`; testeada en `invite-link.test.ts`):

   | Invitación | Intención | Sesión | Pareja | Decisión | Qué pasa | Cookies que se borran |
   |---|---|---|---|---|---|---|
   | no | cualquiera | cualquiera | cualquiera | `ignore` | mensaje "No encontramos tu invitación" / sigue el flujo normal | ambas |
   | sí | cualquiera | no | n/a | `show-forms` | registro / login embebidos | ninguna (cubre la confirmación de correo) |
   | sí | cualquiera | sí | sí | `already-in-couple` | "Ya perteneces a una pareja." + "Ir al inicio" | ambas |
   | sí | no | sí | no | `confirm` | pantalla "Sí, unirme" / "No, ahora no" | ninguna (la invitación hace falta para decidir) |
   | sí | sí | sí | no | `join-now` | `accept_invitation` | ambas, siempre |

   "No, ahora no" (`declineJoinAction`) borra ambas y va a `/onboarding`. Invariante testeada sobre las 16 combinaciones: sin intención **nunca** hay `join-now`, y `join-now`
   solo ocurre con invitación + intención + sesión + sin pareja. `/onboarding` aplica la misma decisión (join-now -> handler; confirm -> `/unirse`).
6. Respaldo: "Tengo un código" en `/onboarding` sigue igual (`joinCoupleAction`).

## Salir de la pareja (migración 1100, caso A)

Lógica pura y testeada: `src/lib/leave-couple.ts`, `src/lib/profile.ts` (`splitMembers`, `partnerState` con `left`, `memberLabel`, `profilePrefill`), `src/lib/expenses.ts` (`isAllowedPayer`) y `src/lib/realtime/events.ts` (`member_left`). No cambia el esquema: usa `couple_members.left_at` (NULL = activo; la fila no se borra) y `rpc(leave_couple)`.

**Regla de oro**: "miembro" = `left_at IS NULL`. `getMembership()` filtra la fila propia con `.is(left_at, null)`; `members` son solo activos (ingresos, pagadores, cupo de invitación, "Total de los dos") y `formerMembers` solo sirve para MOSTRAR nombres ("Luis (ya no está)"). Quien salió no tiene fila activa, así que se comporta como "sin pareja" y el layout lo manda a `/onboarding`.

```
/ajustes (LeaveCoupleButton)
  -> appConfirm (SweetAlert2, foco en Cancelar; aviso extra si eres el unico activo)
  -> supabase.removeAllChannels()          # G8: cerrar el canal ANTES de salir (la BD no puede cortarlo)
  -> leaveCoupleAction (servidor)
       getUser()  ->  rpc(leave_couple)  # identidad = sesion, sin user_id del cliente
       not_in_couple => exito silencioso (doble clic / otra pestana)
       borra cookies pareja_invite y pareja_invite_intent (igual que logoutAction)
       revalidatePath(/, layout); redirect(/onboarding?salio=1)
  -> /onboarding muestra "Saliste de la pareja. Puedes crear una pareja nueva o unirte a otra."
  (si la salida falla: se emite pareja:realtime-reconnect y el RealtimeProvider rehace el canal)
```

El `RealtimeProvider` vive en el layout de `(app)`: al navegar a `/onboarding` se desmonta y su cleanup hace `removeChannel`. Además, si llegara `member_left` del PROPIO usuario (los demás eventos propios se ignoran), cierra el canal y hace `router.replace(/onboarding?salio=1)`. Para quien se queda, `member_left` muestra "{nombre} salió de la pareja" y refresca; un `member_joined` con `op: UPDATE` es un reingreso ("{nombre} volvió a la pareja").

### Pantalla /ajustes

Dentro de `(app)` (el layout exige sesión, pareja activa y perfil completo). Secciones: **Tu pareja** (activos con "Perfil completo" / "Pendiente", más el exmiembro marcado "(ya no está)") y **Zona de cuidado** (botón "Salir de la pareja"). Acceso: icono de engranaje (Lucide `Settings`, 44 px) en la cabecera del Dashboard junto a "Cerrar sesión". Se eligió la cabecera y no la barra inferior porque esta ya tiene 4 destinos + el botón central de "Agregar gasto" (docs/diseno/02-sistema-visual.md §5) y es una acción poco frecuente y delicada: no debe competir con la navegación diaria.

### Efectos en otras pantallas
- **Gastos**: al crear, `paid_by` debe ser un miembro activo; al editar se conserva un pagador que ya salió (se muestra seleccionado y deshabilitado) pero no se elige uno nuevo que haya salido (`isAllowedPayer`; la BD no lo impide, G10). Lista y filtros resuelven el nombre de los exmiembros con "(ya no está)".
- **Dashboard**: estado `left` -> tarjeta "{nombre} salió de la pareja. Los gastos que pagó se conservan. Invita a otra persona cuando quieras." con enlace a `/pareja/invitar`, donde se genera un código nuevo (las invitaciones anteriores se borraron al salir).
- **Reingreso** (`accept_invitation` reactiva la fila con `profile_completed = false`, conservando nombre e ingreso): `/onboarding/perfil` preprellena ambos y, si cambia el ingreso base, congela los meses pasados con `freezePastMonthsBeforeIncomeChange` (la misma lógica de Presupuesto). La detección es "nombre distinto de Pareja"; un alta nueva no congela nada (comportamiento de 0900 sin cambios). Las cookies de invitación siguen el flujo normal: quien salió ya no tiene fila activa, así que `/onboarding/enlace` lo trata como "sin pareja" y llama a `accept_invitation`.

### Comprobación manual con dos sesiones (pendiente: NO probado contra Supabase real)
Requiere 1100 aplicada y dos navegadores (A y B) con cuentas distintas en la misma pareja.
1. **Salir con pareja**: A abre Ajustes -> "Salir de la pareja" -> el diálogo muestra el texto base (sin aviso de pareja huérfana) y el foco está en Cancelar. Confirmar -> A llega a `/onboarding` con el aviso. En B aparece el aviso "A salió de la pareja", el Dashboard muestra la tarjeta de "salió", el total pasa a "Tu ingreso" y B sigue viendo todos sus datos.
2. **Salir siendo el único**: con B ya sola, B sale: el diálogo añade "la pareja quedará sin acceso para nadie...". Tras confirmar, B va a `/onboarding`.
3. **Reingreso a la misma pareja**: A (o B) genera código nuevo en `/pareja/invitar` y A lo usa. A llega a `/onboarding/perfil` con nombre e ingreso preprellenados; cambia el ingreso y guarda: los meses pasados no cambian. En B aparece "A volvió a la pareja".
4. **Crear pareja nueva tras salir**: A (sin pareja) crea una pareja desde `/onboarding`; no ve nada de la anterior y la anterior sigue intacta para B.
5. **Gastos del que salió**: en `/gastos` de B, los gastos que pagó A muestran "A (ya no está)"; el filtro "Quién pagó" lo lista etiquetado; al editar uno de esos gastos, A aparece seleccionado y deshabilitado y se puede guardar sin cambiar el pagador; crear un gasto nuevo solo ofrece a B.
6. **Doble clic en confirmar**: pulsar rápido "Sí, salir de la pareja" (o repetir desde dos pestañas): una sola salida; la segunda llamada da `not_in_couple` y se trata como éxito.
7. **Canal realtime cerrado**: con A fuera, B registra un gasto: A no recibe aviso ni refresco (consola de red: sin frames del canal `couple:<id>`). Si es posible, mantener la pestaña de A abierta en otra ruta de `(app)` mientras B sale desde otro dispositivo: A debe ser redirigida o, al refrescar, ir a `/onboarding`.
8. **Cookies de invitación**: dejar una invitación pendiente en el navegador de A, salir de la pareja y comprobar que `pareja_invite` y `pareja_invite_intent` ya no existen.

### Pendiente para Fury (1100, cliente)
- Quien se une con un código y aún no completa su perfil solo ve `/onboarding/perfil` (fuera de `(app)`, sin /ajustes): la BD le permite salir, la UI no ofrece el botón. Decidir si se añade "Salir de la pareja" a esa pantalla.
- G7: el que se queda aún puede leer por tabla el `monthly_income` e `income_adjustments` de quien salió; la app no los muestra, pero la RLS lo permite (decisión de producto/BD).
- G8: el cierre del canal en el cliente de quien sale es el único freno del Realtime ya abierto; no se pudo verificar en vivo. Otros dispositivos de la misma cuenta mantienen su canal hasta reconectar o expirar el JWT (<= 1 h).
- Historial de ingresos de Presupuesto: usa la vista `v_member_monthly_income`; los meses anteriores a la salida de A siguen mostrando su nombre e ingreso. No se filtró ni se marcó "(ya no está)" ahí.
- El perfil de reingreso detecta "reingreso" por nombre distinto de "Pareja"; una señal explícita en BD sería más robusta.
- Si en edición el gasto tiene pagador que salió y se elige otro activo, el exmiembro no se puede volver a elegir (la opción queda deshabilitada).

## Fondo común y reparto de gastos compartidos (migración 1300)

Lógica pura y testeada: `src/lib/finance.ts` (+ `finance.test.ts`); lecturas en `src/lib/finance-data.ts`; integración en `budget.ts` (`availableCents`), `realtime/events.ts` (`settings_changed`) y `validation.ts` (`financeSettingsSchema`, `setCategorySharedSchema`, `setGroupSharedSchema`). Esquema (fuente de verdad): `supabase/migrations/20261202001300_finance_settings_and_shared_split.sql`.

### Datos
- `couple_finance_settings` (una fila por mes, `effective_from` = día 1): **solo SELECT** para el cliente. Se escribe con `rpc('set_finance_settings', { p_contribution_pct?, p_split_mode? })`: identidad por `auth.uid()` (nunca se manda `couple_id`), el mes lo calcula la BD (America/Santo_Domingo), NULL conserva el valor vigente de ese campo. La Server Action `saveFinanceSettingsAction` (`ajustes/actions.ts`) valida con zod, compara con lo vigente y manda **solo los campos que cambiaron**; sin cambios no llama a la RPC ("No hay cambios que guardar"); tras la RPC relee la tabla.
- **Valor efectivo de un mes M** (`settingsForMonth`): la fila con mayor `effective_from <= M`; sin fila (o mes anterior a la primera) => **100 % y 'off'**. El Dashboard y Presupuesto usan la configuración **del mes que se está viendo** (selector de mes), así los meses anteriores no cambian al cambiar el ajuste.
- `categories.is_shared` (boolean, defecto false) y la vista `v_monthly_shared_paid(couple_id, month, paid_by, shared_total)`.

### Fórmulas (todo en centavos, BigInt en los productos: 1e12 centavos × 10 000 supera 2^53)
- Porcentaje en **centésimas** de punto (33.33 % = 3333).
- `aporte_i = round_half_up(ingreso_efectivo_i × pct / 100)`; **disponible para gastos = Σ aportes** (miembros activos con perfil completo; el mismo % para los dos).
- `computeBudget` recibe `availableCents`; "Quedan" = disponible − Σ max(planeado, real) (`projectedSurplusCents`), el sobrante del plan = disponible − plan. Sin `availableCents` (fondo al 100 %) es el ingreso completo: **la UI no cambia** con la configuración vacía/por defecto (100 % y 'off').
- Reparto (solo con modo ≠ off y **exactamente 2** miembros con perfil completo ese mes): `S` = gastos compartidos pagados por esos dos; `share_A = 1/2` (50_50) o `aporte_A / Σ aportes` (proporcional; Σ = 0 => 50/50). `debeA = round_half_up(S × share_A)`, `debeB = S − debeA` (A = menor `user_id`: orden estable, el centavo impar cae en A), `balance_i = pagó_i − debe_i`; el de balance negativo le debe al otro `|balance|`. **Invariantes**: `debeA + debeB = S` y `balanceA + balanceB = 0` (sin cambios de centavos).
- Ejemplos probados en `finance.test.ts`: A 40 000 / B 33 000, S = 19 800 (A pagó 17 000, B 2 800): 50/50 => 9 900 c/u y B le debe 7 100.00 a A; proporcional => 10 849.32 / 8 950.68 y B le debe 6 150.68. 40 000 + 30 000 al 50 % => disponible 35 000; proporcional 57.14 % / 42.86 %; S = 10 000 => 5 714.29 / 4 285.71.

### Pantallas
- **Dashboard**: con aporte < 100 % el héroe añade "Disponible para gastos (50 % de sus ingresos)" y "Para ti: X" (tu ingreso efectivo − tu aporte; la parte de tu pareja NO se muestra). Con modo ≠ off y 2 miembros aparece la tarjeta **Balance del mes** (`BalanceCard`): total compartido, lo que pagó cada uno, lo que le toca (y %), y "{A} le debe RD$ X a {B}" o "Están a mano". Gasto compartido pagado por alguien que ya no está: línea aparte, **no entra al balance**.
- **Presupuesto**: con aporte < 100 % el resumen muestra "Disponible" en lugar de "Ingreso" y el sobrante usa el disponible. Cada categoría tiene el interruptor **Compartida** (alta y edición, `Toggle`) y la etiqueta visible "Compartida" en la lista; cada grupo tiene la acción masiva "Marcar todo el grupo como compartido / Quitar lo compartido" con confirmación. Las acciones (`setCategorySharedAction`, `setGroupSharedAction`, y `create/updateCategoryAction`) actualizan solo `is_shared`, filtrando por el `couple_id` de la sesión (más RLS). La acción masiva toca solo categorías **activas**.
- **Ajustes > Fondo común y reparto**: porcentaje (0-100, hasta 2 decimales; muestra lo vigente, o 100 con "Aún no lo configuraron: cuentan el 100 % de los ingresos"), modo (radios: Apagado / 50-50 / Proporcional), vista previa en vivo (ingresos → aportes → disponible y % de reparto) y confirmación SweetAlert2 ("Esto vale desde {mes} en adelante; los meses anteriores no cambian. Tu pareja recibirá un aviso."). Con perfil pendiente se muestra un aviso en vez del formulario (la RPC también responde `profile_incomplete`).
- **Tiempo real**: evento `settings_changed` (zod con claves exactas; `contribution_pct` número o texto numérico; `effective_from` YYYY-MM-DD). El propio evento se ignora; el otro ve "{actor} cambió el fondo común a {pct} % y el reparto a {modo}" y se refresca (`router.refresh` con el debounce de siempre). Cambiar `is_shared` **no** emite evento: la otra persona lo ve al refrescar.

### Miembros del cálculo de un mes
- **Reparto**: los que aparecen en `v_member_monthly_income` ese mes (activos entonces; quien salió desaparece desde el mes de su salida) con perfil completo (`monthMembersFromView`). Si la vista no trae filas de ese mes (mes sin gastos ni ajustes que no es el actual) se usan los activos de hoy. Distinto de 2 => no hay balance.
- **Disponible/aportes en pantalla**: los miembros activos con perfil completo, como el resto del ingreso de las pantallas (sin cambios para el caso normal de 2 activos).

### Límites conocidos (decisiones de producto, documentadas)
1. **`is_shared` NO es histórico**: marcar o desmarcar una categoría cambia el balance de **todos los meses**, también los pasados (igual que el plan y el ingreso base). Solo el aporte % y el modo son históricos (fila por mes). Para congelar el pasado haría falta guardar la marca en cada gasto o cerrar el mes en `monthly_snapshots`.
2. **Sin pagos entre ustedes** ni gastos personales en esta versión: el balance es informativo; no se registra que alguien "saldó".
3. **Ex-miembros**: `v_monthly_shared_paid` incluye lo que pagó quien ya salió. Esa parte se muestra aparte ("pagado por alguien que ya no está") y **no entra al balance** (el balance usa solo lo pagado por los dos miembros del mes, así siempre suma cero).
4. El cambio de ajuste vale **desde el mes actual**; no hay forma de cambiar un mes pasado (la RPC no lo permite).
5. Quien tiene el perfil pendiente no puede cambiar el ajuste (`profile_incomplete`).

### Comprobación manual con dos sesiones (pendiente: NO probado contra Supabase real)
Requiere 1300 aplicada y dos navegadores (A y B) con cuentas distintas, ambos con perfil completo, ingresos cargados (p. ej. 40 000 y 30 000) y al menos un par de categorías con gastos.
1. **Cambiar % y modo**: A abre Ajustes > Fondo común y reparto; ve 100 con la nota "Aún no lo configuraron". Escribe 50 y elige Proporcional: la vista previa muestra aportes 20 000 / 15 000, disponible 35 000 y 57.14 % / 42.86 %. Guarda y confirma el diálogo. En B aparece el aviso "A cambió el fondo común a 50 % y el reparto a proporcional" y, sin recargar, el Dashboard de B muestra "Disponible para gastos (50 % de sus ingresos)", "Para ti" y el "Quedan" calculado sobre el disponible. A no recibe aviso propio.
2. **Sin cambios**: A pulsa Guardar sin tocar nada: "No hay cambios que guardar", sin aviso para B.
3. **Marcar categorías compartidas**: en Presupuesto, A abre una categoría, activa "Compartida", guarda: aparece la etiqueta "Compartida" en la lista. B no recibe aviso, pero al refrescar ve la etiqueta. Probar también "Marcar todo el grupo como compartido" (confirmación con el aviso de que afecta a todos los meses) y "Quitar lo compartido".
4. **Balance**: con gastos en categorías compartidas pagados por A y por B, el Dashboard de ambos muestra "Balance del mes" con total compartido, lo que pagó cada uno, lo que le toca (%) y "X le debe RD$ Y a Z" (o "Están a mano"). Cambiar a 50-50 y verificar que cada uno debe la mitad y los números cuadran con el ejemplo (debeA + debeB = total).
5. **Mes anterior no cambia**: con el selector de mes, ir a un mes anterior al cambio: el héroe y el balance usan 100 % y modo apagado (sin tarjeta). Volver al mes actual y comprobar que sigue el ajuste nuevo.
6. **Perfil pendiente**: una tercera cuenta que se une por código y aún no completa el perfil no llega a Ajustes (la va a /onboarding/perfil); si se llamara a la acción directamente, la BD responde `profile_incomplete` ("Completa tu nombre e ingreso antes de cambiar el fondo común"). Con ambos perfiles completos no hay aviso.
7. **Porcentaje inválido**: probar vacío, 101, -5, 12.345 y "abc": el formulario muestra el error inline y no abre la confirmación; la vista previa pide un porcentaje válido. 0 y 100 son válidos; 33,33 (coma) se acepta.
8. **Gasto pagado por quien salió**: A sale de la pareja; B ve en el balance del mes una línea aparte con lo que pagó A y ese monto no entra al balance (con un solo miembro activo no hay tarjeta de balance en los meses actuales).
9. **Accesibilidad**: navegar el formulario solo con teclado (radios con flechas, foco visible), lector de pantalla anuncia la vista previa (aria-live) y el interruptor "Compartida" como interruptor; zonas táctiles >= 44 px; probar en modo oscuro.

### Pendiente para Fury (1300, cliente)
- **Interpretación de S**: el balance usa solo lo pagado por los **dos miembros del mes** (si no, el balance no sumaría cero); lo pagado por ex-miembros se informa aparte. Confirmar que es lo deseado.
- **Acción masiva de grupo**: toca solo categorías **activas** (las inactivas están ocultas y tocarlas alteraría meses pasados sin aviso). Confirmar.
- **Interruptor en la lista**: la lista de cada grupo muestra la etiqueta "Compartida" y la acción masiva; el interruptor individual está en la hoja de edición (no un interruptor por fila, para no anidar controles dentro del botón de fila). Confirmar si se quiere uno por fila.
- **Miembros del mes**: el reparto usa los de `v_member_monthly_income` de ese mes, pero el disponible/ingresos de pantalla siguen usando los activos de hoy; en un mes pasado de alguien que ya salió ambos conjuntos pueden diferir. La vista tampoco filtra por fecha de ingreso (`joined_at`): quien entró este mes aparece en meses anteriores con actividad.
- `couple_finance_settings` solo se escribe desde la RPC, pero la app asume que el mes de la BD y `currentMonth(couple.timeZone)` coinciden (desde 1500 ambos usan `couples.time_zone`); en el cambio de mes puede haber una diferencia de milisegundos.
- Sin pruebas de integración contra Supabase real (RLS, grants por columna de `is_shared`, evento `settings_changed`): ver "Comprobación manual".

## Moneda y zona horaria (migración 1500)

Una **moneda** y una **zona horaria** por pareja, elegidas al **crear** la pareja (onboarding) e **inmutables** (v1). Quien se une las hereda. No hay conversión entre monedas.

### Datos y contrato con la BD
- `couples.currency` (ISO-4217 de 2 decimales; la BD excluye JPY KRW CLP ISK UGX VND PYG XOF XAF XPF KMF GNF RWF DJF BIF VUV KWD BHD OMR JOD TND IQD LYD) y `couples.time_zone` (IANA, NOT NULL, default `America/Santo_Domingo`). Las parejas existentes quedan en DOP + Santo Domingo.
- `rpc('create_couple', { p_name, p_display_name, p_monthly_income, p_currency, p_time_zone })`: la app manda **siempre** `p_currency` y `p_time_zone` explícitos. Errores nuevos mapeados en `lib/errors.ts`: `invalid_currency`, `invalid_time_zone` (22023) y `currency_immutable` (23514, también si llega por un UPDATE directo).
- `set_finance_settings` y las vistas calculan el mes en la BD con la zona de la pareja.
- `session.ts` expone `membership.couple = { id, name, currency, timeZone }` (fila de `couples` de la pareja ACTIVA). **Defensivo**: si `currency` llega vacía/malformada cae a `DOP`; si `time_zone` llega vacía o no es una zona válida cae a `America/Santo_Domingo` (`normalizeCoupleSettings`, con test). Nada de la app falla por eso.

### Formato: moneda de la PAREJA + idioma de CADA persona
- `lib/money.ts`: `makeMoneyFormat(currency, locale)` devuelve un `MoneyFormat` **inmutable** (sin estado global): `format(cents, { decimals })`, `ariaLabel(cents)` (en español y con plural correcto: "1,000 pesos dominicanos", "1 peso dominicano"), `input(cents)` (valor editable sin miles, con el separador decimal del locale), `parse(texto)`, `symbol`, `decimalSeparator`.
- **Compatibilidad**: DOP con `es-DO` produce EXACTAMENTE el texto histórico (`RD$ 1,000`, `RD$ 1,000.50`, `-RD$ 200`). Cualquier otra combinación usa la salida natural de `Intl.NumberFormat` (símbolo y separadores del locale), con los espacios no separables normalizados a espacio normal y dígitos latinos.
- **Locale**: sale de la cabecera `Accept-Language` en el SERVIDOR (`getRequestLocale`, `resolveLocale`; por defecto `es-DO`) y se pasa al `MoneyProvider` (cliente) junto con `currency` y `timeZone`, así servidor y cliente pintan lo mismo. Los nombres (monedas, meses) siempre en español (`textLocale`): la UI solo está en español.
- **Dónde**: `MoneyProvider` montado en `app/(app)/layout.tsx` y `app/onboarding/perfil/layout.tsx`. Componentes cliente: `useMoney()` / `useCoupleTimeZone()`. Server Components y Server Actions: `getMoneyFormat()` / `getMoneySettings()` (`lib/money-server.ts`). Funciones puras que formatean reciben el formato como parámetro: `realtimeMessage(evt, money)`, `expenseToastMessage(..., money)`, `BalanceCard money={...}`.
- **Validación**: los esquemas con dinero son fábricas que reciben el formato (`categorySchema(money)`, `profileSchema(money)`, `expenseSchema(today, money)`, `incomeAdjustmentSchema(money)`, `updateIncomeSchema(money)`...). Cliente y servidor usan el mismo formato, así que validan igual. `createCoupleSchema(locale)` valida `currency` (lista admitida) y `timeZone` (IANA) y parsea el ingreso con la moneda elegida.
- **parse**: el separador decimal es el del locale (si es `,` entonces `.` es de miles, y al revés); acepta el símbolo o el código de la moneda y espacios; sin signo (negativos rechazados); máximo 2 decimales; mismos límites que `numeric(12,2)`.
- **Teclado de Nuevo gasto**: el monto sigue viviendo en forma canónica (`"1250.5"`, `lib/keypad.ts`); solo se MUESTRA con los separadores del locale (`displayAmount(raw, decimal)`, `toLocaleTyping`/`fromLocaleTyping` para el teclado del sistema) y se envía a la acción como `money.input(cents)`.

### Onboarding y ajustes
- Crear pareja: selectores (Tom Select con buscador) de **moneda** (todas las de `Intl.supportedValuesOf('currency')` que no estén excluidas, nombre con `Intl.DisplayNames` en español, ordenadas por nombre) y **zona** (`Intl.supportedValuesOf('timeZone')`). Las listas se calculan en el SERVIDOR (la versión de ICU del navegador puede dar otros nombres) y se pasan como datos.
- Sugerencias: moneda por la región del locale (`Intl.Locale(locale).maximize().region` + tabla `REGION_CURRENCY`); zona por `Intl.DateTimeFormat().resolvedOptions().timeZone`, calculada **tras montar** (en el servidor sería la del servidor). Sin sugerencia el selector queda vacío y es obligatorio. Antes de crear, SweetAlert2 pide confirmar moneda y zona con el aviso "La moneda y la zona horaria no se pueden cambiar después".
- Quien se une no elige nada; la pantalla de perfil muestra la moneda de la pareja en la etiqueta del ingreso y en la confirmación de ingreso 0.
- `/ajustes`: sección de solo lectura "Moneda y zona horaria" (nombre, código, ejemplo de formato y zona) con la nota de que no se pueden cambiar.
- Zona horaria: `todayIn(timeZone)`, `currentMonth(timeZone)`, `parseMonthParam(value, now)`, acciones de gastos, `income-freeze`, Ajustes, Presupuesto, Dashboard, Gastos, invitación (vencimiento) usan `couple.timeZone`. Ya no existen `APP_TIME_ZONE` ni `todayInRD`.

### Limitaciones (decisiones de producto)
- Una moneda por pareja, sin conversión; no se puede cambiar después (ni moneda ni zona).
- Solo monedas de 2 decimales. Ojo: CLDR muestra algunas monedas ISO de 2 decimales sin decimales (COP, HUF, IDR, PKR...: `maximumFractionDigits` = 0). Se admiten igual que en la BD y la app las formatea con sus propios decimales (0 si el monto es entero, 2 si tiene centavos), así que no se pierden centavos. Por eso la lista NO se filtra por `maximumFractionDigits === 2` (solo se descarta lo que tenga más de 2), y COP sí aparece.
- Solo español en la UI (sin traducciones): un navegador en inglés ve los separadores en inglés pero los textos en español.
- El texto exacto depende de la versión de ICU (CLDR) del motor: Node en el servidor y el navegador podrían diferir en algún símbolo raro (riesgo de aviso de hidratación en esa cifra). DOP/es-DO no depende de ICU para el símbolo (es fijo).
- Las vistas de la BD calculan el mes con la zona de la sesión/pareja; la app calcula el mes con `couple.timeZone`.
- `Intl.supportedValuesOf('timeZone')` y `pg_timezone_names` no son idénticos: si se elige una zona que Postgres no conoce, `create_couple` responde `invalid_time_zone` y se muestra el mensaje.

### Comprobación manual (pendiente: NO probado contra Supabase real)
1. Aplicar la migración 1500 en DEV.
2. Crear una pareja en **USD** con el navegador en inglés (`en-US`) y zona `America/New_York`: Inicio, Presupuesto y Gastos muestran `$1,250.50`; Ajustes muestra "Dólar estadounidense (USD)" y la zona; "Nuevo gasto" a las 23:30 de Nueva York se anota con la fecha de Nueva York.
3. Crear otra pareja en **EUR** con el navegador en `es-ES` y zona `Europe/Madrid`: las cifras salen `1250,50 €`; escribir `1.250,50` en un ingreso guarda 1250.50; el teclado de Nuevo gasto muestra la coma decimal.
4. Con la pareja en EUR, abrir la app en otro navegador en `es-DO`: la misma cifra sale `EUR 1,250.50` (moneda de la pareja, separadores de esa persona).
5. Crear una pareja dejando la zona sugerida en otra zona distinta a la del dispositivo y verificar que "hoy" y el mes actual siguen la zona elegida (p. ej. cerca de medianoche).
6. Pareja existente (DOP): todo sigue igual que antes (`RD$ 1,000`).
7. Unirse a la pareja en USD con un código: el perfil pide "Tu ingreso mensual (US$)" (o `$` según el idioma) y no ofrece elegir moneda.
8. Tiempo real: con la pareja en EUR, un gasto del otro miembro llega como "Ana agregó Comida 1250,50 €".

### Pendiente para Fury (1500, cliente)
- "Empieza con RD$ 500" (Metas, placeholder) ahora es `money.format(50 000 centavos)` en la moneda de la pareja: 500 tiene sentido en DOP pero no en todas las monedas (500 USD/EUR es mucho, 500 COP casi nada). Decidir el texto.
- La lista de monedas incluye códigos de Intl poco útiles para una pareja (XDR, XSU...): la BD los acepta. ¿Se filtran?
- El vencimiento del código de invitación ahora se muestra en la zona de la pareja (antes, en la del dispositivo).
- Las etiquetas de las barras de progreso (lectores de pantalla) ahora nombran la moneda completa en ambos montos.
