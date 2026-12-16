-- 1700 (v0.4.0): gastos desde el QR de una factura electronica (DGII). Se aplica ENCIMA de 0100..1600. Idempotente.
--
-- Cambios (solo ADITIVOS; sin tocar RLS, grants ni triggers existentes):
--  * expenses.merchant_rnc / expenses.invoice_ncf: RNC del comercio y e-NCF de la factura escaneada. Ambos NULL (gasto manual) o
--    ambos presentes con formato valido (CHECK). Sin backfill: los gastos existentes quedan en NULL.
--  * Indice UNICO parcial (couple_id, merchant_rnc, invoice_ncf): una misma factura no se registra dos veces en la misma pareja
--    (la app avisa antes; el indice es la red de seguridad contra doble envio y carreras). Por pareja: dos parejas distintas
--    pueden anotar la misma factura sin enterarse una de la otra.
--  * Indice (couple_id, merchant_rnc, created_at desc): la "memoria por comercio" de la sugerencia de categoria se lee del propio
--    historial de gastos (ultimo gasto de ese RNC), sin tabla nueva ni politicas nuevas.
-- Seguridad: las columnas nuevas entran por INSERT (el GRANT de INSERT es de tabla) y NO se agregan al GRANT de UPDATE de columnas:
-- son inmutables despues de crear el gasto. La RLS de expenses ya limita todo a la pareja de la sesion.

alter table public.expenses add column if not exists merchant_rnc text;
alter table public.expenses add column if not exists invoice_ncf text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ck_expenses_invoice_ref') then
    alter table public.expenses add constraint ck_expenses_invoice_ref check (
      (merchant_rnc is null and invoice_ncf is null)
      or (merchant_rnc ~ '^([0-9]{9}|[0-9]{11})$' and invoice_ncf ~ '^E[0-9]{12}$')
    );
  end if;
end $$;

create unique index if not exists uq_expenses_invoice
  on public.expenses (couple_id, merchant_rnc, invoice_ncf)
  where merchant_rnc is not null and invoice_ncf is not null;

create index if not exists idx_expenses_merchant
  on public.expenses (couple_id, merchant_rnc, created_at desc)
  where merchant_rnc is not null;

notify pgrst, 'reload schema';
