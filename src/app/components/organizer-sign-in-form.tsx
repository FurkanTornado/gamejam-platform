import { listPublicDemoAccounts } from '@/lib/auth/demo-accounts';
import { OrganizerSignInFormClient } from '@/app/components/organizer-sign-in-form-client';

type ApplicantSignInSection = 'apply' | 'participation' | 'training' | 'payouts' | 'team' | 'support' | 'announcements' | 'social';

type OrganizerSignInFormProps =
  | { mode?: 'organizer' }
  | { mode: 'applicant'; eventSlug: string; section?: ApplicantSignInSection };

export function OrganizerSignInForm(props: OrganizerSignInFormProps) {
  const demoAccounts = listPublicDemoAccounts();
  return <OrganizerSignInFormClient {...props} demoAccounts={demoAccounts} />;
}
