-- 2300 (v0.10.0): precios de referencia de supermercados (comparador). ENCIMA de 0100..2200. Idempotente. ASCII.
--
-- Fuente: SIDIP 3.0 (Pro Consumidor, https://sidip.gob.do), datos publicos de la canasta basica. Los carga el script
-- scripts/precios/ desde la API local de precios (carpeta aparte); la app SOLO lee. Precios en pesos dominicanos (DOP), en
-- centavos enteros como el resto de Aduo.
--
-- Seguridad: son datos publicos de referencia, no de ninguna pareja. RLS con una sola politica de LECTURA para usuarios con
-- sesion (anon no ve nada) y SIN politicas de escritura: ningun cliente puede insertar, editar ni borrar; el cargador usa la
-- conexion de administracion. Aditiva: no toca tablas ni politicas existentes. Sin backfill: nace vacia y se llena con el cargador.

create table if not exists public.price_stores (
  id   smallint primary key,
  name text not null unique,
  constraint ck_price_stores_name check (char_length(name) between 1 and 60)
);

create table if not exists public.price_products (
  id          integer primary key,
  name        text not null,
  category    text not null default '',
  -- Nombre en minusculas y sin tildes, para buscar sin importar acentos ni mayusculas.
  search_text text not null,
  constraint ck_price_products_name check (char_length(name) between 1 and 160),
  constraint ck_price_products_category check (char_length(category) <= 60)
);

-- Precio observado de un producto en un supermercado en una fecha.
create table if not exists public.price_observations (
  product_id  integer  not null references public.price_products (id) on delete cascade,
  store_id    smallint not null references public.price_stores (id) on delete cascade,
  observed_on date     not null,
  price_cents integer  not null,
  primary key (product_id, store_id, observed_on),
  constraint ck_price_observations_price check (price_cents > 0 and price_cents <= 100000000)
);

-- Promedio nacional de cada levantamiento de SIDIP (para ver como se movio el precio en el tiempo).
create table if not exists public.price_averages (
  product_id  integer not null references public.price_products (id) on delete cascade,
  observed_on date    not null,
  price_cents integer not null,
  primary key (product_id, observed_on),
  constraint ck_price_averages_price check (price_cents > 0 and price_cents <= 100000000)
);

create index if not exists idx_price_observations_store on public.price_observations (store_id);

alter table public.price_stores       enable row level security;
alter table public.price_products     enable row level security;
alter table public.price_observations enable row level security;
alter table public.price_averages     enable row level security;

revoke all on public.price_stores, public.price_products, public.price_observations, public.price_averages from public, anon, authenticated;
grant select on public.price_stores, public.price_products, public.price_observations, public.price_averages to authenticated;

drop policy if exists price_stores_read on public.price_stores;
create policy price_stores_read on public.price_stores for select to authenticated using (true);
drop policy if exists price_products_read on public.price_products;
create policy price_products_read on public.price_products for select to authenticated using (true);
drop policy if exists price_observations_read on public.price_observations;
create policy price_observations_read on public.price_observations for select to authenticated using (true);
drop policy if exists price_averages_read on public.price_averages;
create policy price_averages_read on public.price_averages for select to authenticated using (true);

-- Busqueda: productos cuyo nombre contiene TODAS las palabras (sin tildes ni mayusculas), con el supermercado mas barato.
-- Solo cuentan los precios de cada super dentro de los 21 dias previos al dato mas reciente del producto (evita comparar
-- un precio de hace meses con uno de hoy). SECURITY INVOKER: respeta RLS; vacia si la consulta tiene menos de 2 letras.
create or replace function public.price_search(p_query text)
returns table (
  product_id    integer,
  name          text,
  category      text,
  store_count   integer,
  min_cents     integer,
  max_cents     integer,
  cheapest_store text,
  observed_on   date
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select array_remove(
             string_to_array(
               regexp_replace(translate(lower(left(coalesce(p_query, ''), 80)), U&'\00E1\00E9\00ED\00F3\00FA\00FC\00F1', 'aeiouun'), '[^a-z0-9 ]', ' ', 'g'),
               ' '),
             '') as words
  ),
  hits as (
    select p.id, p.name, p.category
      from public.price_products p, q
     where cardinality(q.words) > 0
       and char_length(array_to_string(q.words, '')) >= 2
       and not exists (select 1 from unnest(q.words) w where position(w in p.search_text) = 0)
     order by p.name
     limit 40
  ),
  latest as (
    select distinct on (o.product_id, o.store_id) o.product_id, o.store_id, o.price_cents, o.observed_on
      from public.price_observations o
      join hits h on h.id = o.product_id
     order by o.product_id, o.store_id, o.observed_on desc
  ),
  recent as (
    select l.*
      from latest l
     where l.observed_on >= (select max(l2.observed_on) from latest l2 where l2.product_id = l.product_id) - 21
  )
  select h.id, h.name, h.category,
         count(r.store_id)::integer,
         min(r.price_cents)::integer,
         max(r.price_cents)::integer,
         (select s.name from recent r2 join public.price_stores s on s.id = r2.store_id
           where r2.product_id = h.id order by r2.price_cents, s.name limit 1),
         max(r.observed_on)
    from hits h
    left join recent r on r.product_id = h.id
   group by h.id, h.name, h.category
   order by h.name;
$$;

revoke all on function public.price_search(text) from public, anon;
grant execute on function public.price_search(text) to authenticated;

notify pgrst, 'reload schema';
