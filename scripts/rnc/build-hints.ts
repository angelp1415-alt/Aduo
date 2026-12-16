/**
 * Prepara el listado publico de contribuyentes de la DGII para sugerir categorias (v0.5.0).
 *
 * Uso:   npx tsx scripts/rnc/build-hints.ts <DGII_RNC.TXT> <salida.csv>
 * Fuente: https://dgii.gov.do/app/WebApps/Consultas/RNC/DGII_RNC.zip  (descomprime TMP/DGII_RNC.TXT; esta en latin1)
 *
 * Se queda SOLO con comercios de 9 digitos, ACTIVOS y cuyo nombre/actividad menciona un tipo de gasto conocido
 * (src/lib/merchant-registry.ts). Nunca cedulas ni personas sin nombre comercial. Escribe un CSV rnc,label,activity.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { buildHintRow, hintToCsv } from '../../src/lib/merchant-registry';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Uso: npx tsx scripts/rnc/build-hints.ts <DGII_RNC.TXT> <salida.csv>');
  process.exit(1);
}

async function main() {
  const rl = createInterface({ input: createReadStream(input!, { encoding: 'latin1' }), crlfDelay: Infinity });
  const out = createWriteStream(output!, { encoding: 'utf8' });
  out.write('rnc,label,activity\n');
  let total = 0;
  let kept = 0;
  let withLabel = 0;
  const seen = new Set<string>();
  for await (const line of rl) {
    total++;
    const hint = buildHintRow(line);
    if (!hint || seen.has(hint.rnc)) continue;
    seen.add(hint.rnc);
    kept++;
    if (hint.label) withLabel++;
    out.write(hintToCsv(hint) + '\n');
  }
  await new Promise<void>((resolve) => out.end(resolve));
  process.stdout.write(`Lineas leidas: ${total}` + '\n');
  process.stdout.write(`Comercios guardados: ${kept} (${withLabel} con nombre de negocio)` + '\n');
}

void main();
