import type { ApplicationStatus } from '@/lib/applications/types';

export type Criterion = { key: string; label: string; weight: number };
export type SelectionSettings = {
  criteria: Criterion[];
  classPriority: number;
  rejectionPriority: number;
  responseDeadline: string | null;
};
export const DEFAULT_SELECTION_SETTINGS: SelectionSettings = {
  criteria: [{ key: 'general', label: 'Genel', weight: 1 }],
  classPriority: 0, rejectionPriority: 0, responseDeadline: null,
};
// All selection and participation transitions are checked here.
const transitions: Partial<Record<ApplicationStatus, readonly ApplicationStatus[]>> = {
  submitted: ['under_review', 'rejected'],
  under_review: ['accepted', 'waitlisted', 'rejected'],
  waitlisted: ['accepted', 'rejected'],
  accepted: ['withdrawn'],
};
export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return transitions[from]?.includes(to) ?? false;
}
export type SelectionRow = {
  id: string; fullName: string; category: string; classYear: number; department: string;
  applicationStatus: ApplicationStatus; emailVerificationStatus: string; studentStatusVerification: string;
  githubUrl: string; portfolioUrl: string; previousRejections: { name: string; year: number }[];
  isOwn: boolean; weightedScore: number | null; classBonus: number | null; rejectionBonus: number | null; total: number | null;
  myScores: Record<string, number>; myNote: string; reviewerCount: number; githubStatus: string | null;
};
export type SelectionFilters = {
  eligible?: boolean; status?: string; category?: string; classYear?: string; department?: string;
  verification?: string; previousRejection?: string; sort?: string; page?: number; size?: number;
};
