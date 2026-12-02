-- 1200: un gasto NUEVO (o un cambio de pagador) no puede atribuirse a alguien que ya SALIO de la pareja (auditoria-05, REVISION G10).
-- Se aplica ENCIMA de 0100..1100 (todas dadas por aplicadas). NO edita migraciones previas. Idempotente (re-ejecutable).
-- Escrita SIN BD disponible: NO ejecutada todavia. Prueba: tests/08_expense_payer_active.test.sql; verify.sql chequeo 41.
--
-- Problema: la FK compuesta expenses (couple_id, paid_by) -> couple_members (couple_id, user_id) acepta la fila de un exmiembro
-- (soft-leave: la fila se conserva). La app ya lo evita (gastos/actions.ts, isAllowedPayer), pero por PostgREST directo un miembro
-- activo puede crear un gasto pagado por quien salio (o cambiar el pagador de un gasto a esa persona). Impacto: solo integridad de los
-- datos de la PROPIA pareja (reparto "quien pago" falseado); no cruza parejas (la FK compuesta ya lo impide) ni da acceso a nadie.
--
-- Regla: BEFORE INSERT OR UPDATE OF paid_by. Rechaza (check_violation 'payer_not_active') SOLO si el pagador tiene fila en ESA pareja
-- y esa fila tiene left_at (exmiembro). Se permite:
--   * editar un gasto viejo de un exmiembro sin cambiar el pagador (UPDATE con el mismo paid_by: la app lo reenvia siempre),
--   * pasar un gasto viejo de un exmiembro a un miembro activo.
-- Diseno para NO alterar contratos/errores existentes:
--   * pagador de OTRA pareja (sin fila en esta): no se toca -> sigue la foreign_key_violation de la FK compuesta (T/02).
--   * quien no es miembro activo de la pareja: con SECURITY INVOKER la RLS de couple_members no le deja ver la fila -> no se lanza
--     aqui y la RLS de expenses rechaza con 42501 como antes (T/02, T/07).
--   * service_role / postgres (BYPASSRLS) si ven la fila: tambien quedan sujetos a la regla (escritura administrativa coherente).
-- SECURITY INVOKER (no DEFINER): solo lee filas que quien escribe ya puede leer. search_path vacio. Sin EXECUTE para clientes
-- (regla A1; el EXECUTE de una funcion de trigger se comprueba al CREATE TRIGGER, no al dispararse).
-- Impacto operativo: CREATE TRIGGER sobre expenses (lock breve). Sin datos ni backfill: los gastos YA existentes con un exmiembro como
-- pagador no se revisan ni se tocan (solo valen las escrituras nuevas).

create or replace function private.enforce_expense_payer_active()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.paid_by is not distinct from old.paid_by then
    return new;   -- mismo pagador (aunque ya haya salido): editar el historial sigue permitido
  end if;
  if exists (select 1 from public.couple_members m
              where m.couple_id = new.couple_id
                and m.user_id = new.paid_by
                and m.left_at is not null) then
    raise exception 'payer_not_active' using errcode = 'check_violation',
      hint = 'Quien pago debe ser un miembro activo de la pareja';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_expense_payer_active() from public, anon, authenticated;

drop trigger if exists trg_expenses_payer_active on public.expenses;
create trigger trg_expenses_payer_active
  before insert or update of paid_by on public.expenses
  for each row execute function private.enforce_expense_payer_active();

-- DOWN (manual, no destructivo):
--   drop trigger if exists trg_expenses_payer_active on public.expenses;
--   drop function if exists private.enforce_expense_payer_active();
