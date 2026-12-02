'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Download, House, Plus, Target, Wallet, type LucideIcon } from 'lucide-react';

interface NavItem {
  href: string;
  label: string;
  Icon: LucideIcon;
}

/** 4 destinos + FAB central (docs/diseno/02-sistema-visual.md §5). Agregar destinos aqui. */
export const NAV_ITEMS: readonly [NavItem, NavItem, NavItem, NavItem] = [
  { href: '/', label: 'Inicio', Icon: House },
  { href: '/presupuesto', label: 'Presupuesto', Icon: Wallet },
  { href: '/metas', label: 'Metas', Icon: Target },
  { href: '/instalar', label: 'Instalar', Icon: Download },
];

export const ADD_EXPENSE_HREF = '/gastos/nuevo';

function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Tab({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item.href);
  const { Icon } = item;
  return (
    <Link href={item.href} className="tab" aria-current={active ? 'page' : undefined}>
      <Icon size={24} strokeWidth={active ? 2.6 : 2} aria-hidden="true" />
      <span>{item.label}</span>
    </Link>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const [a, b, c, d] = NAV_ITEMS;
  const addActive = isActive(pathname, ADD_EXPENSE_HREF);
  return (
    <nav className="tabbar" aria-label="Principal">
      <Tab item={a} pathname={pathname} />
      <Tab item={b} pathname={pathname} />
      <div>
        <Link
          href={ADD_EXPENSE_HREF}
          className="fab"
          aria-label="Agregar gasto"
          aria-current={addActive ? 'page' : undefined}
        >
          <Plus size={28} strokeWidth={2.6} aria-hidden="true" />
        </Link>
        <div className="text-center text-xs font-bold text-muted" aria-hidden="true">
          Agregar
        </div>
      </div>
      <Tab item={c} pathname={pathname} />
      <Tab item={d} pathname={pathname} />
    </nav>
  );
}
