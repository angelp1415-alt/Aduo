# Auditoria de seguridad 04 - Invitacion por enlace y registro sin confirmacion de correo

Fecha: 2026-12-02. Alcance ACOTADO: flujo de invitacion por enlace (`src/lib/invite-link.ts`, `src/app/(auth)/unirse/**`,
`src/app/(auth)/actions.ts`, `src/app/onboarding/enlace/route.ts`, `src/app/onboarding/page.tsx`, `src/app/(app)/pareja/invitar/*`,
`src/lib/routes.ts`, `src/proxy.ts`, `next.config.ts`), `src/app/auth/callback/route.ts` (por el analisis de login CSRF), registro
sin confirmacion de correo (decision del usuario), `npm audit` y secretos.
No se repiten hallazgos de `auditoria-01.md` (M-1 limite de intentos, M-4 rate limit/CAPTCHA, L-1 cookies de sesion, L-5 hash),
`auditoria-02.md` (L-2 `cross-spawn`) ni `auditoria-03.md`: se citan.
Sin Supabase real: la parte de Auth/BD es revision por lectura (ver "No verificado en vivo").

## Resumen

| # | Severidad | Hallazgo | Estado |
|---|---|---|---|
| M-1 | Media | Login CSRF via `/auth/callback?token_hash=...&type=magiclink` (GET en nuestro dominio deja a la victima con la sesion del atacante) | CORREGIDO (app) |
| L-1 | Baja | Intencion de union no atada al usuario y sobreviviente en `/onboarding` con pareja y tras logout: otra cuenta del mismo navegador se unia sin confirmar | CORREGIDO (app) |
| L-2 | Baja | Registro sin confirmacion: pre-registro de correos ajenos, correo mal escrito sin recuperacion y enumeracion en registro | DECISION (config Supabase) |
| I-1 | Info | Fuerza bruta de codigos con muchas cuentas: impacto real despreciable; el coste real es abuso de registro | Recomendacion |
| I-2 | Info | Sustitucion de la invitacion por navegacion de nivel superior desde otro sitio (cookie swap) y ausencia de "quien te invita" | Recomendacion |
| I-3 | Info | El codigo viaja en la ruta del primer GET: logs de acceso (Vercel) e historial | Aceptado (un uso, 48 h) |
| I-4 | Info | CSRF de Server Actions, clickjacking, GET con efectos, vistas previas, cache, redirects abiertos, oraculos: sin hallazgos | - |
| I-5 | Info | Secretos y `npm audit`: sin secretos en arbol ni historial; `cross-spawn` sigue (ya en auditoria-02 L-2) | - |

No hay hallazgos Criticos ni Altos.

## Medio

### M-1 Login CSRF por `token_hash` en `/auth/callback` - CORREGIDO

- Evidencia (antes del fix): `src/app/auth/callback/route.ts:7` aceptaba
  `['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email']` y `:27-31` llamaba a `verifyOtp({ token_hash, type })`
  en un GET sin ningun estado ligado al navegador.
- Ataque: el proveedor Email de Supabase permite a cualquiera, con la anon key publica, pedir un magic link (`/auth/v1/otp`) o un
  reset (`/auth/v1/recover`) para SU propia cuenta. El atacante copia el `token_hash` de su correo y envia a la victima
  `https://<app>/auth/callback?token_hash=<suyo>&type=magiclink&next=/onboarding` (enlace en nuestro dominio, parece legitimo).
  El GET deja en el navegador de la victima la sesion del ATACANTE (reemplaza la suya si la tenia). En una app de finanzas de pareja:
  la victima ve "Empecemos", crea "su" pareja o anota gastos/ingresos, y el atacante (que conoce la contrasena) lo lee todo despues.
  La app no envia nunca magic links, OTP, invitaciones de admin, reset ni cambio de correo: esos tipos solo servian al atacante.
- Respuesta a la pregunta de la mision ("¿login CSRF + unirse a su pareja?"): por los formularios NO (Server Actions con chequeo
  Origin/Host, ver I-4); por este callback SI se podia iniciar sesion en la cuenta del atacante; si esa cuenta ya estaba en la pareja
  del atacante, la victima trabajaba dentro de ella. Tras L-1, una invitacion/intencion pendiente de la victima tampoco se aplica a
  la cuenta del atacante (la intencion lleva el id de la victima).
