// Prepara el SQL de carga de los precios de referencia (migracion 2300) desde la API local de precios (SQLite).
// Uso:  node --no-warnings scripts/precios/build-sql.mjs "C:/ruta/APi/precios.db" salida.sql
// Solo toma datos reales de SIDIP (Pro Consumidor): excluye los supermercados de ejemplo. Es idempotente (upsert).
// Para no mover mucho texto, guarda por producto/supermercado solo la fecha mas reciente (dentro de 21 dias del dato mas nuevo del producto) y las ultimas 8 del promedio.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const [dbPath, outPath] = process.argv.slice(2);
if (!dbPath || !outPath) {
  console.error('Uso: node --no-warnings scripts/precios/build-sql.mjs precios.db salida.sql');
  process.exit(1);
}
const db = new DatabaseSync(dbPath, { readOnly: true });
const all = (sql, ...p) => db.prepare(sql).all(...p).map((r) => ({ ...r }));

const AVG_POINTS = 8;

const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const yymmdd = (iso) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
const cents = (n) => Math.round(Number(n) * 100);

const stores = all(
  `SELECT DISTINCT s.id, s.nombre FROM supermercados s JOIN precios p ON p.supermercado_id = s.id
    WHERE p.fuente LIKE 'SIDIP%' AND s.nombre NOT LIKE 'Promedio%' ORDER BY s.nombre`,
);
const products = all(`SELECT DISTINCT p.id, p.nombre, p.categoria FROM productos p JOIN precios x ON x.producto_id = p.id
                       WHERE x.fuente LIKE 'SIDIP%' ORDER BY p.id`);
const storeIds = new Set(stores.map((s) => s.id));
const prodIds = new Set(products.map((p) => p.id));

// Observaciones por supermercado: las OBS_DATES fechas mas recientes de cada producto+super.
const rows = all(
  `SELECT producto_id, supermercado_id, fecha, precio FROM precios
    WHERE fuente LIKE 'SIDIP%' AND precio > 0 ORDER BY producto_id, supermercado_id, fecha DESC, id DESC`,
).filter((r) => storeIds.has(r.supermercado_id) && prodIds.has(r.producto_id));
// Ultimo precio de cada producto+super; se descartan los de mas de 21 dias antes del dato mas nuevo del producto
// (igual que public.price_search()), y se agrupan por producto y fecha para ocupar poco texto.
const latest = new Map(); // "pid|sid" -> fila mas reciente
for (const r of rows) {
  const k = r.producto_id + '|' + r.supermercado_id;
  if (!latest.has(k)) latest.set(k, r); // rows viene ordenado por fecha DESC
}
const maxDate = new Map();
for (const r of latest.values()) if (!maxDate.has(r.producto_id) || r.fecha > maxDate.get(r.producto_id)) maxDate.set(r.producto_id, r.fecha);
const DAY = 86400000;
const byLine = new Map(); // "pid|yymmdd" -> [sid=cents]
for (const r of latest.values()) {
  if (Date.parse(maxDate.get(r.producto_id)) - Date.parse(r.fecha) > 21 * DAY) continue;
  const lk = r.producto_id + '|' + yymmdd(r.fecha);
  byLine.set(lk, [...(byLine.get(lk) ?? []), r.supermercado_id + '=' + cents(r.precio)]);
}
const obsText = [...byLine.entries()].map(([k, v]) => k + '|' + v.join(',')).join('\n');

// Promedio nacional: ultimos AVG_POINTS levantamientos de cada producto.
const avgRows = all(
  `SELECT p.producto_id, p.fecha, p.precio FROM precios p JOIN supermercados s ON s.id = p.supermercado_id
    WHERE s.nombre LIKE 'Promedio%' AND p.precio > 0 ORDER BY p.producto_id, p.fecha DESC, p.id DESC`,
).filter((r) => prodIds.has(r.producto_id));
const avgBy = new Map();
for (const r of avgRows) {
  const list = avgBy.get(r.producto_id) ?? [];
  if (list.length < AVG_POINTS && !list.some((x) => x.fecha === r.fecha)) list.push(r);
  avgBy.set(r.producto_id, list);
}
const avgText = [...avgBy.entries()]
  .map(([pid, list]) => `${pid}|${list.map((x) => `${yymmdd(x.fecha)}=${cents(x.precio)}`).join(',')}`)
  .join('\n');

