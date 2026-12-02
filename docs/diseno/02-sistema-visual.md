# 02 · Sistema visual

Nombre de trabajo: **Pareja** (lema: *Disciplina hoy, tranquilidad mañana*).
Dirección: cálido, doméstico, sereno. Papel crema + terracota; nada de "banco frío". Un solo acento (terracota) y una sola CTA primaria por pantalla.

## 1. Principios

1. **El número manda.** Cifras grandes en `tabular-nums`; el resto de la UI se calla.
2. **Estado nunca solo por color.** Cada estado (ok / alerta 80% / excedido 100%) lleva icono + texto + color.
3. **Una mano, un pulgar.** Acciones primarias en la mitad inferior; botón "Agregar" siempre a un toque.
4. **Light y dark diseñados juntos**, dark desaturado (no invertido), vía `prefers-color-scheme` y `data-theme` manual.

## 2. Tokens de color

Valores como variables CSS (RGB sin comas para que Tailwind use `<alpha-value>`). Ratios medidos contra el fondo indicado.

| Token | Light | Dark | Uso / contraste |
|---|---|---|---|
| `--bg` | `#FBF7F2` | `#1A1512` | Fondo de app |
| `--surface` | `#FFFFFF` | `#241E1A` | Tarjetas |
| `--surface-2` | `#F4EDE5` | `#2E2723` | Pistas de barra, inputs, chips |
| `--border` | `#E4D9CD` | `#3D342E` | Divisores (decorativo) |
| `--border-strong` | `#8C7C70` | `#8F8077` | Bordes de input (>=3:1, WCAG 1.4.11) |
| `--text` | `#2B2320` | `#F3EAE2` | 14.5:1 / 13.8:1 |
| `--text-muted` | `#665A52` | `#BDAEA3` | 6.2:1 / 7.9:1 sobre `--bg` |
| `--accent` | `#B4432A` | `#E88C6B` | Texto/botón primario. Blanco sobre light: 5.7:1; `#1A1512` sobre dark: 7.4:1 |
| `--accent-soft` | `#F8E3DB` | `#3A2620` | Fondo de chips/acento suave |
| `--on-accent` | `#FFFFFF` | `#1A1512` | Texto sobre `--accent` |
| `--ok` | `#2F7D52` | `#6FC293` | Dentro de presupuesto (5.0:1 / 8:1) |
| `--ok-soft` | `#E3F2E9` | `#1D2E25` | |
| `--warn` | `#8A5A00` | `#F0B955` | Texto >=80% (6.1:1 / 9:1). Relleno de barra: `--warn-fill` |
| `--warn-fill` | `#E59A1F` | `#E0A23C` | Solo relleno (3:1 sobre pista) |
| `--warn-soft` | `#FBEFD5` | `#33291A` | |
| `--danger` | `#B3261E` | `#F2897F` | Texto >=100% (6.4:1 / 7.2:1) |
| `--danger-soft` | `#FBE3E0` | `#3A1F1D` | |
| `--focus` | `#1F5FBF` | `#8DB8FF` | Anillo de foco 2px + offset 2px |

Regla de acento: terracota = acción y marca. Verde/ámbar/rojo = **solo estado**, nunca decoración.

## 3. Tipografía

