import { isDemoReadOnly } from '@/lib/demo/read-only.mjs';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';

export type DemoAccountKey =
  | 'organizer'
  | 'instructor'
  | 'jury'
  | 'participant'
  | 'participant-2'
  | 'participant-3'
  | 'applicant';

export type DemoAccountDefinition = {
  readonly key: DemoAccountKey;
  readonly email: string;
  readonly label: string;
  readonly description: string;
  readonly redirectTo: string;
};

export type PublicDemoAccount = {
  key: DemoAccountKey;
  label: string;
  description: string;
};

const DEMO_ACCOUNTS: readonly DemoAccountDefinition[] = Object.freeze([
  Object.freeze({
    key: 'organizer',
    email: 'demo-organizer@gamejam.invalid',
    label: 'Organizatör',
    description: 'etkinlik, başvuru ve raporları yönet',
    redirectTo: '/organizer/events',
  }),
  Object.freeze({
    key: 'instructor',
    email: 'demo-instructor@gamejam.invalid',
    label: 'Eğitmen',
    description: 'oturumları, yoklamayı ve hakedişi gör',
    redirectTo: '/events/demo-yarismasi-suruyor/training',
  }),
  Object.freeze({
    key: 'jury',
    email: 'demo-jury@gamejam.invalid',
    label: 'Jüri',
    description: 'teslim edilen oyunu puanla',
    redirectTo: '/events/demo-yarismasi-suruyor/jury',
  }),
  Object.freeze({
    key: 'participant',
    email: 'demo-participant@gamejam.invalid',
    label: 'Katılımcı 1',
    description: 'Kuzey Atölyesi ve teslim edilen oyun',
    redirectTo: '/events/demo-yarismasi-suruyor/team',
  }),
  Object.freeze({
    key: 'participant-2',
    email: 'demo-participant-2@gamejam.invalid',
    label: 'Katılımcı 2',
    description: 'Fener Stüdyo ve taslak oyun',
    redirectTo: '/events/demo-yarismasi-suruyor/team',
  }),
  Object.freeze({
    key: 'participant-3',
    email: 'demo-participant-3@gamejam.invalid',
    label: 'Katılımcı 3',
    description: 'Kuzey Atölyesi ve arşiv belgeleri',
    redirectTo: '/events/demo-yarismasi-suruyor/team',
  }),
  Object.freeze({
    key: 'applicant',
    email: 'demo-applicant@gamejam.invalid',
    label: 'Aday',
    description: 'açık başvuru formunu dene',
    redirectTo: '/events/demo-basvuru-acik/apply',
  }),
]);

const DEMO_ACCOUNT_MAP = new Map<string, DemoAccountDefinition>(
  DEMO_ACCOUNTS.map((account) => [account.key, account]),
);

export function isDemoSignInEnabled(): boolean {
  return (
    (process.env.DEMO_LOGIN_ENABLED?.trim() === 'true' || isDemoReadOnly() || isDemoTeacherMode()) &&
    Boolean(process.env.DEMO_ACCOUNT_PASSWORD?.trim())
  );
}

export function getDemoAccountPassword(): string | null {
  if (!isDemoSignInEnabled()) return null;
  return process.env.DEMO_ACCOUNT_PASSWORD ?? null;
}

export function listPublicDemoAccounts(): PublicDemoAccount[] {
  if (!isDemoSignInEnabled()) return [];
  return DEMO_ACCOUNTS.map(({ key, label, description }) => ({
    key,
    label,
    description,
  }));
}

export function findDemoAccountByKey(key: string): DemoAccountDefinition | null {
  return DEMO_ACCOUNT_MAP.get(key) ?? null;
}

export function findDemoAccountByEmail(email: string): DemoAccountDefinition | null {
  const normalized = email.trim().toLowerCase();
  return DEMO_ACCOUNTS.find((account) => account.email === normalized) ?? null;
}