- Fix (`src/app/auth/callback/route.ts:7-17`):
  ```ts
  // antes
  const OTP_TYPES = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email'];
  // despues: solo lo que la app envia (confirmacion de registro con plantilla token_hash, si se reactiva)
  const OTP_TYPES: readonly EmailOtpType[] = ['signup'];
  ```
  La rama `?code=` (PKCE, plantilla por defecto) no cambia: exige el `code_verifier` guardado en el navegador que inicio el flujo,
  asi que un `code` ajeno falla.
- Residual: con "Confirm email" reactivado y plantilla token_hash, un atacante puede registrar una cuenta NUEVA y mandar su enlace
  `type=signup` (login CSRF a una cuenta vacia). Mitigacion si se reactiva: usar la plantilla por defecto (PKCE) y no token_hash.
  Si se agrega recuperacion de contrasena: anadir `'recovery'` y que el callback lleve a una pantalla que pida la contrasena nueva
  mostrando el correo de la cuenta (la victima ve que no es la suya).

## Bajo

### L-1 Intencion de union no atada al usuario y no limpiada - CORREGIDO

- Evidencia (antes del fix):
  - `src/app/onboarding/page.tsx:24-25`: con pareja redirigia a `/` ANTES de mirar las cookies. Quien ya tenia pareja y entraba desde
    `/unirse` ("Ya tengo cuenta", `next=/onboarding`) dejaba vivas `pareja_invite` (1 h) y `pareja_invite_intent` (15 min).
  - `src/app/(auth)/actions.ts:84-90` (`logoutAction`) no borraba ninguna de las dos.
  - El valor de la intencion era el literal `'1'` (`invite-link.ts:22` antes del fix): valia para CUALQUIER cuenta.
- Impacto concreto (telefono/tablet compartido): A (con pareja) abre el enlace, entra desde `/unirse`, va al inicio y cierra sesion.
  En los 15 min siguientes B inicia sesion o se registra por `/login` o `/registro` normales (sin pareja) -> `/` -> `/onboarding` ->
  `join-now` -> `/onboarding/enlace` llama a `accept_invitation`: B queda unido a la pareja que invito a A sin ver nunca la
  confirmacion. Rompe la invariante del diseno ("sin intencion explicita no se une"), pero exige mismo navegador y ventana corta.
- Fix:
  - `src/lib/invite-link.ts:23-43`: `inviteIntentValue(userId)` (el valor de la cookie es el uuid del usuario que expreso la intencion)
    y `hasInviteIntent(cookie, userId)`; el antiguo `'1'` deja de valer.
  - `src/app/(auth)/actions.ts:27-35,50,74`: `markJoinIntent(raw, data.user?.id)` tras login/registro con exito.
  - `src/app/(auth)/unirse/actions.ts:28-31`: "Si, unirme" fija la intencion con `user.id`.
  - `src/app/(auth)/unirse/page.tsx:32`, `src/app/onboarding/page.tsx:36`, `src/app/onboarding/enlace/route.ts:30-44`: comparan con el
    usuario de la sesion.
  - `src/app/onboarding/page.tsx:25-30`: con pareja Y cookie de invitacion -> `/onboarding/enlace` (rama `already-in-couple`: borra
    ambas cookies y muestra "Ya perteneces a una pareja.", el comportamiento ya documentado para `/unirse`).
  - `src/app/(auth)/actions.ts:92-95`: `logoutAction` borra ambas cookies.
  - Pruebas: `src/lib/invite-link.test.ts` bloque "intencion atada al usuario".
- Nota: el id no necesita firma. La cookie es httpOnly, la fija solo el servidor, y para "plantarla" desde otro origen haria falta
  cookie tossing desde un subdominio hermano (ver I-2) y ademas conocer el uuid de la victima.

### L-2 Registro sin confirmacion de correo (decision del usuario) - DECISION / configuracion

Riesgos concretos en ESTA app (no hay flujo de recuperacion de contrasena en la UI; `/auth/v1/recover` si existe en la API):

1. **Pre-registro de un correo ajeno**: cualquiera registra `persona@...` con su contrasena. La persona real recibe
   "Ya existe una cuenta con ese correo." y no puede usar su correo. Si algun dia se habilita recuperar contrasena y la persona la
   usa, el atacante conserva sus refresh tokens (Supabase no revoca otras sesiones al cambiar la contrasena) y sigue leyendo la
   pareja en la que la victima empiece a trabajar (pre-hijacking clasico).
