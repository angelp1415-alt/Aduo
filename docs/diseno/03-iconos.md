# 03 · Iconos por categoría (Lucide)

Regla dura: **solo Lucide**, nunca emojis ni otras librerías. Paquete: `lucide-react` (tree-shaken) o sprite SVG propio; `stroke-width: 2` (1.75 en 20px), tamaños 20 (inline), 24 (filas/chips), 40 (estados vacíos). `aria-hidden="true"` cuando acompañan texto; si el icono está solo en un botón, `aria-label`.
Cuadro de icono: 40x40 (fila) o 48x48 (chip), radio 12px, fondo `--accent-soft`, trazo `--accent`. Mismo color para todas las categorías (un solo acento); la distinción es por forma, no por color.

## Grupos

| Grupo | Icono Lucide |
|---|---|
| Fijos | `house` |
| Variables | `shopping-basket` |
| Niño(a) | `baby` |
| Ahorro / metas | `piggy-bank` |

## Categorías

| Categoría | Grupo | Icono Lucide |
|---|---|---|
| Apartamento | Fijos | `building-2` |
| Luz | Fijos | `zap` |
| Internet casa | Fijos | `wifi` |
| Internet celulares | Fijos | `smartphone` |
| Alimentación | Variables | `utensils` |
| Transporte | Variables | `bus` |
| Salud / imprevistos | Variables | `heart-pulse` |
| Diversión | Variables | `smile` (alt. `ticket`) |
| Ahorro / metas | Variables | `piggy-bank` |
| Educación | Niño(a) | `graduation-cap` |
| Merienda | Niño(a) | `apple` |
| Ahorro futuro (hasta 18 años) | Niño(a) | `sprout` |
| Cumpleaños (anual) | Niño(a) | `cake` |
| Navidad (anual) | Niño(a) | `gift` |
| Otra / sin categoría | — | `circle-ellipsis` |

## Interfaz

| Uso | Icono |
|---|---|
| Inicio / Presupuesto / Agregar / Metas / Instalar (tab bar) | `house`, `wallet`, `plus`, `target`, `smartphone-nfc` o `download` |
| Estado OK | `circle-check` |
| Cerca del límite (>=80%) | `triangle-alert` |
| Excedido (>=100%) | `octagon-alert` |
| Pendiente de sincronizar / offline | `cloud-off` |
| Cerrar | `x` |
| Mes anterior / siguiente | `chevron-left` / `chevron-right` |
| Expandir grupo | `chevron-down` |
| Editar / Borrar | `pencil` / `trash-2` |
| Rubro anual prorrateado | `calendar-range` |
| Tip del día | `lightbulb` |
| Quién pagó | `user` / `users` |
| Instalar iOS: Compartir / Añadir a inicio | `share` / `square-plus` |
| Instalar Android: menú / instalar | `ellipsis-vertical` / `download` |
| Ya instalada | `badge-check` |
| Tema | `sun` / `moon` |
| Copiar enlace | `copy` |

## Diálogos y componentes de terceros
- **SweetAlert2**: `iconHtml` con el SVG de Lucide en lugar de los iconos por defecto (`success`, `warning` quedan sin uso); clases `customClass` con tokens. Helper único `appConfirm(titulo, texto, {peligro})`.
- **Tom Select**: render de opciones con icono Lucide inline (`render.option`) y agrupación `optgroup` por grupo.
- Los prototipos incluyen un sprite SVG inline con los paths de Lucide usados (sin CDN, funcionan offline y bajo CSP `script-src 'self'`).
