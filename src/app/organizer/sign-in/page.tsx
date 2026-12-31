import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { OrganizerHeader } from '@/app/components/organizer-header';
import { OrganizerSignInForm, type ApplicantSignInSection } from '@/app/components/organizer-sign-in-form';
import { getAuthenticatedPrincipal } from '@/lib/auth/session-service';
import { getSignInReturnTo } from '@/lib/auth/sign-in-destination.mjs';
import styles from '@/app/components/organizer-screens.module.css';
import { TeacherDemoLink } from '@/app/components/teacher-demo-link';

export const dynamic = 'force-dynamic';

const ORGANIZER_DEFAULT_PATH = '/organizer/events';

type SignInSearchParams = {
  mode?: string | string[];
  event?: string | string[];
  section?: string | string[];
};

function singleParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export default async function OrganizerSignInPage({
  searchParams,
}: {
  searchParams: Promise<SignInSearchParams>;
}) {
  const query = await searchParams;
  const modeParam = singleParam(query.mode);
  const eventParam = singleParam(query.event);
  const sectionParam = singleParam(query.section);
  const returnTo = getSignInReturnTo(
    modeParam as 'organizer' | 'applicant' | undefined,
    eventParam,
    sectionParam as ApplicantSignInSection | undefined,
  );

  const principal = await getAuthenticatedPrincipal(await headers()).catch(() => null);
  if (principal) {
    redirect(returnTo);
  }

  const isApplicantReturn = returnTo !== ORGANIZER_DEFAULT_PATH;
  const segments = returnTo.split('/');
  const eventSlug = isApplicantReturn ? segments[2] : undefined;
  const section = isApplicantReturn ? (segments[3] as ApplicantSignInSection) : undefined;

  return (
    <>
      <OrganizerHeader authenticated={false} />
      <main id="icerik" tabIndex={-1} className={`container ${styles.pageMain}`}>
        <div className={styles.signInWrap}>
          <section className={styles.signInPanel} aria-labelledby="sign-in-heading">
            <p className={styles.kicker}>
              {isApplicantReturn ? 'Katılımcı alanı' : 'Organizatör alanı'}
            </p>
            <h1 id="sign-in-heading" className={styles.pageTitle}>
              {isApplicantReturn ? 'Giriş yap' : 'Organizatör girişi'}
            </h1>
            <p className={styles.pageLead}>
              {isApplicantReturn
                ? 'Devam etmek için etkin hesabınla giriş yap. Girişten sonra geldiğin sayfaya yönlendirileceksin.'
                : 'Etkinlik ayarlarını ve başvuruları görmek için etkin hesabınla giriş yap.'}
            </p>
            {isApplicantReturn && eventSlug && section ? (
              <OrganizerSignInForm mode="applicant" eventSlug={eventSlug} section={section} />
            ) : (
              <OrganizerSignInForm />
            )}
            <TeacherDemoLink />
          </section>
        </div>
      </main>
    </>
  );
}
