import type { Metadata, Viewport } from 'next';
import { Nunito } from 'next/font/google';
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

export const metadata: Metadata = {
  title: { default: 'Pareja', template: '%s · Pareja' },
  description: 'Disciplina hoy, tranquilidad mañana. Presupuesto y gastos para parejas.',
  applicationName: 'Pareja',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Pareja', statusBarStyle: 'default' },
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
    <html lang="es-DO" className={nunito.variable} suppressHydrationWarning>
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
