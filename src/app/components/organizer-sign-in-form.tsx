import { listPublicDemoAccounts } from '@/lib/auth/demo-accounts';
import { isDemoReadOnly } from '@/lib/demo/read-only.mjs';
import { OrganizerSignInFormClient } from '@/app/components/organizer-sign-in-form-client';

export type ApplicantSignInSection =
  | 'apply'
  | 'participation'
  | 'training'
  | 'payouts'
  | 'team'
  | 'support'
  | 'announcements'
  | 'social'
  | 'jury'
  | 'vote'
  | 'results'
  | 'certificates';

type OrganizerSignInFormProps =
  | { mode?: 'organizer' }
  | { mode: 'general'; returnTo: '/sign-in' | '/submit' }
  | { mode: 'applicant'; eventSlug: string; section?: ApplicantSignInSection };

export function OrganizerSignInForm(props: OrganizerSignInFormProps) {
  const demoAccounts = listPublicDemoAccounts();
  return <OrganizerSignInFormClient {...props} demoAccounts={demoAccounts} readOnly={isDemoReadOnly()} />;
}
