/** Tips rotativos del Dashboard (docs/diseno/02-sistema-visual.md "Tono y microcopy"). */
export const TIPS = [
  { title: 'Anota todos tus gastos.', body: 'Lo que no se anota, se escapa.' },
  { title: 'No gastes todo lo que ganas.', body: 'Lo que sobra hoy es tu tranquilidad de mañana.' },
  { title: 'Prioriza lo necesario.', body: 'Primero lo fijo, después lo que se disfruta.' },
  { title: 'Ahorra, aunque sea poco.', body: 'Un poquito constante vale más que mucho una sola vez.' },
] as const;

export const MOTTO = 'Disciplina hoy, tranquilidad mañana';

/** Un tip por dia (fecha YYYY-MM-DD en la zona de la pareja): rota sin aleatoriedad, asi no hay desajuste de hidratacion. */
export function tipOfDay(isoDate: string): (typeof TIPS)[number] {
  const [y = 0, m = 1, d = 1] = isoDate.split('-').map(Number);
  const dayNumber = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
  return TIPS[((dayNumber % TIPS.length) + TIPS.length) % TIPS.length] ?? TIPS[0];
}
