# Registro de comercios (DGII) para sugerir categorias

Prepara y carga el listado publico de contribuyentes de la DGII en `private.merchant_registry` (migracion 1800).
Solo se guardan comercios de 9 digitos, activos, cuyo nombre/actividad menciona un tipo de gasto conocido. Nunca cedulas.

## Pasos (repetibles; refrescar cada 1-2 meses)

1. Descarga y descomprime (la DGII lo actualiza con frecuencia; ~23 MB):
   `https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip`  ->  `TMP/DGII_RNC.TXT`
2. Prepara el CSV (en tu equipo, sin base de datos):
   ```bash
   npx tsx scripts/rnc/build-hints.ts ruta/DGII_RNC.TXT ruta/hints.csv
   ```
3. Carga a la base. La cadena de conexion (Supabase > Settings > Database > Connection string, con la clave) va SOLO en una
   variable de entorno de tu terminal; no la pegues en el chat ni la guardes en archivos:
   ```bash
   DATABASE_URL="postgresql://postgres:TU_CLAVE@HOST:5432/postgres" npx tsx scripts/rnc/load-hints.ts ruta/hints.csv --prune
   ```
   `--prune` retira los comercios que ya no estan en el archivo. Sin la bandera solo agrega y actualiza.

Cargar primero en `aduo-dev` y verificar; produccion solo con autorizacion.
