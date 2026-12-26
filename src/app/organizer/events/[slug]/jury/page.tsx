import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerJuryPanel } from '@/app/components/organizer-jury-panel';
import styles from '@/app/components/w05-panels.module.css';

export const dynamic = 'force-dynamic';

export default async function OrganizerJuryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  if (!principal) redirect('/organizer/sign-in');

  return (
    <>
      <OrganizerHeader authenticated event={{ slug }} />
      <main id="icerik" tabIndex={-1} className={styles.page}>
        <div className={styles.header}>
          <div>
            <p className={styles.eyebrow}>Organizatör</p>
            <h1 className={styles.title}>Jüri ve Değerlendirme</h1>
            <p className={styles.lead}>
              Ölçütleri tanımlayın, jüri üyelerini sabitlenmiş oyunlara atayın ve eksik değerlendirmeleri takip edin.
            </p>
          </div>
        </div>
        <OrganizerJuryPanel slug={slug} />
      </main>
    </>
  );
}
