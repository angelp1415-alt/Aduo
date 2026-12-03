import 'server-only';
import { currentMonth } from './budget';
import { FROZEN_BASE_LABEL, monthIso, monthsToFreeze } from './income';
import { fromCents, type Cents } from './money';
import type { ServerSupabase } from './supabase/server';

/**
 * Congela los meses PASADOS de una persona antes de cambiar su ingreso BASE.
 *
 * couple_members.monthly_income es un unico valor vigente y no historico. Para que los meses pasados NO
 * cambien, primero se "congelan" con un ajuste 'reemplazar' = base anterior (solo en los meses pasados que
 * aparecen en la vista y no tienen ya un 'reemplazar' propio). Lo usan updateMyIncomeAction (Presupuesto) y el
 * perfil de quien reingresa (1100, G11): una sola logica.
 *
 * Atomicidad (auditoria-02, decision): el insert de los reemplazos y el update del base son dos llamadas
 * separadas. NO es un riesgo de seguridad ni de integridad entre usuarios: solo toca datos propios (RLS), un
 * fallo intermedio deja reemplazos con el valor anterior (los meses pasados siguen igual; reintentable) y un
 * doble envio concurrente choca con el indice unico de 'reemplazar' (23505) y el segundo no actualiza el base.
 * No se usa RPC SECURITY DEFINER: ver docs/seguridad/auditoria-02.md (I-1).
 *
 * Devuelve un mensaje de error (y entonces NO se debe cambiar el ingreso) o null si se puede continuar.
 * `coupleId`, `userId` y `timeZone` salen de la sesion validada en servidor, nunca del cliente.
 */
export async function freezePastMonthsBeforeIncomeChange(
  supabase: ServerSupabase,
  {
    coupleId,
    userId,
    oldCents,
    newCents,
    timeZone,
  }: { coupleId: string; userId: string; oldCents: Cents; newCents: Cents; /** Zona de la pareja (sesion). */ timeZone: string },
): Promise<string | null> {
  if (oldCents === newCents) return null;

  const current = monthIso(currentMonth(timeZone));
  const { data: rows, count, error: rowsError } = await supabase
    .from('v_member_monthly_income')
    .select('month, member_id, replace_amount', { count: 'exact' })
    .eq('couple_id', coupleId)
    .eq('member_id', userId)
    .lt('month', current)
    .is('replace_amount', null);
  if (rowsError) {
    return 'No pudimos revisar tus meses anteriores, así que no cambiamos tu ingreso. Intenta de nuevo.';
  }
  // PostgREST corta en max-rows: si faltan filas, congelar solo una parte cambiaria meses pasados en silencio.
  if ((count ?? 0) > (rows?.length ?? 0)) {
    return 'Hay demasiados meses anteriores para guardar tu ingreso de una vez, así que no lo cambiamos.';
  }

  const months = monthsToFreeze(rows ?? [], userId, current);
  if (months.length > 0) {
    const { error: freezeError } = await supabase.from('income_adjustments').insert(
      months.map((month) => ({
        couple_id: coupleId,
        member_id: userId,
        month,
        kind: 'reemplazar' as const,
        amount: fromCents(oldCents),
        label: FROZEN_BASE_LABEL,
        note: null,
      })),
    );
    if (freezeError) {
      // Sin el congelado, cambiar el base alteraria los meses pasados: NO se actualiza.
      return 'No pudimos guardar tu ingreso anterior en los meses pasados, así que no cambiamos tu ingreso. Intenta de nuevo.';
    }
  }
  return null;
}
