'use client';

import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { applyTheme, isThemePreference, THEME_STORAGE_KEY, type ThemePreference } from './theme';

const OPTIONS: { value: ThemePreference; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: 'Sistema', Icon: Monitor },
  { value: 'light', label: 'Claro', Icon: Sun },
  { value: 'dark', label: 'Oscuro', Icon: Moon },
];

const CHANGE_EVENT = 'pareja-theme-change';

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(saved) ? saved : 'system';
  } catch {
    return 'system'; // localStorage no disponible (modo privado)
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function choose(value: ThemePreference): void {
  applyTheme(value);
  try {
    if (value === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, value);
  } catch {
    // Sin persistencia: el cambio aplica solo a esta pagina.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** Conmutador de 3 estados (docs/diseno/04-accesibilidad.md). */
export function ThemeToggle() {
  const pref = useSyncExternalStore(subscribe, readPreference, () => 'system' as const);

  return (
    <div className="seg" role="group" aria-label="Tema de color">
      {OPTIONS.map(({ value, label, Icon }) => (
        <button key={value} type="button" aria-pressed={pref === value} onClick={() => choose(value)}>
          <Icon size={20} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  );
}
