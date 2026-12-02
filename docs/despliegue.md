# Guía de puesta en marcha: Supabase + Vercel

Estado de partida: el código compila y pasa lint, tests y build, pero **ninguna migración se ha ejecutado
nunca** y la app no se ha visto con sesión real. Esta guía lleva de cero a la app funcionando en los dos
teléfonos. Los nombres de menús de Supabase y Vercel pueden variar un poco; si algo no coincide, busca la
opción por su función.

Quién hace qué: las cuentas, las claves y los despliegues los haces tú. Nunca pegues claves en chats,
commits ni capturas.

---

## 0. Requisitos

- Node.js LTS y `npm install` ya hecho en la carpeta del proyecto.
- Una cuenta gratis en Supabase y otra en Vercel.
- Un repositorio en GitHub (privado) para conectar Vercel. El `git push` lo decides y lo haces tú.

---

## 1. Crear el proyecto en Supabase

1. Crea un proyecto nuevo. Elige la región más cercana (por ejemplo, Este de EE. UU.).
2. Guarda la contraseña de la base de datos en tu gestor de contraseñas. No la usa la app.
3. En **Project Settings → API** anota:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon / publishable key** → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
4. **No uses ni copies la `service_role` key.** La app no la necesita y nunca debe ir en variables
   `NEXT_PUBLIC_*`.
5. El plan gratis pausa el proyecto tras 7 días sin actividad. Con uso diario no pasa, y si pasa se
   reactiva desde el panel.

## 2. Aplicar el esquema

Orden de aplicación (ver `supabase/README.md`): migraciones `0100` a `0600` y las correctivas que haya
añadido la revisión (`supabase/REVISION.md`).

Opción A, la más simple: abre **SQL Editor**, pega el contenido de `supabase/apply-all.sql` y ejecútalo una
sola vez.

Opción B: con la CLI de Supabase (`supabase link` + `supabase db push`). Requiere instalar la CLI; solo si
prefieres este camino.

Si una migración falla, **para** y revisa el mensaje. No ejecutes parches a mano sin guardar el error: lo
necesita quien corrija la migración.

## 3. Verificar el esquema

1. Ejecuta `supabase/verify.sql` en el SQL Editor. Cada consulta trae comentado el resultado esperado.
2. Comprobaciones críticas:
   - RLS activo en las 8 tablas.
   - `anon` sin privilegios sobre las tablas de la app.
   - `code_hash` no legible por `authenticated`.
   - El schema `private` **no** debe estar en **Settings → API → Exposed schemas**.
3. Las pruebas `supabase/tests/*.sql` están escritas para correr en una base de pruebas. No las ejecutes
   contra datos reales sin leer su cabecera (`supabase/README.md` explica cuáles necesitan roles simulados).

## 4. Configurar Auth

En **Authentication**:

| Ajuste | Valor |
|---|---|
| Site URL | `http://localhost:3000` mientras pruebas en local; la URL de Vercel en producción |
| Redirect URLs | `http://localhost:3000/auth/callback**` y `https://TU-DOMINIO/auth/callback**`. Sin comodines de dominio |
| Confirmación de correo ("Confirm email") | **Desactivada por decisión del usuario** (ver abajo). La app funciona en ambos modos |
| Mínimo de contraseña | 10 caracteres o más |
| CAPTCHA (Turnstile o hCaptcha) | Recomendado: el límite de intentos de login depende de esto (hallazgo M-4 de la auditoría) |

El correo de confirmación (si se vuelve a activar) usa `NEXT_PUBLIC_SITE_URL`; si esa URL no está en la lista de Redirect URLs, el
enlace del correo fallará.

### Decisión: "Confirm email" DESACTIVADO

Se desactiva para que quien abre un enlace de invitación cree su cuenta en segundos y quede unida a la pareja
sin salir de la app. **Es una decisión del usuario, no una recomendación de seguridad.** Riesgos que se aceptan:

- Cualquiera puede registrar cualquier correo (incluido el de otra persona): no hay verificación de que el correo sea del que se registra.
- Se pueden crear cuentas masivas o falsas sin fricción (spam de registros).
- La recuperación de contraseña depende de que el correo sea real y esté bajo control de la persona: un correo mal escrito deja la cuenta sin recuperación.
- Alguien podría "ocupar" el correo de otra persona antes de que ella se registre.

Mitigaciones recomendadas:

1. **CAPTCHA** (Turnstile o hCaptcha) en Auth: es la mitigación principal contra registros automatizados.
2. **Contraseña mínima de 10** caracteres (ajuste de Auth; el formulario hoy exige 8: subir `signupSchema` a 10 si se decide).
3. **Límites de Auth** (rate limits de sign-ups y de inicios de sesión por IP) revisados en el dashboard.
4. Poder **volver a activar** la confirmación en cualquier momento. El código ya soporta ambos modos: con confirmación activa,
   `signUp` no devuelve sesión, se muestra "Revisa tu correo" y la invitación sobrevive en una cookie (~1 h) y la intención de unirse en otra (15 min); si la persona
   confirma en el mismo navegador dentro de 15 min se une sola; si no, ve una pantalla de confirmación (o escribe el código a mano; el código sigue vigente 48 h en BD).

