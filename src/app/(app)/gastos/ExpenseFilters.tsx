'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { usePersonal } from '@/components/personal/PersonalProvider';
import { Select } from '@/components/ui/Select';
import { memberLabel } from '@/lib/profile';
import type { ListCategory, ListMember } from './ExpenseList';

const ALL = '__todas';

/** Filtros por persona (segmentado de enlaces) y categoria (Tom Select). Viven en la URL: se pueden compartir. */
export function ExpenseFilters({
  members,
  categories,
  paidBy,
  categoryId,
  mes,
}: {
  members: ListMember[];
  categories: ListCategory[];
  paidBy: string | null;
  categoryId: string | null;
  mes?: string;
}) {
  const router = useRouter();
  const personal = usePersonal();

  const href = (next: { persona?: string | null; categoria?: string | null }) => {
    const q = new URLSearchParams();
    if (mes) q.set('mes', mes);
    const persona = next.persona === undefined ? paidBy : next.persona;
    const categoria = next.categoria === undefined ? categoryId : next.categoria;
    if (persona) q.set('persona', persona);
    if (categoria) q.set('categoria', categoria);
    const qs = q.toString();
    return qs ? `/gastos?${qs}` : '/gastos';
  };

  return (
    <section className="card grid gap-3" aria-label="Filtros">
      {personal ? null : (
      <div>
        <div className="label" id="f-persona">
          Quién pagó
        </div>
        <div className="seg" role="group" aria-labelledby="f-persona">
          <Link href={href({ persona: null })} replace scroll={false} aria-current={paidBy === null ? 'page' : undefined}>
            Todos
          </Link>
          {members.map((m) => (
            <Link
              key={m.userId}
              href={href({ persona: m.userId })}
              replace
              scroll={false}
              aria-current={paidBy === m.userId ? 'page' : undefined}
            >
              {memberLabel(m.name, m.left)}
            </Link>
          ))}
        </div>
      </div>
      )}
      <Select
        id="f-categoria"
        name="categoria"
        label="Categoría"
        searchable
        value={categoryId ?? ALL}
        options={[{ value: ALL, label: 'Todas las categorías' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]}
        onChange={(v) => router.replace(href({ categoria: v === ALL ? null : v }), { scroll: false })}
      />
    </section>
  );
}
