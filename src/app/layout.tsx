import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { NavigationScrollRestorer } from '@/app/components/navigation-scroll-restorer';
import { THEME_INIT_SCRIPT } from '@/app/components/theme-preferences';
import './globals.css';

export const metadata: Metadata = {
  title: 'Game Jam Platform',
  description: 'Oyun geliştirme etkinliklerini keşfet.',
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="tr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <NavigationScrollRestorer />
        {children}
      </body>
    </html>
  );
}
