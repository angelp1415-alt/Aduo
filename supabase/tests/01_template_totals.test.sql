-- Prueba: plantilla sembrada (desde 0700: TODO en cero). Fijos = 0; Variables = 0; Hijo(a) = 0; 14 categorias;
-- sin duplicar Educacion/Escuela; plantilla idempotente y sin pisar montos del usuario.
-- Ejecutar: psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/01_template_totals.test.sql
-- Requiere migraciones 0100..0700 aplicadas. Todo en una transaccion con ROLLBACK (no deja datos).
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

  assert v_fijos = 0, format('Fijos esperado 0, got %s', v_fijos);
  assert v_vars  = 0, format('Variables esperado 0, got %s', v_vars);
  assert v_hijo  = 0, format('Hijo(a) esperado 0, got %s', v_hijo);
  assert v_edu = 1, format('Educacion/Escuela debe aparecer 1 vez, got %s', v_edu);
  assert v_cnt = 14, format('14 categorias esperadas, got %s', v_cnt);

  -- Ningun monto planeado distinto de 0 (ni siquiera las anuales) y 3 grupos
  assert (select count(*) from public.categories where couple_id = v_couple and planned_amount <> 0) = 0,
         'todos los planned_amount deben ser 0';
  assert (select count(*) from public.budget_groups where couple_id = v_couple) = 3, '3 grupos';
  -- Se conserva la frecuencia: solo Cumpleanos y Navidad son anuales
  assert (select count(*) from public.categories where couple_id = v_couple and frequency = 'anual') = 2, '2 anuales';
  assert (select count(*) from public.categories where couple_id = v_couple and frequency = 'anual'
             and name in ('Cumpleaños', 'Navidad')) = 2, 'anuales = Cumpleaños y Navidad';

  -- Vista: plan en 0; el ingreso del mes es el base (sin ajustes) y sobrante = ingreso - 0
  assert (select total_planned from public.v_monthly_totals where couple_id = v_couple
          and month = date_trunc('month', current_date)::date) = 0, 'total_planned';
  assert (select total_income from public.v_monthly_totals where couple_id = v_couple
          and month = date_trunc('month', current_date)::date) = 50000, 'total_income = base';
  assert (select surplus_planned from public.v_monthly_totals where couple_id = v_couple
          and month = date_trunc('month', current_date)::date) = 50000, 'surplus_planned';
  -- Plan 0 => pct_used NULL (sin division por cero)
  assert (select count(*) from public.v_monthly_group_totals where couple_id = v_couple and pct_used is not null) = 0,
         'pct_used NULL con plan 0';

  -- Idempotencia de la plantilla (reejecutar no duplica ni pisa montos que el usuario ya fijo)
  update public.categories set planned_amount = 1234.00 where couple_id = v_couple and name = 'Luz';
  reset role;
  perform private.seed_couple_template(v_couple);
  assert (select count(*) from public.categories where couple_id = v_couple) = 14, 'seed idempotente';
  assert (select count(*) from public.budget_groups where couple_id = v_couple) = 3, 'seed idempotente (grupos)';
  assert (select planned_amount from public.categories where couple_id = v_couple and name = 'Luz') = 1234.00,
         'seed no pisa montos del usuario';

  raise notice 'OK 01_template_totals';
end $$;

rollback;
