import type { Config } from 'tailwindcss';

// Tokens de docs/diseno/02-sistema-visual.md. Los valores viven en src/app/globals.css
// como tripletes RGB ("251 247 242") para que funcione <alpha-value>.
const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: token('bg'),
        surface: token('surface'),
        'surface-2': token('surface-2'),
        border: token('border'),
        'border-strong': token('border-strong'),
        ink: token('text'),
        muted: token('text-muted'),
        accent: { DEFAULT: token('accent'), soft: token('accent-soft'), on: token('on-accent') },
        ok: { DEFAULT: token('ok'), soft: token('ok-soft') },
        warn: { DEFAULT: token('warn'), fill: token('warn-fill'), soft: token('warn-soft') },
        danger: { DEFAULT: token('danger'), soft: token('danger-soft') },
        focus: token('focus'),
      },
      borderRadius: { sm: '10px', md: '16px', lg: '24px' },
      boxShadow: { 1: 'var(--shadow-1)', 2: 'var(--shadow-2)' },
      fontFamily: {
        sans: ['var(--font-nunito)', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      spacing: { safeb: 'env(safe-area-inset-bottom)', safet: 'env(safe-area-inset-top)' },
      minHeight: { tap: '44px' },
      minWidth: { tap: '44px' },
      maxWidth: { app: '430px' },
      zIndex: { header: '10', nav: '20', fab: '30', sheet: '40', toast: '50' },
    },
  },
  plugins: [],
};

export default config;