- Familia única (ligereza): **Nunito**, redondeada y cálida, pesos 400/600/700/800, self-hosted (`next/font/local`), fallback `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
- Base 16px, line-height 1.5 (cuerpo) / 1.2 (cifras y títulos). Nunca <12px.
- Cifras: `font-variant-numeric: tabular-nums`. Formato `RD$ 73,000` (separador de miles coma, sin decimales salvo que el usuario los capture): `Intl.NumberFormat('es-DO',{style:'currency',currency:'DOP',maximumFractionDigits:0})`.

| Rol | Tamaño/peso | Tailwind |
|---|---|---|
| Cifra héroe | 40/800 | `text-[40px] font-extrabold leading-none` |
| Título pantalla | 24/800 | `text-2xl font-extrabold` |
| Título tarjeta | 17/700 | `text-[17px] font-bold` |
| Cuerpo | 16/400 | `text-base` |
| Etiqueta / meta | 13/600 | `text-[13px] font-semibold` |
| Mínimo (chips) | 12/700 | `text-xs font-bold` |

## 4. Espaciado, forma, elevación, z-index

- Escala base 4px: 4 · 8 · 12 · 16 · 20 · 24 · 32. Gutter de pantalla 16px. Separación entre tarjetas 12px, padding de tarjeta 16px.
- Radios: `--r-sm 10px` (chips, inputs), `--r-md 16px` (tarjetas), `--r-lg 24px` (hoja inferior, héroe), `--r-full`.
- Elevación: solo 2 niveles. `--shadow-1: 0 1px 2px rgb(43 35 32 / .06), 0 4px 12px rgb(43 35 32 / .05)`; `--shadow-2` (hoja/FAB): `0 8px 24px rgb(43 35 32 / .16)`. En dark, sombra sustituida por borde `--border`.
- z-index: contenido 0 · cabecera sticky 10 · barra inferior 20 · FAB 30 · hoja/modal 40 · SweetAlert2 / toast 50 (`.swal2-container{z-index:50}`).
- Safe area: `padding-bottom: calc(env(safe-area-inset-bottom) + 8px)` en la barra inferior; `padding-top: env(safe-area-inset-top)` en cabecera; `viewport-fit=cover`. Altura mínima de barra 64px + inset.

## 5. Componentes

Todos con zona táctil >=44x44px (barra inferior 48px de alto por item), feedback `:active` (scale .98, 100ms) y estado `:focus-visible` con anillo `--focus`.

- **Botón primario**: relleno `--accent`, texto `--on-accent`, alto 52px, radio 16px, ancho completo en formularios. Durante async: `disabled` + spinner + texto "Guardando...". Uno por pantalla.
- **Botón secundario**: borde `--border-strong`, texto `--text`. **Terciario**: texto `--accent`, sin borde (alto 44px).
- **Tarjeta**: `--surface`, radio 16, `--shadow-1`, padding 16.
- **Héroe de sobrante**: tarjeta 24px radio con fondo `--accent-soft`, cifra 40px, frase "Quedan RD$ X para otros gastos, viajes o aumentar el ahorro".
- **Barra de progreso** (`role="progressbar"` con `aria-valuenow/min/max` y `aria-label`): pista `--surface-2` 10px alto, relleno según estado: <80% `--ok`, 80-99% `--warn-fill`, >=100% `--danger`. Marca fina vertical en el 80%. Junto a ella siempre: `RD$ real / RD$ plan`, `%` y un **badge de estado** con icono (circle-check / triangle-alert / octagon-alert) + texto ("En orden", "Cerca del límite", "Excedido").
- **Chip de categoría** (selector de gasto): 48x48 mínimo, icono Lucide 24px sobre `--accent-soft` + etiqueta 13px; seleccionado = borde 2px `--accent` + icono check (no solo color).
- **Teclado numérico propio**: 3x4, teclas 64px alto, `inputmode="decimal"` como fallback accesible.
- **Barra inferior (tab bar)**: 4 destinos + FAB central "Agregar": Inicio, Presupuesto, [Agregar], Metas, Instalar/Ajustes. Máx. 5 items. Activo = icono relleno suave + etiqueta `--accent` + `aria-current="page"`.
- **Alerta inline**: fondo `--warn-soft`/`--danger-soft`, icono, texto, acción "Ver". `role="status"` (80%) o `role="alert"` (100%).
- **Input**: label visible arriba (nunca solo placeholder), alto 52px, borde `--border-strong`, error debajo con causa e icono; `autocomplete`/`inputmode` correctos.
- **Select**: **Tom Select** (self-hosted) con tema propio sobre tokens; en móvil abre en hoja con búsqueda.
- **Fecha**: **Flatpickr** (locale `es`) para "Fecha" (por defecto hoy; chips "Hoy / Ayer" antes de abrirlo).
- **Tooltip**: **Tippy.js**, solo complemento (nada imprescindible en tooltip: en táctil no existe hover).
- **Diálogos**: **SweetAlert2** siempre (`erpAlert`-style helper propio `appConfirm`). Confirmar borrado: botón peligro a la derecha, cancelar por defecto con foco. Toasts: mixin `Swal.mixin({toast:true, position:'top', timer:2500})` con `padding-top: env(safe-area-inset-top)`. Nunca `alert/confirm/prompt`.
- **Skeleton**: bloques `--surface-2` con shimmer (desactivado con reduced motion).
- **Estado vacío**: icono Lucide 40px + frase de ánimo + una acción.

## 6. Movimiento

150-250ms, `ease-out` entrada / `ease-in` salida, solo `transform` y `opacity`. Barras animan `transform: scaleX` (origen izquierda) 400ms al cargar. `@media (prefers-reduced-motion: reduce)` => sin animación.

## 7. Voz y microcopy

Tuteo, dominicano neutro, cálido, sin culpa. Estados: "En orden", "Cerca del límite (80%)", "Te pasaste RD$ 200". Tips rotatorios (una tarjeta pequeña en Inicio): "Anota todos tus gastos", "No gastes todo lo que ganas", "Prioriza lo necesario", "Ahorra, aunque sea poco". Pie de marca: "Disciplina hoy, tranquilidad mañana".

## 8. Integración Tailwind (v3.4 / v4 compatible)

```js
// tailwind.config.ts (extracto)
export default {
  darkMode: ['class', '[data-theme="dark"]'], // + media query en CSS global para "auto"
  theme: {
    extend: {
      colors: {
        bg: 'rgb(var(--bg) / <alpha-value>)',
        surface: 'rgb(var(--surface) / <alpha-value>)',
        'surface-2': 'rgb(var(--surface-2) / <alpha-value>)',
        border: 'rgb(var(--border) / <alpha-value>)',
        'border-strong': 'rgb(var(--border-strong) / <alpha-value>)',
        ink: 'rgb(var(--text) / <alpha-value>)',
        muted: 'rgb(var(--text-muted) / <alpha-value>)',
        accent: { DEFAULT: 'rgb(var(--accent) / <alpha-value>)', soft: 'rgb(var(--accent-soft) / <alpha-value>)', on: 'rgb(var(--on-accent) / <alpha-value>)' },
        ok: { DEFAULT: 'rgb(var(--ok) / <alpha-value>)', soft: 'rgb(var(--ok-soft) / <alpha-value>)' },
        warn: { DEFAULT: 'rgb(var(--warn) / <alpha-value>)', fill: 'rgb(var(--warn-fill) / <alpha-value>)', soft: 'rgb(var(--warn-soft) / <alpha-value>)' },
        danger: { DEFAULT: 'rgb(var(--danger) / <alpha-value>)', soft: 'rgb(var(--danger-soft) / <alpha-value>)' },
        focus: 'rgb(var(--focus) / <alpha-value>)',
      },
      borderRadius: { sm: '10px', md: '16px', lg: '24px' },
      fontFamily: { sans: ['var(--font-nunito)', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'] },
      spacing: { safeb: 'env(safe-area-inset-bottom)', safet: 'env(safe-area-inset-top)' },
      minHeight: { tap: '44px' }, minWidth: { tap: '44px' },
    },
  },
}
```

Los tokens de referencia en CSS puro (en formato `#hex`, con el mismo nombre) están implementados en `docs/diseno/prototipo/app.css`; al portar a Next, migrar a triplete RGB en `globals.css`.

## 9. Theme color y manifest

- `theme-color`: se usa el fondo de app (no el acento) para que la barra de estado/notch se integre: `<meta name="theme-color" content="#FBF7F2" media="(prefers-color-scheme: light)">` y `#1A1512` para dark. Color de marca del icono/splash: `#B4432A`.
- Manifest listo en `public/manifest.webmanifest` (`display: standalone`, `background_color #FBF7F2`, `theme_color #FBF7F2`, iconos 192/512 any + maskable).
- iOS: `<meta name="apple-mobile-web-app-capable" content="yes">`, `apple-mobile-web-app-status-bar-style = default`, `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">` (180px; entregado).
