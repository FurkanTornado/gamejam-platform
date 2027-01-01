import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { headers } from 'next/headers';
import { NavigationScrollRestorer } from '@/app/components/navigation-scroll-restorer';
import { THEME_INIT_SCRIPT } from '@/app/components/theme-preferences';
import { isDemoReadOnly } from '@/lib/demo/read-only.mjs';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';
import { TeacherDemoControls } from '@/app/components/teacher-demo-controls';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { findDemoAccountByEmail } from '@/lib/auth/demo-accounts';
import './globals.css';

export const metadata: Metadata = {
  title: 'Game Jam Platform',
  description: 'Oyun geliştirme etkinliklerini keşfet.',
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  const isReadOnlyDemo = isDemoReadOnly();
  const isTeacherDemo = isDemoTeacherMode();
  const teacherRole = isTeacherDemo
    ? await getAuthenticatedPrincipal(await headers()).catch(() => null)
    : null;
  const teacherAccount = teacherRole ? findDemoAccountByEmail(teacherRole.email) : null;
  return (
    <html
      lang="tr"
      data-demo-read-only={isReadOnlyDemo ? 'true' : undefined}
      data-teacher-demo={isTeacherDemo ? 'true' : 'false'}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        {isReadOnlyDemo && (
          <div className="demo-read-only-banner" role="note">
            <a className="demo-read-only-home" href="https://furkantornado.net">← furkantornado.net</a>
            <span>Demo sitesi: <span className="demo-read-only-extra">her yeri gezebilirsin, </span>değişiklikler kaydedilmez.</span>
          </div>
        )}
        {isTeacherDemo && <TeacherDemoControls initialRoleKey={teacherAccount?.key ?? ''} initialRoleLabel={teacherAccount?.label ?? ''} />}
        <NavigationScrollRestorer />
        {children}
      </body>
    </html>
  );
}