const sql = `-- Carga de precios de referencia (SIDIP). Generado por scripts/precios/build-sql.mjs. Idempotente.
insert into public.price_stores (id, name) values
${stores.map((s) => `(${s.id}, ${lit(s.nombre)})`).join(',\n')}
on conflict (id) do update set name = excluded.name;

insert into public.price_products (id, name, category, search_text)
select v.id, v.name, v.category, btrim(regexp_replace(translate(lower(v.name), U&'\\00E1\\00E9\\00ED\\00F3\\00FA\\00FC\\00F1', 'aeiouun'), '[^a-z0-9 ]', ' ', 'g'))
  from (values
${products.map((p) => `(${p.id}, ${lit(p.nombre)}, ${lit(p.categoria ?? '')})`).join(',\n')}
) as v(id, name, category)
on conflict (id) do update set name = excluded.name, category = excluded.category, search_text = excluded.search_text;

insert into public.price_observations (product_id, store_id, observed_on, price_cents)
select split_part(l, '|', 1)::integer, split_part(kv, '=', 1)::smallint, to_date(split_part(l, '|', 2), 'YYMMDD'), split_part(kv, '=', 2)::integer
  from unnest(string_to_array($d$${obsText}$d$, E'\\n')) as l,
       unnest(string_to_array(split_part(l, '|', 3), ',')) as kv
 where l <> ''
on conflict (product_id, store_id, observed_on) do update set price_cents = excluded.price_cents;

insert into public.price_averages (product_id, observed_on, price_cents)
select split_part(l, '|', 1)::integer, to_date(split_part(kv, '=', 1), 'YYMMDD'), split_part(kv, '=', 2)::integer
  from unnest(string_to_array($d$${avgText}$d$, E'\\n')) as l,
       unnest(string_to_array(split_part(l, '|', 2), ',')) as kv
 where l <> ''
on conflict (product_id, observed_on) do update set price_cents = excluded.price_cents;
`;
fs.writeFileSync(outPath, sql);
console.log(`${stores.length} supermercados, ${products.length} productos, ${byLine.size} lineas de precios, ${avgBy.size} series -> ${outPath} (${sql.length} bytes)`);

// Salidas alternativas con las mismas filas: JSON (para cargar con un script) y CSV por tabla (para importar desde el panel).
//   node ... build-sql.mjs precios.db salida.sql  ->  salida.sql + salida.json + salida.<tabla>.csv
const norm = (s) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').trim();
const data = {
  stores: stores.map((s) => ({ id: s.id, name: s.nombre })),
  products: products.map((p) => ({ id: p.id, name: p.nombre, category: p.categoria ?? '', search_text: norm(p.nombre) })),
  observations: [...latest.values()]
    .filter((r) => Date.parse(maxDate.get(r.producto_id)) - Date.parse(r.fecha) <= 21 * DAY)
    .map((r) => ({ product_id: r.producto_id, store_id: r.supermercado_id, observed_on: r.fecha, price_cents: cents(r.precio) })),
  averages: [...avgBy.entries()].flatMap(([pid, list]) =>
    list.map((x) => ({ product_id: pid, observed_on: x.fecha, price_cents: cents(x.precio) })),
  ),
};
fs.writeFileSync(outPath.replace(/\.sql$/, '') + '.json', JSON.stringify(data));
const csvCell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
for (const [name, rows2] of Object.entries({
  price_stores: data.stores,
  price_products: data.products,
  price_observations: data.observations,
  price_averages: data.averages,
})) {
  const cols = Object.keys(rows2[0]);
  fs.writeFileSync(
    `${outPath.replace(/\.sql$/, '')}.${name}.csv`,
    [cols.join(','), ...rows2.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n',
  );
}
console.log(`filas: ${data.stores.length} + ${data.products.length} + ${data.observations.length} + ${data.averages.length}`);
