import { AppError } from '@/lib/errors/app-error';

export type BudgetDirection = 'income' | 'expense';
export type SponsorSupportType = 'cash' | 'in_kind' | 'both';
export type TaskStatus = 'todo' | 'doing' | 'done';

export type PublicSponsorRecord = {
  name: string;
  category: string;
  websiteUrl: string | null;
  logoUrl: string | null;
};

export type BudgetCategoryRecord = {
  id: string;
  name: string;
  kind: BudgetDirection;
  revision: number;
};

export type SponsorRecord = {
  id: string;
  name: string;
  category: string;
  websiteUrl: string | null;
  logoFileId: string | null;
  logoUrl: string | null;
  supportType: SponsorSupportType;
  cashAmountCents: number;
  inKindDescription: string;
  inKindValueCents: number;
  showOnPublicPage: boolean;
  revision: number;
  updatedAt: string;
};

export type BudgetItemRecord = {
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  direction: BudgetDirection;
  title: string;
  plannedAmountCents: number;
  actualAmountCents: number;
  itemDate: string;
  note: string;
  revision: number;
  updatedAt: string;
};

export type InventoryItemRecord = {
  id: string;
  name: string;
  category: string;
  totalQuantity: number;
  note: string;
  revision: number;
};

export type InventoryAllocationRecord = {
  id: string;
  inventoryItemId: string;
  inventoryItemName: string;
  targetType: 'team' | 'area';
  teamId: string | null;
  teamName: string | null;
  areaName: string;
  quantity: number;
  startsAt: string;
  endsAt: string;
  status: 'allocated' | 'returned';
  returnedAt: string | null;
  note: string;
  revision: number;
};

export type CateringItemRecord = {
  id: string;
  title: string;
  personCount: number;
  unitAmountCents: number;
  totalAmountCents: number;
  itemDate: string;
  note: string;
  revision: number;
};

export type OrganizerTaskRecord = {
  id: string;
  title: string;
  assigneeUserId: string | null;
  assigneeName: string | null;
  dueDate: string | null;
  status: TaskStatus;
  note: string;
  revision: number;
};

export type BudgetHistoryRecord = {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  actorName: string;
  beforeData: Record<string, unknown> | null;
  afterData: Record<string, unknown> | null;
  createdAt: string;
};

export type CategoryReportRow = {
  category: string;
  direction: BudgetDirection;
  plannedCents: number;
  actualCents: number;
};

export type BudgetCostSummary = {
  plannedIncomeCents: number;
  actualIncomeCents: number;
  sponsorCashIncomeCents: number;
  sponsorInKindValueCents: number;
  plannedExpenseCents: number;
  actualExpenseCents: number;
  cateringCostCents: number;
  payoutApprovedCents: number;
  payoutPaidCents: number;
  payoutRecognizedCents: number;
  payoutPendingCents: number;
  totalIncomeActualCents: number;
  totalExpenseActualCents: number;
  balanceActualCents: number;
  totalIncomePlannedCents: number;
  totalExpensePlannedCents: number;
  balancePlannedCents: number;
  byCategory: CategoryReportRow[];
};

export function assertCents(value: unknown, label: string, max = 100_000_000_000): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new AppError('VALIDATION_ERROR', `${label} kuruş cinsinden negatif olmayan tam sayı olmalıdır.`);
  }
  return value;
}

/** Numbers are amounts in kuruş and are written as TL (`-1299,50`) so Excel reads them as numbers. */
export function csvSafeCell(value: unknown): string {
  if (typeof value === 'number') return `"${(value / 100).toFixed(2).replace('.', ',')}"`;
  let cell = String(value ?? '');
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(cell)) {
    cell = `'${cell}`;
  }
  return `"${cell.replaceAll('"', '""')}"`;
}

export function formatKurusTr(cents: number): string {
  return (cents / 100).toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + ' ₺';
}
