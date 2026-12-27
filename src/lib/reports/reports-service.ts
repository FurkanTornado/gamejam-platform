import { getDatabasePool } from '@/lib/db/pool';
import { findEventBySlugForAuth } from '@/lib/auth/auth-repository';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { listOrganizerEvents } from '@/lib/events/event-management';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { csvSafeCell } from '@/lib/budget/budget-types';
import { getPublicResultsForEvent } from '@/lib/jury/jury-service';
import type { ComparisonRow, ReportFilters } from './reports-types';
import {
  getApplicationReport,
  getBudgetReport,
  getComparisonRows,
  getDeliveryReport,
  getJuryReportCounts,
  getPayoutReport,
  getReportFilterOptions,
  getTrainingReport,
} from './reports-repository';

type SearchInput = URLSearchParams | Record<string, string | string[] | undefined>;
type ReportSection = 'applications' | 'training' | 'payouts' | 'budget' | 'games' | 'jury';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_LABELS: Record<string, string> = {
  draft: 'Taslak',
  submitted: 'Gönderildi',
  under_review: 'İncelemede',
  accepted: 'Kabul edildi',
  waitlisted: 'Yedek',
  rejected: 'Reddedildi',
  withdrawn: 'Geri çekildi',
};
const BREAKDOWN_LABELS: Record<string, string> = {
  faculty: 'Fakülte',
  department: 'Bölüm',
  classYear: 'Sınıf',
  category: 'Kategori',
};
const PERCENT_FORMATTER = new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const SCORE_FORMATTER = new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatReportPercent(value: number): string {
  return PERCENT_FORMATTER.format(value);
}

function formatReportScore(value: string): string {
  const score = Number(value);
  return Number.isFinite(score) ? SCORE_FORMATTER.format(score) : '—';
}

function readOne(input: SearchInput, key: string): string | null {
  const value = input instanceof URLSearchParams ? input.getAll(key) : input[key];
  if (Array.isArray(value)) {
    if (value.length > 1) throw new AppError('VALIDATION_ERROR', 'Süzgeç değeri birden fazla verildi.');
    return value[0] ?? null;
  }
  return value ?? null;
}

function validDate(value: string | null, label: string): string | null {
  if (!value) return null;
  if (!DATE_RE.test(value)) throw new AppError('VALIDATION_ERROR', label + ' YYYY-AA-GG biçiminde olmalıdır.');
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new AppError('VALIDATION_ERROR', label + ' takvimde geçersiz.');
  }
  return value;
}

function validText(value: string | null, label: string): string | null {
  if (value === null || value === '') return null;
  if (value.includes('\0') || value.length > 120 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)) {
    throw new AppError('VALIDATION_ERROR', label + ' geçersiz.');
  }
  return value.trim();
}

