-- Prueba de la migracion 2300 (precios de referencia). Requiere 0100..2300 y el esquema auth de Supabase.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/18_price_reference.test.sql   (transaccion con ROLLBACK)
begin;

create function pg_temp.try_sql(q text) returns text
  language plpgsql
as $$
begin
  execute q;
  return 'ok';
exception when others then
  return sqlstate || '::' || sqlerrm;
end $$;

do $$
declare
  ua uuid := '00000000-0000-4000-8000-000023000001';
  r record;
  x text;
  n int;
begin
  insert into auth.users (id, email) values (ua, 'pr-a@example.test');

  -- Datos propios de la prueba (ids altos para no chocar con los reales).
  insert into public.price_stores (id, name) values (9001, 'Super Barato Test'), (9002, 'Super Caro Test'), (9003, 'Super Viejo Test');
  insert into public.price_products (id, name, category, search_text) values
    (9001, 'Cafe Prueba Funda 1 lb', 'Cafe', 'cafe prueba funda 1 lb'),
    (9002, 'Aceite Ñoño Prueba 1 L', 'Aceites', 'aceite nono prueba 1 l'),
    (9003, 'Producto sin precios Prueba', 'Otros', 'producto sin precios prueba');
  insert into public.price_observations (product_id, store_id, observed_on, price_cents) values
    (9001, 9001, '2026-12-02', 40000),
    (9001, 9002, '2026-12-02', 45000),
    (9001, 9002, '2026-11-20', 30000),   -- mas viejo del mismo super: se usa el mas reciente (45000)
    (9001, 9003, '2026-09-01', 10000),   -- mas de 21 dias antes del dato nuevo: no cuenta
    (9002, 9001, '2026-12-02', 20000);

  perform set_config('request.jwt.claims', json_build_object('sub', ua, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- Busqueda sin importar mayusculas ni palabras sueltas.
  select * into r from public.price_search('CAFE prueba') where product_id = 9001;
  assert r.name = 'Cafe Prueba Funda 1 lb', 'encuentra el producto';
  assert r.store_count = 2, 'cuenta solo supers recientes (2): ' || r.store_count;
  assert r.min_cents = 40000 and r.max_cents = 45000, 'min y max con el precio mas reciente de cada super';
  assert r.cheapest_store = 'Super Barato Test', 'super mas barato';
  assert r.observed_on = '2026-12-02', 'fecha del dato';

  -- Sin tildes: "nono" encuentra "Ñoño"; con tilde en la consulta tambien.
  assert (select count(*) from public.price_search('aceite nono')) >= 1, 'sin tildes';
  assert (select count(*) from public.price_search('Ñoño prueba')) >= 1, 'con eñe y tildes';

  -- Todas las palabras deben estar.
  assert (select count(*) from public.price_search('cafe inexistente')) = 0, 'todas las palabras';

  -- Producto sin precios: aparece, con 0 supers y sin precio.
  select * into r from public.price_search('sin precios prueba') where product_id = 9003;
  assert r.store_count = 0 and r.min_cents is null and r.cheapest_store is null, 'producto sin precios';

  -- Consultas demasiado cortas o vacias: nada. Comodines y comillas no rompen nada.
  assert (select count(*) from public.price_search('')) = 0, 'vacia';
  assert (select count(*) from public.price_search(null)) = 0, 'nula';
  assert (select count(*) from public.price_search('a')) = 0, 'una letra';
  assert (select count(*) from public.price_search('%_''; drop table x; --')) = 0, 'comodines y comillas';

  -- Lectura permitida a quien tiene sesion; escritura NO.
  assert (select count(*) from public.price_products where id in (9001, 9002, 9003)) = 3, 'lee productos';
  assert (select count(*) from public.price_observations where product_id = 9001) = 4, 'lee observaciones';
  x := pg_temp.try_sql($q$insert into public.price_products (id, name, search_text) values (9100, 'x', 'x')$q$);
  assert x like '42501%', 'authenticated no inserta productos: ' || x;
  x := pg_temp.try_sql($q$update public.price_observations set price_cents = 1 where product_id = 9001$q$);
  assert x like '42501%', 'authenticated no actualiza: ' || x;
  x := pg_temp.try_sql($q$delete from public.price_stores where id = 9001$q$);
  assert x like '42501%', 'authenticated no borra: ' || x;
  reset role;

  -- Sin sesion (anon): ni tablas ni funcion.
  set local role anon;
  x := pg_temp.try_sql($q$select count(*) from public.price_products$q$);
  assert x like '42501%', 'anon no lee tablas: ' || x;
  x := pg_temp.try_sql($q$select * from public.price_search('cafe')$q$);
  assert x like '42501%', 'anon no usa la busqueda: ' || x;
  reset role;

  -- Restricciones de datos.
  x := pg_temp.try_sql($q$insert into public.price_observations values (9001, 9001, '2026-12-03', 0)$q$);
  assert x like '23514%', 'precio 0 no permitido: ' || x;
  x := pg_temp.try_sql($q$insert into public.price_observations values (9999, 9001, '2026-12-03', 100)$q$);
  assert x like '23503%', 'producto inexistente no permitido: ' || x;
end $$;

rollback;
select 'OK 18_price_reference' as resultado;
