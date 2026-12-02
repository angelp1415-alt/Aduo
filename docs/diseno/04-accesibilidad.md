# 04 · Accesibilidad (WCAG 2.1 AA) y zonas táctiles

## Checklist de diseño (verificado en prototipos)

**Contraste** (ver tabla en `02-sistema-visual.md`)
- Texto normal >=4.5:1, texto grande y componentes UI/iconos >=3:1, en light y dark.
- Bordes de inputs con `--border-strong` (>=3:1). `--border` es solo decorativo.
- Texto de estado usa `--ok/--warn/--danger` (>=4.5:1); los rellenos de barra (`--warn-fill`) cumplen 3:1 contra la pista y siempre van acompañados de texto + icono.

**No depender del color**: estado = color + icono + palabra ("En orden", "Cerca del límite", "Excedido"); marca fija al 80% en cada barra; chip seleccionado = borde + check.

**Teclado y foco**
- Todo operable por teclado; orden de tab = orden visual. `:focus-visible` anillo 2px `--focus` + offset 2px (>=3:1 contra ambos fondos). Nunca `outline: none` sin sustituto.
- Hojas modales: `role="dialog" aria-modal="true"`, foco atrapado, Esc cierra, foco vuelve al disparador. SweetAlert2 ya cumple; configurar `returnFocus` y `focusCancel` en acciones destructivas.
- Enlace "Saltar al contenido" al inicio.

**Zonas táctiles >=44x44px** (objetivo del sistema: 48px): botones, chips, items de tab bar (alto 56px), teclas del teclado numérico (64px), X de cerrar, chevrons de mes. Separación >=8px entre objetivos adyacentes. FAB 56px.

**Semántica**
- Una `h1` por pantalla; grupos con `h2`; `nav` para tab bar con `aria-label="Principal"` y `aria-current="page"`.
- Barras: `role="progressbar"` + `aria-valuenow/min/max` + `aria-label="Fijos: 19,800 de 21,800 pesos, 91 por ciento"`.
- Alertas: `role="alert"` (excedido), `role="status"` (80%); toasts SweetAlert2 con `aria-live` por defecto.
- Cifras: `aria-label` en lenguaje natural; el símbolo `RD$` se lee "pesos dominicanos".
- Formularios: `<label for>` visible siempre; errores enlazados con `aria-describedby` e `aria-invalid`; `inputmode="decimal"`, `autocomplete="off"` en montos; validar `onBlur`.
- Idioma: `<html lang="es-DO">`.
- Iconos decorativos `aria-hidden="true"`; botones solo-icono con `aria-label`.

**Preferencias del usuario**
- `prefers-reduced-motion`: sin animación de barras/shimmer/confeti.
- `prefers-color-scheme` + conmutador manual (3 estados: Sistema / Claro / Oscuro).
- Escalado de texto: layout con `rem` y sin alturas fijas en texto; probar a 200% sin pérdida de contenido (reflow a 320px).
- Zoom permitido: **no** usar `user-scalable=no` ni `maximum-scale`.

**iOS / Android**
- `viewport-fit=cover` + `env(safe-area-inset-*)` en cabecera, tab bar y CTA fija.
- Input de monto con fuente >=16px para que Safari no haga zoom al enfocar.
- Retroalimentación háptica opcional (`navigator.vibrate` solo Android) nunca como único aviso.

## Plan de verificación (para QA)
1. axe / Lighthouse a11y >=95 en las 5 pantallas, ambos temas.
2. Recorrido solo teclado: agregar gasto completo sin ratón.
3. VoiceOver (iOS) y TalkBack (Android): leer Dashboard y guardar un gasto.
4. Zoom 200% y 320px de ancho sin scroll horizontal.
5. Verificar con herramienta de contraste cada par de la tabla de tokens.
