# 01 · Especificación de pantallas

Mobile-first 390px (probado desde 320px). Moneda `RD$` (DOP). Navegación: barra inferior de 4 destinos + FAB central (ver `02-sistema-visual.md`).
Prototipos: `docs/diseno/prototipo/*.html`. Los montos del ejemplo son de la hoja "Pareja Dominicana"; los del grupo Niño(a) y los "reales" son **ilustrativos** (la hoja no los define) y deben ser editables.

## Datos de ejemplo y fórmulas

Ingreso conjunto = Ella 33,000 + Él 40,000 = **RD$ 73,000**.

| Grupo | Planeado | Real (ejemplo) | % |
|---|---|---|---|
| Fijos | 21,800 | 19,800 | 91% |
| Variables | 28,200 | 22,800 | 81% |
| Niño(a) | 7,500 | 6,900 | 92% |
| **Total** | **57,500** | **49,500** | 86% |

Fijos: Apartamento 15,000 · Luz 2,800 · Internet casa 2,000 · Internet celulares 2,000.
Variables: Alimentación 10,000 · Transporte 6,000 · Salud/imprevistos 4,000 · Diversión 3,000 · Ahorro/metas 5,200.
Niño(a) (ejemplo): Educación 3,500 · Merienda 1,500 · Ahorro futuro 1,500 · Cumpleaños 500/mes (6,000 anual / 12) · Navidad 500/mes (6,000 anual / 12).

- **Sobrante planeado** = Ingreso − Σ planeado = 73,000 − 57,500 = **RD$ 15,500**.
- **Sobrante proyectado** (el del héroe del Dashboard) = Ingreso − Σ por categoría de `max(planeado, real)` = **RD$ 15,300** (Transporte ya excede en 200). Así nunca se promete dinero que ya se comprometió.
- % de categoría/grupo = real / planeado. Estados: `<80%` ok, `80-99%` cerca del límite, `>=100%` excedido.
- Rubros anuales: monto anual / 12 como cuota mensual; el avance se acumula (si un mes no se gasta, queda disponible para el mes del evento).

## Pantalla 1 · Dashboard (Inicio)

Objetivo: en 3 segundos saber "¿cómo vamos este mes?".

Estructura (de arriba abajo):
1. **Cabecera**: saludo ("Hola, Ella y Él"), selector de mes (chevron izq/der, 44px, texto "Noviembre 2026"), avatar de la pareja. Respeta `safe-area-inset-top`.
2. **Héroe de sobrante** (fondo `--accent-soft`): etiqueta "Ingreso conjunto RD$ 73,000" (con desglose Ella 33,000 / Él 40,000 en texto pequeño), cifra "Quedan **RD$ 15,300**" y frase "para otros gastos, viajes o aumentar el ahorro". Botón terciario "Mover al ahorro" (abre SweetAlert2 con monto).
3. **Alertas** (0..n, ordenadas por gravedad): "Transporte superó el 100%: te pasaste RD$ 200" (`role=alert`, danger); "Alimentación va en 84%" (`role=status`, warn). Descartables por mes (botón X 44px). Máximo 2 visibles + "Ver todas".
4. **Planeado vs real por grupo**: 3 tarjetas (Fijos, Variables, Niño(a)); cada una: icono + nombre, `real / planeado`, % y badge de estado, barra con marca al 80%. Toque => Presupuesto, grupo expandido.
5. **Tip del día** (rota): "Anota todos tus gastos" + enlace a Agregar. Cierre de página con el lema.

Estados: carga = skeleton de héroe y 3 tarjetas; vacío (sin gastos aún) = barras en 0% + mensaje "Anota tu primer gasto; todo suma"; error de red = banner "Sin conexión, mostrando lo último guardado" (PWA offline-first).
Interacción: pull-to-refresh nativo; FAB "Agregar" visible siempre.
Alertas push (si hay permiso): al cruzar 80% y 100% de una categoría o grupo, una vez por umbral por mes.

## Pantalla 2 · Presupuesto

Objetivo: ver y ajustar el plan por categoría.

1. Cabecera "Presupuesto de noviembre" + selector de mes.
2. **Resumen sticky** (altura 56px): "Planeado 57,500 · Ingreso 73,000 · Libre 15,500". Si planeado > ingreso, el libre pasa a rojo con icono y texto "Te pasas RD$ X del ingreso".
3. **Acordeones por grupo** (Fijos, Variables, Niño(a)): cabecera con icono, total plan, mini barra real/plan, chevron. Abiertos por defecto el grupo con alerta. Botón de 48px de alto.
4. **Fila de categoría** (alto >=56px): icono Lucide en cuadro `--accent-soft`, nombre, `real / plan` y badge de estado, barra fina. Toque abre hoja inferior "Editar categoría": monto mensual (campo numérico RD$), tipo de periodicidad (Tom Select: Mensual / Anual prorrateado), nota; si es anual muestra "RD$ 6,000 al año = RD$ 500 por mes".
5. **Ingresos**: tarjeta con Ella 33,000 / Él 40,000 editables (misma hoja).
6. Acción primaria: "Agregar categoría" (terciario) y "Guardar cambios" solo si hay cambios sin guardar (sticky, deshabilitado mientras guarda).
7. Rubros anuales muestran etiqueta "Anual / 12" con icono calendar y un tooltip Tippy (complemento) explicando el prorrateo.

