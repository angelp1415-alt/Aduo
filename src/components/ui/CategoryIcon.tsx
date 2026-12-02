import { createElement } from 'react';
import { categoryIcon } from '@/lib/icons';

/** Icono Lucide de una categoria por nombre (decorativo). Fallback: circle-ellipsis. */
export function CategoryIcon({ name, size = 24 }: { name: string; size?: number }) {
  return createElement(categoryIcon(name), { size, 'aria-hidden': true });
}
