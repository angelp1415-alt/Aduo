import { BadgeCheck, CircleCheck, CircleDashed, OctagonAlert, TriangleAlert } from 'lucide-react';
import type { DisplayStatus } from '@/lib/budget';

const MAP = {
  ok: { Icon: CircleCheck, label: 'En orden', cls: 'badge-ok' },
  // Exactamente 100% del plan: cumplido, no excedido. `label` permite "Aportado" en ahorros.
  paid: { Icon: BadgeCheck, label: 'Pagado', cls: 'badge-ok' },
  warn: { Icon: TriangleAlert, label: 'Cerca del límite', cls: 'badge-warn' },
  over: { Icon: OctagonAlert, label: 'Excedido', cls: 'badge-over' },
  // Plan en 0: falta definir el monto (no es un exceso ni un 0%).
  noplan: { Icon: CircleDashed, label: 'Sin plan', cls: 'badge-muted' },
} as const;

/** Estado = icono + texto + color (nunca solo color). */
export function StatusBadge({ status, label }: { status: DisplayStatus; label?: string }) {
  const { Icon, label: defaultLabel, cls } = MAP[status];
  return (
    <span className={`badge ${cls}`}>
      <Icon size={14} strokeWidth={2.4} aria-hidden="true" />
      {label ?? defaultLabel}
    </span>
  );
}
