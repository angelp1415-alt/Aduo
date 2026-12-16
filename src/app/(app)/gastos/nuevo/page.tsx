import type { Metadata } from 'next';
import Link from 'next/link';
import { X } from 'lucide-react';
import { PageHeader, PageMain } from '@/components/layout/PageHeader';
import { todayIn } from '@/lib/dates';
import { orderByRecency } from '@/lib/expenses';
import { completedMembers } from '@/lib/profile';
import { requireMembership } from '@/lib/session';
import { NewExpenseForm, type FormCategory, type FormMember } from './NewExpenseForm';

export const metadata: Metadata = { title: 'Nuevo gasto' };

/** Agregar gasto (docs/diseno/01-pantallas.md "Pantalla 3"). Los datos se cargan filtrados por la pareja de la sesion. */
export default async function NewExpensePage() {
  const { supabase, coupleId, couple, members, user } = await requireMembership();

  const [groupsRes, categoriesRes, recentRes] = await Promise.all([
    supabase.from('budget_groups').select('id, name').eq('couple_id', coupleId),
    supabase
      .from('categories')
      .select('id, group_id, name, sort_order')
      .eq('couple_id', coupleId)
      .eq('is_active', true),
    supabase
      .from('expenses')
      .select('category_id')
      .eq('couple_id', coupleId)
      .order('created_at', { ascending: false })
      .limit(60),
  ]);
  if (groupsRes.error || categoriesRes.error || recentRes.error) throw new Error('No se pudo cargar el formulario');

  const groupName = new Map(groupsRes.data.map((g) => [g.id, g.name]));
  const sorted = [...categoriesRes.data].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'es'));
  const categories: FormCategory[] = orderByRecency(
    sorted.map((c) => ({ id: c.id, name: c.name, group: groupName.get(c.group_id) ?? '' })),
    recentRes.data.map((r) => r.category_id),
  );
  // Quien aun no completa su perfil (nombre provisional "Pareja") no se ofrece como pagador.
  const formMembers: FormMember[] = completedMembers(members).map((m) => ({
    userId: m.user_id,
    name: m.display_name,
    isMe: m.user_id === user.id,
  }));

  return (
    <>
      <PageHeader
        title="Nuevo gasto"
        actions={
          <Link href="/" className="icon-btn" aria-label="Cerrar">
            <X size={24} aria-hidden="true" />
          </Link>
        }
      />
      <PageMain>
        <NewExpenseForm
          categories={categories}
          members={formMembers}
          today={todayIn(couple.timeZone)}
          recentCategoryIds={recentRes.data.map((r) => r.category_id)}
          invoicesEnabled={couple.currency === 'DOP'}
        />
      </PageMain>
    </>
  );
}