Estados: error de validación inline ("Ingresa un monto mayor a 0"); borrar categoría => SweetAlert2 de confirmación ("Se conservarán tus gastos anteriores").

## Pantalla 3 · Agregar gasto (< 5 segundos)

Objetivo: monto + categoría + guardar en <=3 toques. Se abre como hoja a pantalla completa (desde FAB) con retorno predecible.

Flujo cronometrado: (1) teclado numérico ya activo, monto foco (1.5s) → (2) toque en categoría reciente/frecuente (1s) → (3) "Guardar" (0.5s). Total objetivo ~3s.

Estructura:
1. Cabecera: botón cerrar (X 44px), título "Nuevo gasto".
2. **Monto**: `RD$` + cifra 40px; `inputmode="decimal"` y teclado propio 3x4 en pantalla con teclas de 64px (alternable a teclado del sistema).
3. **Categorías** (rejilla 4 columnas, chips 48px+): primero las 8 más usadas/recientes; "Más" abre Tom Select con búsqueda agrupada por grupo. Selección con borde + check.
4. **Quién pagó**: segmentado Ella / Él (44px), recuerda el último.
5. **Fecha**: chips "Hoy" (defecto) y "Ayer" + "Otra" => Flatpickr es. **Nota** opcional (1 línea, colapsada).
6. **CTA fija inferior** (sobre safe-area): "Guardar gasto" (primario). Deshabilitado hasta tener monto > 0 y categoría. Al guardar: haptic leve, toast SweetAlert2 "Gasto guardado · Alimentación 84%" con acción "Deshacer" (5s), la hoja se cierra y el Dashboard se actualiza en optimista.
7. Alerta contextual: si el gasto empuja la categoría a >=80% o >=100%, el toast pasa a ámbar/rojo con el texto de umbral.

Offline: se encola localmente y se sincroniza (indicador "Pendiente de sincronizar" con icono cloud-off).
Errores: monto vacío => mensaje bajo el campo "Escribe cuánto gastaste"; sin categoría => "Elige una categoría".

## Pantalla 4 · Metas de ahorro

Objetivo: dar sentido al ahorro ("Ahorra, aunque sea poco").

1. Cabecera "Metas" + total ahorrado ("Llevan RD$ 34,000 ahorrados").
2. **Tarjeta de meta**: icono, nombre, `ahorrado / objetivo`, % con anillo o barra (con texto), fecha estimada ("A este ritmo: Ago 2027"), aporte mensual sugerido.
   Ejemplos: Fondo de emergencia (3 meses de gastos: 12,000/150,000), Ahorro futuro del niño(a) hasta los 18 años (1,500/mes → 324,000 a 18 años, sin interés; barra de tiempo 0-18), Viaje (otros 15,300 sobrante), Cumpleaños y Navidad (anuales prorrateados, 6,000 c/u).
3. **Aporte rápido**: botón "Aportar" por meta (44px) → SweetAlert2 con campo monto (precargado con la cuota mensual).
4. **Sugerencia de sobrante**: tarjeta "Te quedan RD$ 15,300. Si pones RD$ 2,000 en tu fondo de emergencia, lo alcanzas 3 meses antes." (cálculo ilustrativo).
5. CTA primario: "Nueva meta" (formulario: nombre, objetivo, fecha opcional, aporte mensual, icono con Tom Select).
6. Estado vacío: "Empieza con RD$ 500. Ahorra, aunque sea poco."

Celebración mínima (check animado, reduced-motion respetado) al llegar a 100%.

## Pantalla 5 · Guía de instalación PWA

Objetivo: instalar sin fricción en iPhone y Android. Detección: `navigator.userAgent` + `display-mode: standalone`; si ya está instalada, mostrar "Ya está instalada" con check y ocultar pasos.

1. Cabecera "Instala Pareja en tu teléfono" + beneficio: "Ábrela como una app, sin barra del navegador, y anota gastos en segundos".
2. **Segmentado iPhone / Android** (preseleccionado por detección; 48px).
3. **iPhone (Safari)** — pasos numerados con icono grande:
   1. Abre la app en **Safari** (no en Chrome ni dentro de otra app).
   2. Toca **Compartir** (icono share, barra inferior de Safari).
   3. Desliza y toca **Añadir a pantalla de inicio** (icono square-plus).
   4. Toca **Añadir**. Ábrela desde el nuevo icono.
   Nota: "Requiere iOS 16.4 o superior para recibir avisos". Si el navegador no es Safari, banner "Copia el enlace y ábrelo en Safari" con botón copiar.
4. **Android (Chrome)**: botón primario **Instalar app** (usa `beforeinstallprompt`; `disabled` si no está disponible, con alternativa manual): Menú ⋮ → "Instalar aplicación" / "Añadir a pantalla de inicio" → Instalar.
5. Pie: lema "Disciplina hoy, tranquilidad mañana".
6. Cada paso: texto corto (<=12 palabras), icono Lucide, y alt/aria. No usar capturas de Safari (quedan viejas); ilustración abstracta con iconos.

## Notas transversales
- Quién registró cada gasto se muestra con iniciales (Ella / Él) + color neutral, no por color solo.
- Todas las cifras con `aria-label` completo ("Quedan quince mil trescientos pesos dominicanos").
- Diálogos: SweetAlert2. Selects: Tom Select. Fechas: Flatpickr. Tooltips: Tippy. Librerías self-hosted en `public/vendor/`.