export function parseReportFilters(input: SearchInput): ReportFilters {
  const from = validDate(readOne(input, 'from'), 'Başlangıç tarihi');
  const to = validDate(readOne(input, 'to'), 'Bitiş tarihi');
  if (from && to && from > to) throw new AppError('VALIDATION_ERROR', 'Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  const rawClass = readOne(input, 'classYear');
  let classYear: number | null = null;
  if (rawClass) {
    if (!/^[0-6]$/.test(rawClass)) throw new AppError('VALIDATION_ERROR', 'Sınıf süzgeci 0 ile 6 arasında olmalıdır.');
    classYear = Number(rawClass);
  }
  return {
    from,
    to,
    faculty: validText(readOne(input, 'faculty'), 'Fakülte'),
    department: validText(readOne(input, 'department'), 'Bölüm'),
    classYear,
    category: validText(readOne(input, 'category'), 'Kategori'),
  };
}

function formatReportDate(value: string) {
  return new Intl.DateTimeFormat('tr-TR', {
    dateStyle: 'medium',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(value));
}

export async function getEventReport(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: SearchInput,
) {
  const normalizedSlug = eventSlug.trim();
  if (!normalizedSlug) throw new AppError('VALIDATION_ERROR', 'Etkinlik adresi geçersiz.');
  const event = await findEventBySlugForAuth(normalizedSlug);
  if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  if (!principal.globalRoles.includes('system_admin') && !principal.eventMemberships.some(
    (membership) => membership.eventId === event.id && membership.roleCode === 'organizer' && membership.status === 'active',
  )) {
    throw new AppError('FORBIDDEN', 'Bu etkinlik raporu için organizatör yetkisi gerekir.');
  }
  const filters = parseReportFilters(input);
  try {
    const db = getDatabasePool();
    const [applications, training, payouts, budget, games, options, juryCounts, publicResults] = await Promise.all([
      getApplicationReport(db, event.id, filters),
      getTrainingReport(db, event.id, filters),
      getPayoutReport(db, event.id, filters),
      getBudgetReport(db, event.id, event.slug),
      getDeliveryReport(db, event.id, filters),
      getReportFilterOptions(db, event.id),
      getJuryReportCounts(db, event.id),
      getPublicResultsForEvent(event.slug, principal),
    ]);
    const visibleSnapshot = publicResults && publicResults.published ? publicResults.snapshot : null;
    return {
      event: { slug: event.slug, name: event.name },
      reportDate: formatReportDate(new Date().toISOString()),
      filters,
      options,
      applications,
      training,
      payouts,
      budget,
      games: {
        teamCount: Number(games.team_count),
        submittedTeamCount: Number(games.submitted_team_count),
        unsubmittedTeamCount: Number(games.unsubmitted_team_count),
        versionCount: Number(games.version_count),
        publishedGameCount: Number(games.published_game_count),
      },
      jury: {
        ...juryCounts,
        resultsPublished: Boolean(visibleSnapshot),
        results: visibleSnapshot ? {
          rows: visibleSnapshot.results.map((row) => ({
            title: row.title,
            teamName: row.teamName,
            score: row.score,
            rank: row.rank,
            tied: row.tied,
          })),
          awards: visibleSnapshot.awards.map((award) => ({
            categoryLabel: award.categoryLabel,
            gameTitle: award.gameTitle,
            teamName: award.teamName,
            kind: award.kind,
          })),
        } : null,
      },
    };
  } catch (error) {
    throw toAppError(error, 'EVENTS_UNAVAILABLE', 'Rapor verileri yüklenemedi.');
  }
}

function sectionRows(report: Awaited<ReturnType<typeof getEventReport>>, section: ReportSection): unknown[][] {
  const rows: unknown[][] = [['Etkinlik', report.event.name], ['Rapor tarihi', report.reportDate]];
  switch (section) {
    case 'applications':
      rows.push(['Başvuru sayısı', report.applications.total]);
      rows.push(['Kabul', report.applications.accepted], ['Ret', report.applications.rejected], ['Yedek', report.applications.waitlisted]);
      rows.push(['Tekrar başvuru', report.applications.repeats]);
      rows.push(['Durum', 'Sayı']);
      for (const row of report.applications.statuses) rows.push([STATUS_LABELS[row.status] ?? 'Diğer', row.count]);
      for (const [title, values] of Object.entries(report.applications.breakdowns)) {
        const label = BREAKDOWN_LABELS[title] ?? title;
        rows.push([label, 'Kırılım', 'Sayı']);
        for (const value of values) rows.push([label, value.label, value.count]);
      }
      return rows;
    case 'training':
      rows.push(['Katılım oranı (%)', report.training.attendanceRate === null ? '—' : formatReportPercent(report.training.attendanceRate)]);
      rows.push(['Katıldı', report.training.present], ['Geç kaldı', report.training.late], ['Mazeretli', report.training.excused], ['Gelmedi', report.training.absent]);
      rows.push(['Planlanan dakika', report.training.plannedMinutes], ['Yoklaması alınan oturumların planlanan dakikası', report.training.realizedMinutes]);
      rows.push(['Oturum', 'Tarih', 'Katıldı', 'Geç kaldı', 'Mazeretli', 'Gelmedi', 'Katılım (%)']);
      for (const row of report.training.sessions) rows.push([row.title, formatReportDate(row.startsAt), row.present, row.late, row.excused, row.absent, row.attendanceRate === null ? '—' : formatReportPercent(row.attendanceRate)]);
      return rows;
    case 'payouts':
      rows.push(['Bekleyen (TL)', report.payouts.pendingCents], ['Onaylanan (TL)', report.payouts.approvedCents], ['Ödenen (TL)', report.payouts.paidCents]);
      rows.push(['Eğitmen', 'Bekleyen (TL)', 'Onaylanan (TL)', 'Ödenen (TL)', 'Toplam (TL)']);
      for (const row of report.payouts.instructors) rows.push([row.name, row.pendingCents, row.approvedCents, row.paidCents, row.totalCents]);
      return rows;
    case 'budget':
      rows.push(['Gelir (TL)', report.budget.totalIncomeActualCents], ['Gider (TL)', report.budget.totalExpenseActualCents], ['Kalan (TL)', report.budget.balanceActualCents]);
      rows.push(['Kategori', 'Yön', 'Planlanan (TL)', 'Gerçekleşen (TL)']);
      for (const row of report.budget.byCategory) rows.push([row.category, row.direction === 'income' ? 'Gelir' : 'Gider', row.plannedCents, row.actualCents]);
      return rows;
    case 'games':
      rows.push(['Takım', report.games.teamCount], ['Teslim eden takım', report.games.submittedTeamCount], ['Teslim etmeyen takım', report.games.unsubmittedTeamCount], ['Sürüm', report.games.versionCount], ['Yayımlanan oyun', report.games.publishedGameCount]);
      return rows;
    case 'jury':
      rows.push(
        ['Atanan değerlendirme', report.jury.assignedEvaluations],
        ['Tamamlanan değerlendirme', report.jury.completedEvaluations],
        ['Değerlendirilen oyun', report.jury.evaluatedGames],
        ['Geçerli oy', report.jury.validVotes],
        ['Geçersiz oy', report.jury.invalidVotes],
      );
      if (!report.jury.results) {
        rows.push(['Sonuç', 'Henüz yayımlanmadı']);
        return rows;
      }
      rows.push(['Sıra', 'Oyun', 'Takım', 'Toplam puan']);
      for (const row of report.jury.results.rows) rows.push([row.rank ?? '—', row.title, row.teamName, formatReportScore(row.score)]);
      rows.push(['Ödül', 'Kazanan oyun', 'Takım']);
      for (const award of report.jury.results.awards) rows.push([award.categoryLabel, award.gameTitle, award.teamName]);
      return rows;
  }
}

function csvCell(value: unknown, money = false): string {
  if (money) return csvSafeCell(Number(value));
  return csvSafeCell(typeof value === 'number' ? String(value) : value);
}

function csvDocument(rows: unknown[][], isMoney: (rowIndex: number, columnIndex: number) => boolean = () => false) {
  return '\uFEFF' + rows.map((row, rowIndex) => row.map((value, columnIndex) => csvCell(value, isMoney(rowIndex, columnIndex))).join(';')).join('\r\n');
}

export async function exportEventReportCsv(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: SearchInput,
  sectionValue: string | null,
) {
  if (!sectionValue || !['applications', 'training', 'payouts', 'budget', 'games', 'jury'].includes(sectionValue)) {
    throw new AppError('VALIDATION_ERROR', 'Rapor bölümü geçersiz.');
  }
  const section = sectionValue as ReportSection;
  const report = await getEventReport(principal, eventSlug, input);
  const rows = sectionRows(report, section);
  const isMoney = (rowIndex: number, columnIndex: number) => {
    if (section === 'payouts') return (rowIndex >= 2 && rowIndex <= 4 && columnIndex === 1) || (rowIndex >= 6 && columnIndex >= 1 && columnIndex <= 4);
    if (section === 'budget') return (rowIndex >= 2 && rowIndex <= 4 && columnIndex === 1) || (rowIndex >= 6 && (columnIndex === 2 || columnIndex === 3));
    return false;
  };
  return csvDocument(rows, isMoney);
}

function ensureComparisonAccess(principal: AuthenticatedPrincipal) {
  if (principal.globalRoles.includes('system_admin')) return;
  if (!principal.eventMemberships.some((membership) => membership.roleCode === 'organizer' && membership.status === 'active')) {
    throw new AppError('FORBIDDEN', 'Yıllar arası rapor için organizatör yetkisi gerekir.');
  }
}

type ComparisonSelection = {
  year: number | null;
  slugs: string[];
};

function parseComparisonSelection(input: SearchInput): ComparisonSelection {
  const yearValue = readOne(input, 'year');
  let year: number | null = null;
  if (yearValue) {
    if (!/^\d{4}$/.test(yearValue) || Number(yearValue) < 1900 || Number(yearValue) > 2200) {
      throw new AppError('VALIDATION_ERROR', 'Yıl süzgeci geçersiz.');
    }
    year = Number(yearValue);
  }
  const raw = input instanceof URLSearchParams ? input.getAll('event') : input.event;
  const slugs = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((value) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) || value.length > 120) {
      throw new AppError('VALIDATION_ERROR', 'Etkinlik seçimi geçersiz.');
    }
    return value;
  });
  return { year, slugs: [...new Set(slugs)] };
}