2. **Correo mal escrito**: la cuenta funciona, pero el dueno real del buzon equivocado puede pedir un reset por la API
   (`/auth/v1/recover` con la anon key) o recibir uno pedido por un tercero, y con el enlace tomar la cuenta y ver las finanzas
   de la pareja. Y el usuario legitimo no puede recuperar su contrasena.
3. **Enumeracion de correos**: `signupAction` muestra "Ya existe una cuenta con ese correo." (`src/lib/errors.ts:20-21`). Con la
   confirmacion apagada Supabase lo revela igualmente en `/auth/v1/signup`, asi que ocultarlo en la app no sirve. El login es
   uniforme ("Correo o contrasena incorrectos.").
4. **Registro masivo**: crear cuentas es una sola llamada; cada cuenta puede `create_couple` (siembra categorias) e intentar
   `accept_invitation`. Ver I-1 (fuerza bruta) y auditoria-01 M-4 (CAPTCHA).

Configuracion minima recomendada en Supabase Auth (no requiere codigo salvo CAPTCHA):
- **Si la app es solo para su pareja: desactivar "Allow new users to sign up" en cuanto ambos esten registrados.** Elimina 1, 3
  y 4 y el escenario de I-1 por completo. Es la mitigacion de mayor efecto y coste cero.
- Minimum password length = **8** (la app ya exige 8 con zod; Supabase por defecto acepta 6 por la API directa). Opcional:
  "Lowercase, uppercase letters and digits".
- **Secure email change** = ON y **Secure password change** = ON.
- **Anonymous sign-ins = OFF** (por defecto lo esta): un usuario anonimo tiene rol `authenticated` y podria llamar a
  `create_couple`/`accept_invitation` sin correo.
- Email OTP expiration <= 3600 s (acota M-1 residual).
- CAPTCHA (Turnstile/hCaptcha) en registro/login: ya recomendado en auditoria-01 M-4; si se activa en Supabase hay que pasar
  `captchaToken` desde `SignupForm`/`LoginForm` (cambio de codigo pendiente de esa decision).
- **No** bajar mucho el rate limit por IP de sign-ups: `signupAction` corre en el servidor, Supabase ve la IP de Vercel para todos
  los usuarios de la app (auditoria-01 M-4); un limite bajo se vuelve un limite global.
- Si mas adelante se reactiva "Confirm email", el codigo ya soporta ambos modos (y M-1 queda acotado a `type=signup`).

Cambio de codigo necesario hoy: ninguno adicional. Recomendado a futuro (no aplicado, cambia UX): mostrar el correo de la
cuenta en algun lugar visible (ajustes/perfil) para detectar un correo mal escrito pronto.

## Informativo

### I-1 Fuerza bruta de codigos con muchas cuentas

- `accept_invitation` (0900, `...000900...sql:126-189`) registra un fallo para TODO codigo que no casa (inexistente, usado,
  vencido, malformado; formato valido pero inexistente tambien cuenta: rama `v_inv.id is null`), con advisory lock por usuario.
  La app no llama a la RPC si el formato de la cookie es invalido (`enlace/route.ts:55-57`), sin efecto de seguridad.
- El limite es por usuario (auditoria-01 M-1 ya lo nota). Cuenta realista con registro sin confirmacion y el rate limit por IP por
  defecto de Supabase (~30 registros/5 min/IP = 360/h): las cuentas se ACUMULAN y cada una prueba 20 codigos/h. En 48 h con una IP:
  ~17 000 cuentas y ~8e6 intentos. Espacio 32^10 ~ 1.13e15. Con K invitaciones vivas a la vez, P(acierto) ~ 7e-9 x K
  (K = 1000 -> ~7e-6; con 1000 IPs ~7e-3). Antes de eso el proyecto choca con el cupo de usuarios/MAU y de BD.
- Conclusion: el riesgo de adivinar es despreciable; el coste real es el abuso de registro (filas en `auth.users`, parejas sembradas,
  `private.invitation_attempts`). Mitigacion minima recomendada, por orden: (1) cerrar registros si la app es privada (L-2),
  (2) CAPTCHA en registro (M-4), (3) opcional en BD (migracion futura, no necesaria hoy): exigir cuenta con antiguedad minima
  (`auth.users.created_at < now() - interval '1 minute'`) o un tope global de fallos por minuto en `accept_invitation`. El tope
  global no se recomienda: un atacante lo usaria para bloquear a los usuarios legitimos.

### I-2 Sustitucion de la invitacion desde otro sitio y "quien te invita"

