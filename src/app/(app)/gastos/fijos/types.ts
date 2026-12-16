/** Datos ya listos para mostrar (el servidor une categoria, pagador y monto; el cliente no recalcula nada de seguridad). */
export interface RecurringView {
  id: string;
  categoryId: string;
  categoryName: string;
  paidBy: string;
  payerName: string;
  amountCents: number;
  dayOfMonth: number;
  note: string | null;
  isActive: boolean;
}

export interface PendingView {
  recurringId: string;
  dueMonth: string;
  dueDate: string;
  daysOverdue: number;
  categoryName: string;
  note: string | null;
  amountCents: number;
}

export interface UpcomingView {
  recurringId: string;
  dueDate: string;
  daysUntil: number;
  categoryName: string;
  note: string | null;
  amountCents: number;
}
