-- Deja en CERO los montos PLANEADOS de las categorias de tu pareja.
-- Uso unico, manual: se ejecuta en el SQL Editor de Supabase (corre como postgres, sin sesion de usuario).
-- NO toca: ingresos, ajustes de ingreso, gastos registrados ni nombres de categorias.
-- Cambia solo categories.planned_amount. Es irreversible: los montos anteriores no se guardan.
--
-- ANTES DE EJECUTAR: reemplaza TU-CORREO@EJEMPLO.COM por el correo con el que te registraste (en los 2 pasos).
-- Ejecuta PRIMERO el paso 1 (solo lectura), comprueba que la pareja y los montos son los tuyos,
-- y despues ejecuta el paso 2.

-- ============================================================================
-- PASO 1 (solo lectura): que se va a poner en cero
-- ============================================================================
select cm.couple_id,
       g.name  as grupo,
       c.name  as categoria,
       c.frequency,
       c.planned_amount as monto_actual
from public.categories c
join public.budget_groups g on g.id = c.group_id and g.couple_id = c.couple_id
join public.couple_members cm on cm.couple_id = c.couple_id
join auth.users u on u.id = cm.user_id
where lower(u.email) = lower('TU-CORREO@EJEMPLO.COM')
order by g.sort_order, c.sort_order, c.name;
-- Esperado: tus 14 categorias. Si sale vacio, el correo esta mal. Si salen categorias que no son tuyas, NO sigas.

-- ============================================================================
-- PASO 2 (escribe): poner en cero
-- ============================================================================
-- Selecciona y ejecuta solo este bloque (Ejecutar seleccionado).
update public.categories c
set planned_amount = 0
where c.planned_amount <> 0
  and c.couple_id in (
    select cm.couple_id
    from public.couple_members cm
    join auth.users u on u.id = cm.user_id
    where lower(u.email) = lower('TU-CORREO@EJEMPLO.COM')
  );
-- Resultado esperado: "Success" con las filas afectadas (las que tenian monto distinto de 0).

-- ============================================================================
-- PASO 3 (solo lectura): comprobar
-- ============================================================================
select coalesce(sum(c.planned_amount), 0) as plan_total_debe_ser_0,
       count(*)                           as categorias
from public.categories c
join public.couple_members cm on cm.couple_id = c.couple_id
join auth.users u on u.id = cm.user_id
where lower(u.email) = lower('TU-CORREO@EJEMPLO.COM');
