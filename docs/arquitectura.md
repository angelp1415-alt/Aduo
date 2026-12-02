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
    auth/callback/route.ts      # confirmación de correo (PKCE ?code= y ?token_hash=)
    onboarding/                 # crear pareja (create_couple) o unirse (accept_invitation)
    (app)/                      # TODO lo autenticado y con pareja; layout = requireMembership() + AppShell
      page.tsx                  # Dashboard: heroe de sobrante proyectado, alertas, tarjetas por grupo, tip (+ AlertList.tsx)
      gastos/                   # page (listado mensual + filtros), ExpenseList/EditExpenseSheet, actions.ts (crear/editar/borrar)
      gastos/nuevo/             # Agregar gasto: page + NewExpenseForm (teclado propio, chips, toast Deshacer)
      metas/page.tsx            # Metas              (PLACEHOLDER)
      presupuesto/              # Presupuesto completo (page server + BudgetView/Sheets cliente + actions)
      pareja/invitar/           # genera y muestra el código UNA vez (create_invitation)
    instalar/                   # guía PWA iOS/Android + selector de tema (pública, con AppShell)
  components/
    layout/  AppShell, BottomNav (4 destinos + FAB), PageHeader/PageMain, LogoutButton
    ui/      Field/FormError, SubmitButton, Sheet (<dialog>), Select (Tom Select), Money, ProgressBar,
             StatusBadge, CategoryIcon
    theme/   ThemeScript (anti-parpadeo), ThemeToggle (Sistema/Claro/Oscuro)
    pwa/     ServiceWorkerRegister
  lib/
    budget.ts      # lógica pura de totales/prorrateo/estado (testeada)  ← reutilizar en el dashboard
    money.ts       # centavos enteros, parseMoney, formatMoney "RD$ 73,000", aria-labels
    validation.ts  # esquemas zod compartidos cliente/servidor
    errors.ts      # mensajes en español para errores RPC/Auth/SQLSTATE (nunca mostrar el error crudo)
    session.ts     # getUser / getMembership / requireMembership (cacheados por request)
    dialogs.ts     # appConfirm / appAlert / appToast (SweetAlert2; nunca alert/confirm nativos)
    icons.ts       # iconos Lucide por grupo/categoría (docs/diseno/03-iconos.md)
    routes.ts      # rutas públicas + safeNextPath (anti open-redirect)
    supabase/      # client.ts (browser), server.ts, proxy.ts, env.ts, database.types.ts
public/  manifest.webmanifest, icons/, sw.js, offline.html
```

## Convenciones

- **Dinero**: siempre centavos enteros (`Cents`) en la app. Leer con `toCents(row.amount)`, escribir con `fromCents()`. Mostrar con `<Money cents>` (incluye aria-label "N pesos dominicanos").
- **Totales**: `computeBudget()` replica `categories.monthly_amount` (anual = round(/12, 2)) y las vistas `v_monthly_*`. Estados: `<80%` ok, `80–99%` warn, `>=100%` over (`usageStatus`, comparación exacta).
- **Fecha del gasto**: `todayInRD()` (`lib/dates.ts`) calcula "hoy" en `America/Santo_Domingo`; la app envia `spent_on` SIEMPRE explicito (el default `current_date` de la BD es UTC y a las 8 pm de RD ya seria "manana"). El servidor rechaza fechas futuras (segun hoy en RD).
- **Estados de uso (Dashboard)**: `dashboardStatus()` en `lib/budget.ts`: `<80%` En orden; `80%..<100%` Cerca del limite; **exactamente 100% = Pagado/Aportado** (plan cumplido, no es exceso); **solo >100% = Excedido**. Comparacion exacta en centavos. `usageStatus()` (Presupuesto) conserva `>=100%` = excedido: ver "Pendiente para Fury".
- **Sobrante proyectado**: `projectedSurplusCents()` = ingreso - suma por categoria de `max(planeado, real)`.
- **Mes**: `currentMonth()` usa `America/Santo_Domingo` (Vercel corre en UTC). Rango de gastos: `monthRange()` → `[start, end)` sobre `spent_on`.
- **Datos**: Server Components leen con `requireMembership()` (devuelve `supabase`, `user`, `coupleId`, `members`). Mutaciones con Server Actions en `actions.ts` junto a la ruta: validan con zod, filtran por `couple_id` de la sesión (además de RLS), mapean errores con `lib/errors`, y `revalidatePath('/', 'layout')`.
- **Formularios**: `useActionState` + `ActionState<K>` (`lib/action-state.ts`), `<Field>` (label visible, `aria-invalid`, `aria-describedby`), `<SubmitButton>` (deshabilitado + "Guardando..."). `noValidate` + validación zod en cliente opcional y SIEMPRE en servidor.
- **UI**: solo `lucide-react` (sin emojis), `aria-hidden` en iconos decorativos, botones solo-icono con `aria-label`. Diálogos con `lib/dialogs` (si hay un `<Sheet>` abierto, SweetAlert2 se monta dentro del `<dialog>` para quedar encima). Selects con `<Select>` (Tom Select). Zonas táctiles ≥44px (`icon-btn`, `btn-sm`, `min-h-tap`).
- **Estilos**: utilidades Tailwind sobre tokens (`bg-surface`, `text-muted`, `text-accent`, `bg-ok-soft`…) y clases de `globals.css` (`card`, `btn btn-primary|secondary|ghost`, `input`, `label`, `seg`, `badge-*`, `bar`, `icon-box`, `sticky-cta`). No hardcodear colores hex.
- **Seguridad**: solo anon key en cliente; identidad por `auth.uid()` en BD; nunca confiar en `couple_id`/`user_id` del cliente; `safeNextPath` para `?next=`; el código de invitación no se loguea ni se pone en URL.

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

## Estado del paso 4 (hawkeye)

Hecho: Dashboard, Agregar gasto, listado `/gastos` (filtros persona/categoria, editar, borrar), toast "Deshacer".
`/gastos` no esta en la barra inferior (ya tiene 4 destinos + FAB): se llega desde la tarjeta "Gastos del mes" del Dashboard.

## Pendiente para Fury (decisiones/arquitectura)

- **Regla 100%**: el Dashboard y el toast usan "exactamente 100% = Pagado/Aportado", pero `usageStatus()` (Presupuesto) y `docs/diseno/01-pantallas.md` dicen `>=100%` = excedido. Unificar (y actualizar el diseno) o dejar solo el Dashboard.
- **Agregados en cliente**: Dashboard/Presupuesto suman `expenses` del mes en la app; PostgREST limita a 1000 filas por consulta. Pasado ese volumen habria que agregar en BD (vista por categoria en una migracion nueva).
- **Fecha "Otra"**: `<input type="date">` nativo; el diseno pide Flatpickr (dependencia nueva, requiere aprobacion).
- **Toast Deshacer**: 5 s (diseno), se pausa con foco/puntero; quien use solo teclado puede perder la ventana, pero siempre puede borrar desde `/gastos`.
- "Mover al ahorro" (heroe), alertas push, Metas y cola offline de gastos: fuera de alcance de este paso.
