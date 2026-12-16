/** Datos ya listos para mostrar: el servidor une aportes, nombres y calculos. */
export interface ContributionView {
  id: string;
  amountCents: number;
  contributedOn: string;
  note: string | null;
  byName: string;
  isMine: boolean;
}

export interface GoalView {
  id: string;
  name: string;
  targetCents: number;
  contributedCents: number;
  monthlyCents: number;
  targetDate: string | null;
  isPaused: boolean;
  /** Ultimos aportes (mas nuevos primero). */
  recent: ContributionView[];
  /** Cuanto aporto cada persona (solo si hay mas de una con aportes). */
  byMember: { name: string; cents: number }[];
}
