import type { Pool, PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import type {
  BudgetCategoryRecord,
  BudgetCostSummary,
  BudgetHistoryRecord,
  BudgetItemRecord,
  CateringItemRecord,
  CategoryReportRow,
  InventoryAllocationRecord,
  InventoryItemRecord,
  OrganizerTaskRecord,
  PublicSponsorRecord,
  SponsorRecord,
} from './budget-types';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export async function fetchPayoutSummaryData(
  db: Db,
  eventId: string,
  from: string | null = null,
  to: string | null = null,
) {
  const result = await db.query<{
    staff_name: string;
    pending_cents: string;
    approved_cents: string;
    paid_cents: string;
    total_cents: string;
  }>(
    `SELECT
       person.name AS staff_name,
       COALESCE(SUM(COALESCE(payout.amount_cents, ROUND(COALESCE(payout.actual_minutes, payout.planned_minutes)::numeric * COALESCE(payout.hourly_rate_cents, 0) / 60)::bigint)) FILTER (WHERE payout.status = 'pending'), 0)::text AS pending_cents,
       COALESCE(SUM(COALESCE(payout.amount_cents, 0)) FILTER (WHERE payout.status = 'approved'), 0)::text AS approved_cents,
       COALESCE(SUM(COALESCE(payout.amount_cents, 0)) FILTER (WHERE payout.status = 'paid'), 0)::text AS paid_cents,
       COALESCE(SUM(CASE
         WHEN payout.status = 'pending' THEN COALESCE(payout.amount_cents, ROUND(COALESCE(payout.actual_minutes, payout.planned_minutes)::numeric * COALESCE(payout.hourly_rate_cents, 0) / 60)::bigint)
         WHEN payout.status IN ('approved', 'paid') THEN COALESCE(payout.amount_cents, 0)
         ELSE 0
       END), 0)::text AS total_cents
     FROM instructor_payouts payout
     JOIN training_sessions training ON training.event_id = payout.event_id AND training.id = payout.training_id
     JOIN "user" person ON person.id = payout.staff_user_id
     WHERE payout.event_id = $1::bigint
       AND ($2::date IS NULL OR (training.starts_at AT TIME ZONE 'Europe/Istanbul')::date >= $2::date)
       AND ($3::date IS NULL OR (training.starts_at AT TIME ZONE 'Europe/Istanbul')::date <= $3::date)
     GROUP BY person.id, person.name
     ORDER BY person.name`,
    [eventId, from, to],
  );
  const instructors = result.rows.map((row) => ({
    name: row.staff_name,
    pendingCents: Number(row.pending_cents),
    approvedCents: Number(row.approved_cents),
    paidCents: Number(row.paid_cents),
    totalCents: Number(row.total_cents),
  }));
  return {
    pendingCents: instructors.reduce((sum, row) => sum + row.pendingCents, 0),
    approvedCents: instructors.reduce((sum, row) => sum + row.approvedCents, 0),
    paidCents: instructors.reduce((sum, row) => sum + row.paidCents, 0),
    instructors,
  };
}

/**
 * Strictly public sponsor projection for visitor event pages.
 * NEVER selects or returns cash amounts, in-kind descriptions/values, support types, or internal IDs.
 */
export async function listPublicSponsorsForEventSlug(
  eventSlug: string,
  db?: Db,
): Promise<PublicSponsorRecord[]> {
  const result = await (db ?? getDatabasePool()).query<{
    name: string;
    category: string;
    websiteUrl: string | null;
    logoFileId: string | null;
  }>(
    `SELECT
       s.name,
       s.category,
       s.website_url AS "websiteUrl",
       CASE WHEN f.scan_status = 'clean' THEN s.logo_file_id::text ELSE NULL END AS "logoFileId"
     FROM event_sponsors s
     JOIN events e ON e.id = s.event_id
     LEFT JOIN social_media_files f ON f.event_id = s.event_id AND f.id = s.logo_file_id
     WHERE e.slug = $1
       AND e.status IN ('published', 'archived')
       AND e.settings #>> '{visibility,public}' = 'true'
       AND s.show_on_public_page = true
     ORDER BY s.name ASC, s.id ASC`,
    [eventSlug.trim()],
  );

  return result.rows.map((row) => ({
    name: row.name,
    category: row.category,
    websiteUrl: row.websiteUrl,
    logoUrl: row.logoFileId
      ? `/api/events/${encodeURIComponent(eventSlug.trim())}/sponsors/logo/${encodeURIComponent(row.logoFileId)}`
      : null,
  }));
}

export async function fetchBudgetDashboardData(
  db: Db,
  eventId: string,
  eventSlug: string,
) {
  const [
    categoriesRes,
    sponsorsRes,
    itemsRes,
    inventoryRes,
    allocationsRes,
    cateringRes,
    tasksRes,
    payoutsRes,
    historyRes,
    organizersRes,
    teamsRes,
  ] = await Promise.all([
    db.query<BudgetCategoryRecord>(
      `SELECT id::text AS id, name, kind, revision
       FROM event_budget_categories
       WHERE event_id = $1::bigint
       ORDER BY kind ASC, name ASC`,
      [eventId],
    ),
    db.query<{
      id: string;
      name: string;
      category: string;
      websiteUrl: string | null;
      logoFileId: string | null;
      supportType: SponsorRecord['supportType'];
      cashAmountCents: string;
      inKindDescription: string;
      inKindValueCents: string;
      showOnPublicPage: boolean;
      revision: number;
      updatedAt: string;
    }>(
      `SELECT
         s.id::text AS id,
         s.name,
         s.category,
         s.website_url AS "websiteUrl",
         s.logo_file_id::text AS "logoFileId",
         s.support_type AS "supportType",
         s.cash_amount_cents::text AS "cashAmountCents",
         s.in_kind_description AS "inKindDescription",
         s.in_kind_value_cents::text AS "inKindValueCents",
         s.show_on_public_page AS "showOnPublicPage",
         s.revision,
         s.updated_at::text AS "updatedAt"
       FROM event_sponsors s
       WHERE s.event_id = $1::bigint
       ORDER BY s.name ASC, s.id ASC`,
      [eventId],
    ),
    db.query<{
      id: string;
      categoryId: string | null;
      categoryName: string | null;
      direction: BudgetItemRecord['direction'];
      title: string;
      plannedAmountCents: string;
      actualAmountCents: string;
      itemDate: string;
      note: string;
      revision: number;
      updatedAt: string;
    }>(
      `SELECT
         b.id::text AS id,
         b.category_id::text AS "categoryId",
         c.name AS "categoryName",
         b.direction,
         b.title,
         b.planned_amount_cents::text AS "plannedAmountCents",
         b.actual_amount_cents::text AS "actualAmountCents",
         to_char(b.item_date, 'YYYY-MM-DD') AS "itemDate",
         b.note,
         b.revision,
         b.updated_at::text AS "updatedAt"
       FROM event_budget_items b
       LEFT JOIN event_budget_categories c ON c.event_id = b.event_id AND c.id = b.category_id
       WHERE b.event_id = $1::bigint
       ORDER BY b.item_date DESC, b.id DESC`,
      [eventId],
    ),
    db.query<InventoryItemRecord>(
      `SELECT
         id::text AS id,
         name,
         category,
         total_quantity AS "totalQuantity",
         note,
         revision
       FROM event_inventory_items
       WHERE event_id = $1::bigint
       ORDER BY name ASC, id ASC`,
      [eventId],
    ),
    db.query<InventoryAllocationRecord>(
      `SELECT
         a.id::text AS id,
         a.inventory_item_id::text AS "inventoryItemId",
         i.name AS "inventoryItemName",
         a.target_type AS "targetType",
         a.team_id::text AS "teamId",
         CASE WHEN t.id IS NULL THEN NULL WHEN btrim(t.name) <> '' THEN t.name ELSE 'Takım #' || t.id::text END AS "teamName",
         a.area_name AS "areaName",
         a.quantity,
         a.starts_at::text AS "startsAt",
         a.ends_at::text AS "endsAt",
         a.status,
         a.returned_at::text AS "returnedAt",
         a.note,
         a.revision
       FROM event_inventory_allocations a
       JOIN event_inventory_items i ON i.event_id = a.event_id AND i.id = a.inventory_item_id
       LEFT JOIN event_teams t ON t.event_id = a.event_id AND t.id = a.team_id
       WHERE a.event_id = $1::bigint
       ORDER BY (a.status = 'allocated') DESC, a.starts_at ASC, a.id DESC`,
      [eventId],
    ),
    db.query<{
      id: string;
      title: string;
      personCount: number;
      unitAmountCents: string;
      totalAmountCents: string;
      itemDate: string;
      note: string;
      revision: number;
    }>(
      `SELECT
         id::text AS id,
         title,
         person_count AS "personCount",
         unit_amount_cents::text AS "unitAmountCents",
         total_amount_cents::text AS "totalAmountCents",
         to_char(item_date, 'YYYY-MM-DD') AS "itemDate",
         note,
         revision
       FROM event_catering_items
       WHERE event_id = $1::bigint
       ORDER BY item_date DESC, id DESC`,
      [eventId],
    ),
    db.query<OrganizerTaskRecord>(
      `SELECT
         t.id::text AS id,
         t.title,
         t.assignee_user_id AS "assigneeUserId",
         u.name AS "assigneeName",
         to_char(t.due_date, 'YYYY-MM-DD') AS "dueDate",
         t.status,
         t.note,
         t.revision
       FROM event_organizer_tasks t
       LEFT JOIN "user" u ON u.id = t.assignee_user_id
       WHERE t.event_id = $1::bigint
       ORDER BY (t.status = 'done') ASC, t.due_date ASC NULLS LAST, t.id DESC`,
      [eventId],
    ),
    // Use the shared payout calculation so reports and budget reconcile to the same records.
    fetchPayoutSummaryData(db, eventId),
    db.query<BudgetHistoryRecord>(
      `SELECT
         h.id::text AS id,
         h.entity_type AS "entityType",
         h.entity_id::text AS "entityId",
         h.action,
         u.name AS "actorName",
         h.before_data AS "beforeData",
         h.after_data AS "afterData",
         h.created_at::text AS "createdAt"
       FROM event_budget_audit_history h
       JOIN "user" u ON u.id = h.actor_user_id
       WHERE h.event_id = $1::bigint
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT 151`,
      [eventId],
    ),
    db.query<{ userId: string; name: string }>(
      `SELECT DISTINCT u.id AS "userId", u.name
       FROM event_memberships m
       JOIN "user" u ON u.id = m.user_id
       WHERE m.event_id = $1::bigint AND m.role_code = 'organizer' AND m.status = 'active'
       ORDER BY u.name ASC`,
      [eventId],
    ),
    db.query<{ id: string; name: string }>(
      `SELECT id::text AS id,
              CASE WHEN btrim(name) <> '' THEN name ELSE 'Takım #' || id::text END AS name
       FROM event_teams
       WHERE event_id = $1::bigint AND active = true
       ORDER BY name ASC`,
      [eventId],
    ),
  ]);

  const sponsors: SponsorRecord[] = sponsorsRes.rows.map((r) => ({
    ...r,
    logoUrl: r.logoFileId
      ? `/api/events/${encodeURIComponent(eventSlug)}/sponsors/logo/${encodeURIComponent(r.logoFileId)}`
      : null,
    cashAmountCents: Number(r.cashAmountCents),
    inKindValueCents: Number(r.inKindValueCents),
  }));

  const items: BudgetItemRecord[] = itemsRes.rows.map((r) => ({
    ...r,
    plannedAmountCents: Number(r.plannedAmountCents),
    actualAmountCents: Number(r.actualAmountCents),
  }));

  const catering: CateringItemRecord[] = cateringRes.rows.map((r) => ({
    ...r,
    unitAmountCents: Number(r.unitAmountCents),
    totalAmountCents: Number(r.totalAmountCents),
  }));

  const payoutApprovedCents = payoutsRes.approvedCents;
  const payoutPaidCents = payoutsRes.paidCents;
  const payoutRecognizedCents = payoutApprovedCents + payoutPaidCents;
  const payoutPendingCents = payoutsRes.pendingCents;

  const sponsorCashIncomeCents = sponsors.reduce((sum, s) => sum + s.cashAmountCents, 0);
  const sponsorInKindValueCents = sponsors.reduce((sum, s) => sum + s.inKindValueCents, 0);
  const cateringCostCents = catering.reduce((sum, c) => sum + c.totalAmountCents, 0);

  let plannedIncomeCents = 0;
  let actualIncomeCents = 0;
  let plannedExpenseCents = 0;
  let actualExpenseCents = 0;

  const categoryTotals = new Map<string, CategoryReportRow>();
  const addToCategory = (category: string, direction: 'income' | 'expense', planned: number, actual: number) => {
    const key = `${direction}:${category}`;
    const current = categoryTotals.get(key) ?? { category, direction, plannedCents: 0, actualCents: 0 };
    current.plannedCents += planned;
    current.actualCents += actual;
    categoryTotals.set(key, current);
  };

  for (const item of items) {
    const cat = item.categoryName || 'Diğer';
    if (item.direction === 'income') {
      plannedIncomeCents += item.plannedAmountCents;
      actualIncomeCents += item.actualAmountCents;
    } else {
      plannedExpenseCents += item.plannedAmountCents;
      actualExpenseCents += item.actualAmountCents;
    }
    addToCategory(cat, item.direction, item.plannedAmountCents, item.actualAmountCents);
  }

  if (sponsorCashIncomeCents > 0) {
    addToCategory('Nakdi sponsor desteği', 'income', sponsorCashIncomeCents, sponsorCashIncomeCents);
  }
  if (cateringCostCents > 0) {
    addToCategory('Yemek ve ikram', 'expense', cateringCostCents, cateringCostCents);
  }
  if (payoutRecognizedCents > 0) {
    addToCategory('Eğitmen hakedişleri (onaylı/ödenen)', 'expense', payoutRecognizedCents, payoutRecognizedCents);
  }

  const totalIncomePlannedCents = plannedIncomeCents + sponsorCashIncomeCents;
  const totalIncomeActualCents = actualIncomeCents + sponsorCashIncomeCents;
  const totalExpensePlannedCents = plannedExpenseCents + cateringCostCents + payoutRecognizedCents;
  const totalExpenseActualCents = actualExpenseCents + cateringCostCents + payoutRecognizedCents;

  const summary: BudgetCostSummary = {
    plannedIncomeCents,
    actualIncomeCents,
    sponsorCashIncomeCents,
    sponsorInKindValueCents,
    plannedExpenseCents,
    actualExpenseCents,
    cateringCostCents,
    payoutApprovedCents,
    payoutPaidCents,
    payoutRecognizedCents,
    payoutPendingCents,
    totalIncomePlannedCents,
    totalIncomeActualCents,
    balancePlannedCents: totalIncomePlannedCents - totalExpensePlannedCents,
    totalExpensePlannedCents,
    totalExpenseActualCents,
    balanceActualCents: totalIncomeActualCents - totalExpenseActualCents,
    byCategory: [...categoryTotals.values()].sort(
      (a, b) => a.direction.localeCompare(b.direction) || a.category.localeCompare(b.category, 'tr'),
    ),
  };

  return {
    categories: categoriesRes.rows,
    sponsors,
    items,
    inventory: inventoryRes.rows,
    allocations: allocationsRes.rows,
    catering,
    tasks: tasksRes.rows,
    summary,
    history: historyRes.rows.slice(0, 150),
    historyTruncated: historyRes.rows.length > 150,
    organizers: organizersRes.rows,
    teams: teamsRes.rows,
  };
}
