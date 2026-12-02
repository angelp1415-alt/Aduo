-- Prueba: plantilla sembrada. Fijos = 21,800; Variables = 28,200; sin duplicar Educacion/Escuela.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_template_totals.test.sql
-- Todo en una transaccion con ROLLBACK (no deja datos).
begin;

do $$
declare
  u1 uuid := '00000000-0000-4000-8000-0000000000a1';
  v_couple uuid;
  v_fijos numeric; v_vars numeric; v_hijo numeric; v_edu int; v_cnt int;
begin
  insert into auth.users (id, email) values (u1, 'test-a1@example.test');

  perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  set local role authenticated;

  v_couple := public.create_couple('Pareja Test', 'Ana', 50000);

  select sum(monthly_amount) into v_fijos from public.categories c
    join public.budget_groups g on g.id = c.group_id and g.couple_id = c.couple_id
   where c.couple_id = v_couple and g.kind = 'fijo';
  select sum(monthly_amount) into v_vars from public.categories c
    join public.budget_groups g on g.id = c.group_id and g.couple_id = c.couple_id
   where c.couple_id = v_couple and g.kind = 'variable';
  select sum(monthly_amount) into v_hijo from public.categories c
    join public.budget_groups g on g.id = c.group_id and g.couple_id = c.couple_id
   where c.couple_id = v_couple and g.kind = 'hijo';
  select count(*) into v_edu from public.categories
   where couple_id = v_couple and lower(name) in ('educación', 'educacion', 'escuela');
  select count(*) into v_cnt from public.categories where couple_id = v_couple;

  assert v_fijos = 21800.00, format('Fijos esperado 21800, got %s', v_fijos);
  assert v_vars  = 28200.00, format('Variables esperado 28200, got %s', v_vars);
  -- Hijo: 6000 + 2000 + 2000 + round(5000/12,2)=416.67 + round(2000/12,2)=166.67 = 10583.34
  assert v_hijo  = 10583.34, format('Hijo(a) esperado 10583.34, got %s', v_hijo);
  assert v_edu = 1, format('Educacion/Escuela debe aparecer 1 vez, got %s', v_edu);
  assert v_cnt = 14, format('14 categorias esperadas, got %s', v_cnt);

  -- Vista: total plan y sobrante = ingreso - plan
  assert (select total_planned from public.v_monthly_totals where couple_id = v_couple
          and month = date_trunc('month', current_date)::date) = 60583.34, 'total_planned';
  assert (select surplus_planned from public.v_monthly_totals where couple_id = v_couple
          and month = date_trunc('month', current_date)::date) = -10583.34, 'surplus_planned';

  -- Idempotencia de la plantilla (reejecutar no duplica)
  reset role;
  perform private.seed_couple_template(v_couple);
  assert (select count(*) from public.categories where couple_id = v_couple) = 14, 'seed idempotente';

  raise notice 'OK 01_template_totals';
end $$;

rollback;
