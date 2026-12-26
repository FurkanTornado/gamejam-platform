export const JURY_CRITERION_KEY_RE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

export type RubricCriterion = {
  key: string;
  name: string;
  description: string;
  minScore: number;
  maxScore: number;
  weight: number;
};

export type JuryAssignmentScope = 'all' | 'selected';

export type JuryEvaluationStatus = 'draft' | 'submitted';

export type AwardKind = 'rank' | 'peoples_choice' | 'special';

export type ResultSnapshotStatus = 'finalized' | 'revoked' | 'published' | 'superseded';

export type SnapshotMember = {
  name: string;
  roleType: string;
};

export type SnapshotGameResult = {
  gameId: string;
  slug: string;
  title: string;
  versionId: string;
  versionNumber: number;
  teamId: string | null;
  teamName: string;
  members: SnapshotMember[];
  score: string;
  criterionAverages: Record<string, string>;
  rank: number | null;
  tied: boolean;
  evaluationCount: number;
};

export type SnapshotAward = {
  categoryKey: string;
  categoryLabel: string;
  kind: AwardKind;
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  teamName: string;
  reason: string;
  rank: number | null;
};

export type SnapshotVoteSummary = {
  gameId: string;
  gameSlug: string;
  gameTitle: string;
  voteCount: number;
};

export const JURY_EVALUATION_STATUS_LABELS: Record<string, string> = {
  draft: 'Taslak',
  submitted: 'Onaylandı',
  missing: 'Eksik',
  excluded: 'Hariç tutuldu',
};

export const RESULT_SNAPSHOT_STATUS_LABELS: Record<string, string> = {
  finalized: 'Kesinleşti (yayımlanmadı)',
  published: 'Yayımlandı',
  scheduled: 'Yayın zamanlandı',
  revoked: 'Geri alındı',
  superseded: 'Düzeltildi (eski kayıt)',
};

export const AWARD_KIND_LABELS: Record<string, string> = {
  rank: 'Derece ödülü',
  peoples_choice: 'Halkın favorisi',
  special: 'Özel ödül',
};

export function formatScoreTr(value: string | number): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0,00';
  return num.toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function normalizeScoreInputKey(raw: string): string {
  return raw
    .trim()
    .replace(/[ıİ]/g, 'i')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[üÜ]/g, 'u')
    .replace(/[şŞ]/g, 's')
    .replace(/[öÖ]/g, 'o')
    .replace(/[çÇ]/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'olcut';
}
