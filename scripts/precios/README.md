# Precios de referencia (comparador de supermercados)

Carga en `price_stores`, `price_products`, `price_observations` y `price_averages` (migracion 2300) los precios de la canasta
basica publicados por SIDIP (Pro Consumidor, https://sidip.gob.do). La app solo lee esas tablas.

La fuente es la API local de precios (carpeta aparte, `Desktop/APi`): su script `npm run sidip` descarga los precios y
`npm run import` los guarda en `precios.db`. Esta carpeta convierte esa base en filas listas para Supabase.

## Pasos (repetibles; SIDIP publica cada semana o cada pocas semanas)

1. Actualiza la base de la API (en su carpeta): `npm run sidip` y luego `npm run import -- datos/sidip-supermercados.csv`
   (y el archivo `sidip-supermercados-establecimientos.csv` para los precios por supermercado).
2. Genera los archivos de carga (en esta carpeta del proyecto):
   ```bash
   node --no-warnings scripts/precios/build-sql.mjs "C:/ruta/APi/precios.db" salida.sql
   ```
   Crea `salida.sql` (SQL idempotente: se puede ejecutar de nuevo sin duplicar) y, con las mismas filas, `salida.json` y un
   CSV por tabla (`salida.price_stores.csv`, ...).
3. Carga en la base: pega `salida.sql` en el SQL Editor de Supabase, o importa los 4 CSV desde el panel (Table Editor >
   Import data, en este orden: stores, products, observations, averages).

Cargar primero en `aduo-dev` y verificar; produccion solo con autorizacion.

## Que se guarda
- Solo datos reales de SIDIP (se excluyen los supermercados de ejemplo de la API).
- Por producto y supermercado, el precio mas reciente (si es de hasta 21 dias antes del dato mas nuevo del producto).
- Del promedio nacional, los ultimos 8 levantamientos de cada producto.
