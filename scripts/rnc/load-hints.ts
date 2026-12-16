/**
 * Carga el CSV de scripts/rnc/build-hints.ts en private.merchant_registry (migracion 1800). Repetible (upsert por RNC).
 *
 * Uso:   DATABASE_URL="postgresql://postgres:...@...supabase.com:5432/postgres" npx tsx scripts/rnc/load-hints.ts <hints.csv> [--prune]
 *   --prune  borra los comercios que ya no estan en el archivo (para refrescar el listado completo).
 *
 * SEGURIDAD: la cadena de conexion (con la clave de la base) se pasa SOLO por variable de entorno en TU terminal
 * (Supabase > Settings > Database > Connection string). No se escribe en ningun archivo ni se comparte. Valida el formato
 * antes de insertar y usa parametros (sin concatenar texto a SQL).
 */
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

const [file, ...flags] = process.argv.slice(2);
const prune = flags.includes('--prune');
const url = process.env.DATABASE_URL;
if (!file || !url) {
  console.error('Uso: DATABASE_URL=... npx tsx scripts/rnc/load-hints.ts <hints.csv> [--prune]');
  process.exit(1);
}

const ROW = /^(\d{9}),"((?:[^"]|"")*)","((?:[^"]|"")*)"$/;
const unq = (s: string) => s.replace(/""/g, '"');

async function main() {
  const lines = readFileSync(file!, 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
  const rncs: string[] = [];
  const labels: string[] = [];
  const acts: string[] = [];
  for (const line of lines) {
    const m = ROW.exec(line);
    if (!m) throw new Error(`Linea invalida: ${line.slice(0, 80)}`);
    rncs.push(m[1]!);
    labels.push(unq(m[2]!).slice(0, 60));
    acts.push(unq(m[3]!).slice(0, 30));
  }
  process.stdout.write(`Filas a cargar: ${rncs.length}` + '\n');

  // Supabase usa una CA propia que Node no trae: se cifra la conexion pero no se verifica el certificado (script local y puntual).
  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('begin');
    const started = (await client.query('select now() as t')).rows[0].t as Date;
    const BATCH = 2000;
    for (let i = 0; i < rncs.length; i += BATCH) {
      await client.query(
        `insert into private.merchant_registry (rnc, label, activity, updated_at)
         select r, l, a, now() from unnest($1::text[], $2::text[], $3::text[]) as t(r, l, a)
         on conflict (rnc) do update set label = excluded.label, activity = excluded.activity, updated_at = now()`,
        [rncs.slice(i, i + BATCH), labels.slice(i, i + BATCH), acts.slice(i, i + BATCH)],
      );
    }
    if (prune) {
      const del = await client.query('delete from private.merchant_registry where updated_at < $1', [started]);
      process.stdout.write(`Comercios retirados: ${del.rowCount}` + '\n');
    }
    const total = (await client.query('select count(*)::int as n from private.merchant_registry')).rows[0].n as number;
    await client.query('commit');
    process.stdout.write(`Listo. Comercios en el registro: ${total}` + '\n');
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