export async function getOrganizerComparison(principal: AuthenticatedPrincipal, input: SearchInput) {
  ensureComparisonAccess(principal);
  const selection = parseComparisonSelection(input);
  try {
    const managedEvents = await listOrganizerEvents(principal);
    const chosen = managedEvents.filter((event) =>
      (!selection.year || event.year === selection.year) &&
      (selection.slugs.length === 0 || selection.slugs.includes(event.slug)),
    );
    const data = await getComparisonRows(getDatabasePool(), chosen.map((event) => event.id)) as ComparisonRow[];
    return {
      events: chosen.map((event) => ({ slug: event.slug, name: event.name, year: event.year })),
      rows: data.map(({ event_id: _internalId, ...row }) => row),
      selectedYear: selection.year,
      selectedSlugs: selection.slugs,
      reportDate: formatReportDate(new Date().toISOString()),
      years: [...new Set(managedEvents.map((event) => event.year))].sort((a, b) => b - a),
      allEvents: managedEvents.map((event) => ({ slug: event.slug, name: event.name, year: event.year })),
    };
  } catch (error) {
    throw toAppError(error, 'EVENTS_UNAVAILABLE', 'Yıllar arası rapor yüklenemedi.');
  }
}

export async function exportComparisonCsv(principal: AuthenticatedPrincipal, input: SearchInput) {
  const report = await getOrganizerComparison(principal, input);
  const rows: unknown[][] = [
    ['Etkinlik', 'Yıl', 'Başvuru', 'Kabul oranı (%)', 'Devam oranı (%)', 'Eğitim saati', 'Takım', 'Teslim', 'Oy', 'Gelir (TL)', 'Gider (TL)'],
    ...report.rows.map((row) => [
      row.name,
      row.year,
      row.applications,
      row.applications ? formatReportPercent(Math.round((row.accepted / row.applications) * 10000) / 100) : '—',
      row.attendance_rate === null ? '—' : formatReportPercent(row.attendance_rate),
      (row.training_minutes / 60).toFixed(2).replace('.', ','),
      row.team_count,
      row.submitted_team_count,
      row.valid_vote_count,
      row.income_cents,
      row.expense_cents,
    ]),
  ];
  return csvDocument(rows, (rowIndex, columnIndex) => rowIndex > 0 && (columnIndex === 9 || columnIndex === 10));
}
