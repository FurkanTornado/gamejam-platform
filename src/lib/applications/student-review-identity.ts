import type { EventApplicationRecord } from './types';

export const studentReviewIdentityFields = [
  'fullName', 'studentNumber', 'faculty', 'department', 'classYear',
] as const satisfies readonly (keyof EventApplicationRecord)[];

export type StudentReviewIdentity = Pick<EventApplicationRecord, typeof studentReviewIdentityFields[number]>;

export function studentReviewIdentityOf(application: StudentReviewIdentity): StudentReviewIdentity {
  return Object.fromEntries(studentReviewIdentityFields.map(field => [field, application[field]])) as StudentReviewIdentity;
}

export function isStudentReviewIdentity(value: unknown): value is StudentReviewIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const identity = value as Record<string, unknown>;
  return studentReviewIdentityFields.every(field => {
    const entry = identity[field];
    if (field === 'classYear') return typeof entry === 'number' && Number.isInteger(entry) && entry >= 0 && entry <= 6;
    return typeof entry === 'string' && entry.trim().length > 0 &&
      entry.length <= (field === 'studentNumber' ? 32 : 120);
  });
}

export function sameStudentReviewIdentity(a: StudentReviewIdentity, b: StudentReviewIdentity): boolean {
  return studentReviewIdentityFields.every(field => a[field] === b[field]);
}