- `GET /unirse/<codigo>` es una navegacion de nivel superior: una pagina ajena puede redirigir a la victima a
  `/unirse/<CODIGO DEL ATACANTE>` y sobrescribir `pareja_invite` (SameSite=Lax se envia/guarda en navegaciones top-level). El handler
  borra la intencion (bien), asi que no hay union automatica: la victima ve la misma pantalla "Te invitaron..." y, si se registra
  desde ahi, se une a la pareja del atacante creyendo que es la de su pareja. Requiere que la victima visite la pagina del atacante
  entre abrir el enlace legitimo y registrarse. Ademas, cualquier enlace de invitacion equivale, por diseno, a "compartir mis
  finanzas con quien me lo mando".
- No se muestra quien invita (correcto: mostrarlo antes de unir convertiria `/unirse` en un oraculo publico de codigos).
  Recomendacion de UX/seguridad: tras unir, `/onboarding/perfil` deberia mostrar "Te uniste a la pareja de <nombre del otro
  miembro>" y ofrecer salir si no es quien esperaba (hoy no hay RPC para abandonar una pareja: decision de producto).
- Cookie tossing: en `*.vercel.app` no aplica (sufijo publico). Con dominio propio, si hubiera subdominios controlados por terceros,
  usar prefijo `__Host-` en ambas cookies (exige `Secure`; Chrome lo acepta en localhost).

### I-3 El codigo en la ruta del primer GET

- `/unirse/<CODIGO>` aparece en logs de acceso (Vercel runtime/request logs registran la ruta), en el historial del navegador
  (la URL original de una redireccion puede quedar registrada) y en el servidor de vista previa de la app de mensajeria.
  Mitigado por: un solo uso, 48 h, `Referrer-Policy: no-referrer` y `Cache-Control: no-store` en la respuesta, redireccion inmediata
  a `/unirse` sin codigo. Alternativa (no recomendada ahora, cambia el diseno): codigo en el fragmento `#` (no llega al servidor) y un
  POST desde JS.

### I-4 Revisado sin hallazgos

- **CSRF de Server Actions (Next 16.4.6)**: `node_modules/next/dist/server/app-render/action-handler.js:436-456` rechaza si `Origin`
  no coincide con `Host`/`X-Forwarded-Host` (`Origin: null` tambien se rechaza); no hay `serverActions.allowedOrigins`. Un sitio
  ajeno no puede enviar `loginAction`/`signupAction` con `fromInvite=1` ni `confirmJoinAction`. Sin `Origin` (peticion manual) se
  permite, pero esa peticion no lleva cookies de la victima. El campo `fromInvite` solo lo controla quien rellena el formulario en
  nuestro origen; sin XSS (CSP + auditoria-01 H-1) un tercero no lo puede forzar, y ademas exige la cookie de invitacion.
- **Clickjacking**: `frame-ancestors 'none'` + `X-Frame-Options: DENY` en todas las rutas, incluida `/unirse` y `/unirse/:codigo`
  (la regla especifica solo anade Referrer-Policy/Cache-Control; verificado con curl, ver resultados).
- **GET con efectos**: `GET /unirse/<codigo>` no toca la BD (no importa Supabase); solo fija/borra cookies. Un bot de vista previa
  (WhatsApp) recibe la cookie en SU navegador y no consume la invitacion. `GET /onboarding/enlace` si llama a `accept_invitation`,
  pero solo con sesion + sin pareja + invitacion + intencion del MISMO usuario, que solo nacen de acciones POST del usuario y se
  consumen en la misma cadena de redirecciones; un GET forzado desde otro sitio sin esas cookies no hace nada.
- **Cookies**: httpOnly, SameSite=Lax, Secure en produccion, path=/, 1 h / 15 min; borrado en todas las ramas que corresponden y
  ahora tambien en logout (L-1). Se envian a todas las rutas de la app (path=/ es necesario: se leen en `/unirse`, `/onboarding`,
  `/onboarding/enlace` y en las Server Actions); nunca a Supabase (otro origen).
- **Redirects abiertos**: los destinos se construyen con `request.nextUrl` (mismo origen) + rutas fijas; `?aviso=` y `?enlace=` son
  claves de una allowlist y nunca se reflejan; `next` del login embebido es fijo y pasa por `safeNextPath`.
- **Oraculos**: inexistente/usado/vencido/malformado devuelven el mismo `NULL` y el mismo mensaje; `/unirse` nunca consulta la BD
  por el codigo. Timing: la diferencia entre "hash no existe" y "existe pero vencido" es un UPDATE sin filas en ambos casos.
