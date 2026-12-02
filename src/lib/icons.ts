import {
  Apple,
  Baby,
  Building2,
  Bus,
  Cake,
  CircleEllipsis,
  Gift,
  GraduationCap,
  HeartPulse,
  House,
  PiggyBank,
  ShoppingBasket,
  Smartphone,
  Smile,
  Sprout,
  Utensils,
  Wifi,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { GroupKind } from './budget';

/** docs/diseno/03-iconos.md. Mismo color para todas: se distinguen por forma. */
export const GROUP_ICONS: Record<GroupKind, LucideIcon> = {
  fijo: House,
  variable: ShoppingBasket,
  hijo: Baby,
};

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  apartamento: Building2,
  luz: Zap,
  'internet casa': Wifi,
  'internet celulares': Smartphone,
  alimentacion: Utensils,
  transporte: Bus,
  'salud/imprevistos': HeartPulse,
  diversion: Smile,
  'ahorro/metas': PiggyBank,
  educacion: GraduationCap,
  merienda: Apple,
  'ahorro futuro': Sprout,
  cumpleanos: Cake,
  navidad: Gift,
};

/** Normaliza "Alimentación " -> "alimentacion" (sin tildes ni espacios alrededor de "/"). */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s+/g, ' ')
    .trim();
}

export function categoryIcon(name: string): LucideIcon {
  return CATEGORY_ICONS[normalizeName(name)] ?? CircleEllipsis;
}
