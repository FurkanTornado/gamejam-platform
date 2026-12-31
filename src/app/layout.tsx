import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { NavigationScrollRestorer } from '@/app/components/navigation-scroll-restorer';
import { THEME_INIT_SCRIPT } from '@/app/components/theme-preferences';
import { isDemoReadOnly } from '@/lib/demo/read-only.mjs';
import './globals.css';

export const metadata: Metadata = {
  title: 'Game Jam Platform',
  description: 'Oyun geliştirme etkinliklerini keşfet.',
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  const isReadOnlyDemo = isDemoReadOnly();
  return (
    <html lang="tr" data-demo-read-only={isReadOnlyDemo ? 'true' : undefined} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        {isReadOnlyDemo && (
          <div className="demo-read-only-banner" role="note">
            Demo sitesi: her yeri gezebilirsin, değişiklikler kaydedilmez.
          </div>
        )}
        <NavigationScrollRestorer />
        {children}
      </body>
    </html>
  );
}