- **Cache**: route handlers dinamicos + `no-store`; `/unirse` lee cookies (dinamica).

### I-5 Secretos y dependencias

- `.env.local` ignorado (`.gitignore:18`, `git check-ignore` OK); solo `.env.example` versionado. Los valores de `.env.local` no
  aparecen en el arbol ni en `git log --all -p` (comparacion sin imprimir valores; `NEXT_PUBLIC_SITE_URL` es localhost). Sin JWT,
  `sb_secret_`, `sk_live/test_` ni `AKIA` en arbol ni historial. `.next/` solo contiene la clave publishable (esperado) y textos de la
  libreria que mencionan `sb_secret_`.
- `npm audit`: 1 critica, `cross-spawn` 7.0.0-7.0.6 (ya en auditoria-02 L-2; dependencia de desarrollo).

## Fixes aplicados (archivos)

- `src/app/auth/callback/route.ts` (M-1)
- `src/lib/invite-link.ts`, `src/lib/invite-link.test.ts` (L-1)
- `src/app/(auth)/actions.ts`, `src/app/(auth)/unirse/actions.ts`, `src/app/(auth)/unirse/page.tsx`, `src/app/onboarding/page.tsx`,
  `src/app/onboarding/enlace/route.ts` (L-1)

Sin migracion nueva: ningun hallazgo requiere cambio de esquema.

## No verificado en vivo

- Todo lo que depende de Supabase: login/registro reales, `accept_invitation`, que la cookie de intencion con uuid se fije y
  compare bien tras `signInWithPassword`/`signUp` reales, el redirect `already-in-couple` desde `/onboarding`.
- M-1: que `verifyOtp({ type: 'signup' })` rechace un `token_hash` de magic link de una cuenta ya confirmada (segun GoTrue busca solo
  por `confirmation_token`; no probado) y que el ataque original funcionara contra este proyecto.
- Configuracion real del panel de Supabase (Allow signups, anonymous sign-ins, longitud minima, secure change, CAPTCHA, rate limits).
- Comportamiento real del bot de vista previa de WhatsApp (se verifico solo que el handler no toca la BD y responde 307 + cookie).
- Que hay en los logs de Vercel.

## Resultados de verificacion (reales, 2026-12-02)

- `npm run lint`: OK (0 errores). `npx tsc --noEmit`: OK. `npm test`: 15 archivos, **209 pruebas OK**.
- `npm run build`: OK (Next 16.4.6, 16 rutas). (Un primer intento fallo por OTRO `next build` en curso en el mismo repo; se espero a
  que terminara y se repitio.)
- `npm audit`: 1 critica (`cross-spawn`, ya conocida).
- `next start -p 3157` + curl (sin sesion; no se llamo a Supabase):
  - `GET /unirse/ABCDE23456` -> 307 a `/unirse`; `Set-Cookie: pareja_invite=...; Max-Age=3600; Secure; HttpOnly; SameSite=lax`,
    borra `pareja_invite_intent`; `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Frame-Options: DENY`,
    CSP `frame-ancestors 'none'`. Sin acceso a BD.
  - `GET /unirse/abc-123` -> 307 a `/unirse` y borra ambas cookies (sin eco).
  - `GET /unirse` con cookie y sin sesion -> 200, "Te invitaron a una pareja", el codigo NO aparece en el HTML, `fromInvite` presente,
    XFO DENY.
  - `GET /onboarding/enlace` sin sesion (aun con ambas cookies) -> 307 a `/login?next=%2Fonboarding%2Fenlace` (no une).
  - `GET /auth/callback?token_hash=x&type=magiclink` y `type=recovery` -> 307 a `/login?error=enlace` sin llamar a `verifyOtp` (M-1).
  - `POST /unirse` con `Origin: https://evil.example` y cabecera `Next-Action` -> 500 y log "does not match `origin` ...
    Aborting" / "Invalid Server Actions request" (CSRF de Server Actions activo).

## Decisiones para el usuario

1. Si la app es solo para ustedes dos: desactivar "Allow new users to sign up" en Supabase una vez registrados ambos (L-2, I-1).
2. Ajustes de Auth de L-2: longitud minima 8, Secure email/password change ON, Anonymous sign-ins OFF.
3. CAPTCHA (auditoria-01 M-4) si la app sera publica.
4. Reactivar "Confirm email" cerraria L-2 (pre-registro, typos, enumeracion); la app ya soporta ambos modos.
5. Producto: mostrar a quien se unio y permitir salir de una pareja (I-2).
