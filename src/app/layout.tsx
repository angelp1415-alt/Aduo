import type { Metadata, Viewport } from 'next';
import { Nunito, Sora } from 'next/font/google';
import { ServiceWorkerRegister } from '@/components/pwa/ServiceWorkerRegister';
import { ThemeScript } from '@/components/theme/ThemeScript';
import './globals.css';

// next/font descarga Nunito en build y la sirve desde el propio dominio (self-hosted).
const nunito = Nunito({
  subsets: ['latin'],
  weight: ['400', '600', '700', '800'],
  display: 'swap',
  variable: '--font-nunito',
});

// Sora Bold: tipografia del nombre "Aduo" (Brand Kit v1.0). Solo el peso 700, solo para el logotipo.
const sora = Sora({
  subsets: ['latin'],
  weight: ['700'],
  display: 'swap',
  variable: '--font-sora',
});

export const metadata: Metadata = {
  title: { default: 'Aduo', template: '%s · Aduo' },
  description: 'Disciplina hoy, tranquilidad mañana. Presupuesto y gastos para parejas.',
  applicationName: 'Aduo',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Aduo', statusBarStyle: 'default' },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }],
  },
  other: {
    // Next emite "mobile-web-app-capable"; iOS < 17 sigue leyendo la variante apple-.
    'apple-mobile-web-app-capable': 'yes',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  // Sin maximum-scale ni user-scalable=no: el zoom debe estar permitido (WCAG).
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FBF7F2' },
    { media: '(prefers-color-scheme: dark)', color: '#1A1512' },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es-DO" className={`${nunito.variable} ${sora.variable}`} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        {children}
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