El código de invitación NO es una credencial de sesión: sigue siendo de un solo uso y de 48 h; unirse a una pareja no da acceso a
cuentas ajenas, solo a la pareja de la invitación.

### Invitación por enlace: ajustes de entorno

- `NEXT_PUBLIC_SITE_URL` debe estar definida en producción: el enlace `/unirse/<codigo>` se construye en el servidor con ese origen
  (nunca con cabeceras del request). Sin ella no se muestra el enlace, solo el código.
- `next.config.ts` aplica `Referrer-Policy: strict-origin-when-cross-origin` a todas las rutas, pero una regla posterior para `/unirse/:codigo` (la última que coincide gana) fija `no-referrer` y `Cache-Control: no-store`. Verificado con `next build` + `next start` + `curl -I`: la cabecera final de esa ruta es `no-referrer` (el resto conserva la global).

## 5. Variables de entorno en local

Copia el ejemplo y completa los valores:

```bash
cp .env.example .env.local
```

```
NEXT_PUBLIC_SUPABASE_URL=https://TU-PROYECTO.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=tu-anon-key
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

`.env.local` está en `.gitignore`: no se sube al repositorio. Arranca con:

```bash
npm run dev
```

## 6. Prueba local con sesión real

Con la app en `http://localhost:3000`:

1. Regístrate con tu correo (si "Confirm email" está activo, confirma el enlace).
2. Crea la pareja (el nombre de la pareja y el tuyo son obligatorios, no vienen prellenados) y comprueba que la plantilla trae 14 categorías, todas en RD$ 0.
3. En **Presupuesto**: escribe tu ingreso base y el monto de algunas categorías; el Dashboard pasa de "Empieza agregando tus ingresos" a "Define tu presupuesto" y luego al primer gasto.
4. Genera un código de invitación. Se muestra **una sola vez**; cópialo.
5. En otro navegador o ventana privada, abre el enlace generado, crea la cuenta con otro correo y comprueba que queda unida sin escribir el código (o, como respaldo, regístrate por `/registro` y usa "Tengo un código").
6. Anota un gasto desde `/gastos/nuevo` y comprueba que aparece en el Dashboard de los dos.
7. Prueba un código inválido varias veces: tras 5 fallos en 15 minutos debe bloquear temporalmente.

Anota todo lo que falle con el mensaje exacto: es lo que revisa la verificación en navegador.

## 7. Desplegar en Vercel

1. Sube el código a un repositorio de GitHub privado (tú haces el push).
2. En Vercel: **Add New → Project** y elige ese repositorio. Framework: Next.js, sin cambiar los comandos.
3. En **Settings → Environment Variables** crea las tres variables para **Production** (y Preview si la usas):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `NEXT_PUBLIC_SITE_URL` con la URL final de la app, `https://…` y sin barra final.
4. Las variables `NEXT_PUBLIC_*` se incrustan **al construir**. Si las cambias después, hay que volver a
   desplegar.
5. Con la URL asignada (`https://TU-APP.vercel.app`), vuelve a Supabase y actualiza **Site URL** y
   **Redirect URLs** (paso 4).
6. Redespliega si cambiaste `NEXT_PUBLIC_SITE_URL`.

## 8. Instalar en los teléfonos

- **Android (Chrome):** abre la URL → menú → "Instalar app", o el aviso que ofrece la propia app.
- **iPhone (Safari, obligatorio):** abre la URL → Compartir → "Añadir a pantalla de inicio".
- La página `/instalar` de la app muestra esta guía con detección del dispositivo.
- Prueba en el teléfono real: el service worker y el modo instalado no se han probado en un navegador de
  verdad todavía.

## 9. Después del despliegue

- Verificación contra la URL pública con la skill `testsprite`.
- Lista de pendientes y decisiones abiertas: `01-Proyectos/pareja-app/Tareas-Pendientes.md` en el vault.
- Pendientes de seguridad: `docs/seguridad/auditoria-01.md` (límite de intentos de login, cookies más
  estrictas, CSP con nonce).

## Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| "La app aún no está conectada a Supabase" | Falta `.env.local` o no reiniciaste `npm run dev` |
| El enlace del correo no abre la app | `NEXT_PUBLIC_SITE_URL` no está en Redirect URLs |
| Error de permisos (`permission denied`) al guardar | Migración `0300` o `0600` sin aplicar, o aplicada a medias |
| `too_many_attempts` al unirse | Se superaron 5 intentos fallidos en 15 minutos; esperar |
| Las variables nuevas no se reflejan en Vercel | Falta redesplegar tras cambiarlas |
