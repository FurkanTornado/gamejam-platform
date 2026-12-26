import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isDatabaseId } from '@/lib/applications/validation';
import { parseTurkeyDateTime } from '@/lib/announcements/announcement-types';
import { removeStoredSocialFile } from '@/lib/social/social-files';
import { deleteUnusedMedia } from '@/lib/social/social-repository';
import { fetchBudgetDashboardData } from './budget-repository';
import {
  assertCents,
  csvSafeCell,
  type BudgetDirection,
  type SponsorSupportType,
  type TaskStatus,
} from './budget-types';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID_UNICODE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function assertText(value: unknown, max: number, label: string, required = true): string {
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) throw new AppError('VALIDATION_ERROR', `${label} zorunludur.`);
  if (trimmed.length > max) throw new AppError('VALIDATION_ERROR', `${label} en fazla ${max} karakter olabilir.`);
  return trimmed;
}

function assertDate(value: unknown, label: string, optional = false): string | null {
  if (optional && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string' || !DATE_RE.test(value.trim())) {
    throw new AppError('VALIDATION_ERROR', `${label} YYYY-AA-GG biçiminde olmalıdır.`);
  }
  const raw = value.trim();
  const y = Number(raw.slice(0, 4));
  const m = Number(raw.slice(5, 7));
  const d = Number(raw.slice(8, 10));
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new AppError('VALIDATION_ERROR', `${label} takvimde geçersiz.`);
  }
  return raw;
}

function assertHttpsUrl(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const raw = assertText(value, 500, label, false);
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError('VALIDATION_ERROR', `${label} geçerli bir https adresi olmalıdır.`);
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname || /\s/.test(raw)) {
    throw new AppError('VALIDATION_ERROR', `${label} yalnızca https:// bağlantısı olabilir.`);
  }
  return raw;
}

function assertIntRange(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new AppError('VALIDATION_ERROR', `${label} ${min} ile ${max} arasında tam sayı olmalıdır.`);
  }
  return value;
}

function requireId(value: unknown, label: string): string {
  if (!isDatabaseId(value)) throw new AppError('VALIDATION_ERROR', `${label} kimliği geçersiz.`);
  return value;
}

function assertRevision(value: unknown): number {
  return assertIntRange(value, 1, 1_000_000, 'Kayıt sürümü');
}

async function authorizeOrganizer(principal: AuthenticatedPrincipal, eventSlug: string) {
  return authorizeEventAction(principal, eventSlug, 'event:manage_settings');
}

async function withEventTx<T>(
  eventId: string,
  work: (client: PoolClient) => Promise<T>,
  fallbackMessage: string,
): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM events WHERE id = $1::bigint FOR UPDATE', [eventId]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    if (error instanceof AppError) throw error;
    const pgError = error as { code?: string; message?: string };
    if (pgError?.code === '23505') {
      throw new AppError('CONFLICT', 'Aynı bilgiye sahip bir kayıt zaten mevcut.');
    }
    if (pgError?.code === '23514') {
      if (pgError.message?.includes('inventory allocation exceeds available quantity')) {
        throw new AppError('CONFLICT', 'Seçilen tarih aralığında yeterli ekipman adedi bulunmuyor.');
      }
      throw new AppError('VALIDATION_ERROR', 'Girilen değerler veritabanı sınırlarını karşılamıyor.');
    }
    throw toAppError(error, 'INTERNAL', fallbackMessage);
  } finally {
    client.release();
  }
}

async function recordHistory(
  client: PoolClient,
  entry: {
    eventId: string;
    entityType:
      | 'category'
      | 'sponsor'
      | 'budget_item'
      | 'inventory_item'
      | 'inventory_allocation'
      | 'catering'
      | 'task';
    entityId: string;
    action: 'created' | 'updated' | 'deleted' | 'returned';
    actorUserId: string;
    beforeData: Record<string, unknown> | null;
    afterData: Record<string, unknown> | null;
  },
) {
  await client.query(
    `INSERT INTO event_budget_audit_history (
       event_id, entity_type, entity_id, action, actor_user_id, before_data, after_data
     )
     VALUES ($1::bigint, $2, $3::bigint, $4, $5, $6::jsonb, $7::jsonb)`,
    [
      entry.eventId,
      entry.entityType,
      entry.entityId,
      entry.action,
      entry.actorUserId,
      entry.beforeData ? JSON.stringify(entry.beforeData) : null,
      entry.afterData ? JSON.stringify(entry.afterData) : null,
    ],
  );
  await insertAuditLog(
    {
      actorUserId: entry.actorUserId,
      action: `budget:${entry.entityType}_${entry.action}`,
      resourceType: entry.entityType,
      resourceId: entry.entityId,
      eventId: entry.eventId,
      outcome: 'succeeded',
      metadata: { beforeData: entry.beforeData, afterData: entry.afterData },
    },
    client,
  );
}

export async function getBudgetDashboard(principal: AuthenticatedPrincipal, eventSlug: string) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const data = await fetchBudgetDashboardData(getDatabasePool(), event.id, event.slug);
  return {
    event: { id: event.id, slug: event.slug, name: event.name },
    ...data,
  };
}

// --- Categories ---
export async function saveBudgetCategory(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const name = assertText(input.name, 100, 'Kategori adı');
  const kind = input.kind;
  if (kind !== 'income' && kind !== 'expense') {
    throw new AppError('VALIDATION_ERROR', 'Kategori türü gelir veya gider olmalıdır.');
  }
  const id = input.id ? requireId(input.id, 'Kategori') : null;

  return withEventTx(
    event.id,
    async (client) => {
      if (!id) {
        const res = await client.query<{ id: string; revision: number }>(
          `INSERT INTO event_budget_categories (event_id, name, kind)
           VALUES ($1::bigint, $2, $3)
           RETURNING id::text AS id, revision`,
          [event.id, name, kind],
        );
        await recordHistory(client, {
          eventId: event.id,
          entityType: 'category',
          entityId: res.rows[0].id,
          action: 'created',
          actorUserId: principal.userId,
          beforeData: null,
          afterData: { name, kind },
        });
        return res.rows[0];
      }

      const revision = assertRevision(input.revision);
      const before = await client.query<{ name: string; kind: BudgetDirection; revision: number }>(
        `SELECT name, kind, revision FROM event_budget_categories
         WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE`,
        [event.id, id],
      );
      if (!before.rows[0]) throw new AppError('NOT_FOUND', 'Kategori bulunamadı.');
      if (before.rows[0].revision !== revision) {
        throw new AppError('CONFLICT', 'Bu kategori başka bir organizatör tarafından güncellendi.');
      }

      if (before.rows[0].kind !== kind) {
        const used = await client.query(
          `SELECT 1 FROM event_budget_items WHERE event_id = $1::bigint AND category_id = $2::bigint LIMIT 1`,
          [event.id, id],
        );
        if (used.rowCount) {
          throw new AppError('CONFLICT', 'İçinde kalem olan kategorinin türü değiştirilemez.');
        }
      }

      const upd = await client.query<{ id: string; revision: number }>(
        `UPDATE event_budget_categories
         SET name = $3, kind = $4, revision = revision + 1
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $5
         RETURNING id::text AS id, revision`,
        [event.id, id, name, kind, revision],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'category',
        entityId: id,
        action: 'updated',
        actorUserId: principal.userId,
        beforeData: { name: before.rows[0].name, kind: before.rows[0].kind },
        afterData: { name, kind },
      });
      return upd.rows[0];
    },
    'Harcama kategorisi kaydedilemedi.',
  );
}

// --- Sponsors ---
export async function saveSponsor(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const name = assertText(input.name, 150, 'Sponsor adı');
  const category = assertText(input.category ?? '', 100, 'Sponsor kategorisi', false);
  const websiteUrl = assertHttpsUrl(input.websiteUrl, 'Sponsor bağlantısı');
  const supportType = input.supportType as SponsorSupportType;
  if (supportType !== 'cash' && supportType !== 'in_kind' && supportType !== 'both') {
    throw new AppError('VALIDATION_ERROR', 'Sponsor destek türü geçersiz.');
  }
  const cashAmountCents = supportType === 'in_kind' ? 0 : assertCents(input.cashAmountCents, 'Nakdi destek');
  const inKindDescription =
    supportType === 'cash' ? '' : assertText(input.inKindDescription, 1000, 'Ayni destek açıklaması', true);
  const inKindValueCents =
    supportType === 'cash' ? 0 : assertCents(input.inKindValueCents ?? 0, 'Ayni destek tahmini değeri');
  if ((supportType === 'cash' || supportType === 'both') && cashAmountCents <= 0) {
    throw new AppError('VALIDATION_ERROR', 'Nakdi destek tutarı sıfırdan büyük olmalıdır.');
  }
  const showOnPublicPage = Boolean(input.showOnPublicPage);
  const logoFileId =
    input.logoFileId === null || input.logoFileId === undefined || input.logoFileId === ''
      ? null
      : typeof input.logoFileId === 'string' && UUID_RE.test(input.logoFileId)
        ? input.logoFileId.toLowerCase()
        : (() => {
            throw new AppError('VALIDATION_ERROR', 'Sponsor logosu kimliği geçersiz.');
          })();
  const id = input.id ? requireId(input.id, 'Sponsor') : null;

  const removedPaths: string[] = [];
  const saved = await withEventTx(
    event.id,
    async (client) => {
      // A stale form must get 409 even if the logo it still names was deleted meanwhile.
      if (id) {
        const current = await client.query<{ revision: number }>(
          `SELECT revision FROM event_sponsors WHERE event_id = $1::bigint AND id = $2::bigint`,
          [event.id, id],
        );
        if (!current.rows[0]) throw new AppError('NOT_FOUND', 'Sponsor bulunamadı.');
        if (current.rows[0].revision !== assertRevision(input.revision)) {
          throw new AppError(
            'CONFLICT',
            'Bu sponsor kaydı başka bir organizatör tarafından değiştirildi. Yazdığınız bilgiler korunuyor.',
          );
        }
      }
      if (logoFileId) {
        const logo = await client.query(
          `SELECT 1 FROM social_media_files
           WHERE event_id = $1::bigint AND id = $2::uuid
             AND purpose = 'sponsor_logo' AND scan_status = 'clean'`,
          [event.id, logoFileId],
        );
        if (!logo.rowCount) {
          throw new AppError('VALIDATION_ERROR', 'Seçilen sponsor logosu geçersiz veya taramadan geçmedi.');
        }
      }

      const afterData = {
        name,
        category,
        websiteUrl,
        logoFileId,
        supportType,
        cashAmountCents,
        inKindDescription,
        inKindValueCents,
        showOnPublicPage,
      };

      if (!id) {
        const ins = await client.query<{ id: string; revision: number }>(
          `INSERT INTO event_sponsors (
             event_id, name, category, website_url, logo_file_id, support_type,
             cash_amount_cents, in_kind_description, in_kind_value_cents,
             show_on_public_page, created_by
           )
           VALUES ($1::bigint, $2, $3, $4, $5::uuid, $6, $7::bigint, $8, $9::bigint, $10, $11)
           RETURNING id::text AS id, revision`,
          [
            event.id,
            name,
            category,
            websiteUrl,
            logoFileId,
            supportType,
            cashAmountCents,
            inKindDescription,
            inKindValueCents,
            showOnPublicPage,
            principal.userId,
          ],
        );
        await recordHistory(client, {
          eventId: event.id,
          entityType: 'sponsor',
          entityId: ins.rows[0].id,
          action: 'created',
          actorUserId: principal.userId,
          beforeData: null,
          afterData,
        });
        return ins.rows[0];
      }

      const revision = assertRevision(input.revision);
      const beforeRes = await client.query<Record<string, unknown>>(
        `SELECT name, category, website_url AS "websiteUrl", logo_file_id::text AS "logoFileId",
                support_type AS "supportType", cash_amount_cents::bigint AS "cashAmountCents",
                in_kind_description AS "inKindDescription", in_kind_value_cents::bigint AS "inKindValueCents",
                show_on_public_page AS "showOnPublicPage", revision
         FROM event_sponsors WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE`,
        [event.id, id],
      );
      const before = beforeRes.rows[0];
      if (!before) throw new AppError('NOT_FOUND', 'Sponsor bulunamadı.');

      const upd = await client.query<{ id: string; revision: number }>(
        `UPDATE event_sponsors
         SET name = $3, category = $4, website_url = $5, logo_file_id = $6::uuid,
             support_type = $7, cash_amount_cents = $8::bigint, in_kind_description = $9,
             in_kind_value_cents = $10::bigint, show_on_public_page = $11,
             revision = revision + 1, updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $12
         RETURNING id::text AS id, revision`,
        [
          event.id,
          id,
          name,
          category,
          websiteUrl,
          logoFileId,
          supportType,
          cashAmountCents,
          inKindDescription,
          inKindValueCents,
          showOnPublicPage,
          revision,
        ],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'sponsor',
        entityId: id,
        action: 'updated',
        actorUserId: principal.userId,
        beforeData: before,
        afterData,
      });
      if (typeof before.logoFileId === 'string' && before.logoFileId !== logoFileId) {
        removedPaths.push(...(await deleteUnusedMedia(client, event.id, { fileId: before.logoFileId })));
      }
      return upd.rows[0];
    },
    'Sponsor kaydedilemedi.',
  );
  for (const storagePath of removedPaths) await removeStoredSocialFile(storagePath);
  return saved;
}

export async function deleteSponsor(principal: AuthenticatedPrincipal, eventSlug: string, sponsorId: string) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const id = requireId(sponsorId, 'Sponsor');
  const removedPaths: string[] = [];
  const deleted = await withEventTx(
    event.id,
    async (client) => {
      const del = await client.query<Record<string, unknown>>(
        `DELETE FROM event_sponsors
         WHERE event_id = $1::bigint AND id = $2::bigint
         RETURNING name, category, support_type AS "supportType", logo_file_id::text AS "logoFileId",
                   cash_amount_cents::bigint AS "cashAmountCents",
                   in_kind_description AS "inKindDescription",
                   in_kind_value_cents::bigint AS "inKindValueCents"`,
        [event.id, id],
      );
      if (!del.rows[0]) throw new AppError('NOT_FOUND', 'Sponsor bulunamadı.');
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'sponsor',
        entityId: id,
        action: 'deleted',
        actorUserId: principal.userId,
        beforeData: del.rows[0],
        afterData: null,
      });
      const logoId = del.rows[0].logoFileId;
      if (typeof logoId === 'string') {
        removedPaths.push(...(await deleteUnusedMedia(client, event.id, { fileId: logoId })));
      }
      return { deleted: true };
    },
    'Sponsor silinemedi.',
  );
  for (const storagePath of removedPaths) await removeStoredSocialFile(storagePath);
  return deleted;
}

// --- Budget items ---
export async function saveBudgetItem(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const direction = input.direction;
  if (direction !== 'income' && direction !== 'expense') {
    throw new AppError('VALIDATION_ERROR', 'Kalem türü gelir veya gider olmalıdır.');
  }
  const title = assertText(input.title, 200, 'Kalem başlığı');
  const categoryId = input.categoryId ? requireId(input.categoryId, 'Kategori') : null;
  const plannedAmountCents = assertCents(input.plannedAmountCents, 'Planlanan tutar');
  const actualAmountCents = assertCents(input.actualAmountCents, 'Gerçekleşen tutar');
  const itemDate = assertDate(input.itemDate, 'Tarih', false)!;
  const note = assertText(input.note ?? '', 1000, 'Not', false);
  const id = input.id ? requireId(input.id, 'Bütçe kalemi') : null;

  return withEventTx(
    event.id,
    async (client) => {
      if (categoryId) {
        const cat = await client.query<{ kind: string }>(
          `SELECT kind FROM event_budget_categories WHERE event_id = $1::bigint AND id = $2::bigint`,
          [event.id, categoryId],
        );
        if (!cat.rows[0]) throw new AppError('NOT_FOUND', 'Kategori bulunamadı.');
        if (cat.rows[0].kind !== direction) {
          throw new AppError('VALIDATION_ERROR', 'Kategori türü bütçe kaleminin yönüyle eşleşmelidir.');
        }
      }

      const afterData = { direction, title, categoryId, plannedAmountCents, actualAmountCents, itemDate, note };
      if (!id) {
        const ins = await client.query<{ id: string; revision: number }>(
          `INSERT INTO event_budget_items (
             event_id, category_id, direction, title, planned_amount_cents,
             actual_amount_cents, item_date, note, created_by
           )
           VALUES ($1::bigint, $2::bigint, $3, $4, $5::bigint, $6::bigint, $7::date, $8, $9)
           RETURNING id::text AS id, revision`,
          [event.id, categoryId, direction, title, plannedAmountCents, actualAmountCents, itemDate, note, principal.userId],
        );
        await recordHistory(client, {
          eventId: event.id,
          entityType: 'budget_item',
          entityId: ins.rows[0].id,
          action: 'created',
          actorUserId: principal.userId,
          beforeData: null,
          afterData,
        });
        return ins.rows[0];
      }

      const revision = assertRevision(input.revision);
      const beforeRes = await client.query<Record<string, unknown>>(
        `SELECT direction, title, category_id::text AS "categoryId",
                planned_amount_cents::bigint AS "plannedAmountCents",
                actual_amount_cents::bigint AS "actualAmountCents",
                to_char(item_date, 'YYYY-MM-DD') AS "itemDate", note, revision
         FROM event_budget_items WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE`,
        [event.id, id],
      );
      const before = beforeRes.rows[0];
      if (!before) throw new AppError('NOT_FOUND', 'Bütçe kalemi bulunamadı.');
      if (Number(before.revision) !== revision) {
        throw new AppError('CONFLICT', 'Bu bütçe kalemi başka bir organizatör tarafından değiştirildi. Metniniz korunuyor.');
      }

      const upd = await client.query<{ id: string; revision: number }>(
        `UPDATE event_budget_items
         SET category_id = $3::bigint, direction = $4, title = $5,
             planned_amount_cents = $6::bigint, actual_amount_cents = $7::bigint,
             item_date = $8::date, note = $9, revision = revision + 1, updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $10
         RETURNING id::text AS id, revision`,
        [event.id, id, categoryId, direction, title, plannedAmountCents, actualAmountCents, itemDate, note, revision],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'budget_item',
        entityId: id,
        action: 'updated',
        actorUserId: principal.userId,
        beforeData: before,
        afterData,
      });
      return upd.rows[0];
    },
    'Bütçe kalemi kaydedilemedi.',
  );
}

export async function deleteBudgetItem(principal: AuthenticatedPrincipal, eventSlug: string, itemId: string) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const id = requireId(itemId, 'Bütçe kalemi');
  return withEventTx(
    event.id,
    async (client) => {
      const del = await client.query<Record<string, unknown>>(
        `DELETE FROM event_budget_items
         WHERE event_id = $1::bigint AND id = $2::bigint
         RETURNING direction, title, planned_amount_cents::bigint AS "plannedAmountCents",
                   actual_amount_cents::bigint AS "actualAmountCents", to_char(item_date, 'YYYY-MM-DD') AS "itemDate"`,
        [event.id, id],
      );
      if (!del.rows[0]) throw new AppError('NOT_FOUND', 'Bütçe kalemi bulunamadı.');
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'budget_item',
        entityId: id,
        action: 'deleted',
        actorUserId: principal.userId,
        beforeData: del.rows[0],
        afterData: null,
      });
      return { deleted: true };
    },
    'Bütçe kalemi silinemedi.',
  );
}

// --- Inventory & Allocations ---
export async function saveInventoryItem(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const name = assertText(input.name, 150, 'Ekipman adı');
  const category = assertText(input.category ?? '', 100, 'Ekipman kategorisi', false);
  const totalQuantity = assertIntRange(input.totalQuantity, 1, 100_000, 'Toplam adet');
  const note = assertText(input.note ?? '', 1000, 'Not', false);
  const id = input.id ? requireId(input.id, 'Ekipman') : null;

  return withEventTx(
    event.id,
    async (client) => {
      if (!id) {
        const ins = await client.query<{ id: string; revision: number }>(
          `INSERT INTO event_inventory_items (event_id, name, category, total_quantity, note)
           VALUES ($1::bigint, $2, $3, $4, $5)
           RETURNING id::text AS id, revision`,
          [event.id, name, category, totalQuantity, note],
        );
        await recordHistory(client, {
          eventId: event.id,
          entityType: 'inventory_item',
          entityId: ins.rows[0].id,
          action: 'created',
          actorUserId: principal.userId,
          beforeData: null,
          afterData: { name, category, totalQuantity, note },
        });
        return ins.rows[0];
      }

      const revision = assertRevision(input.revision);
      const beforeRes = await client.query<Record<string, unknown>>(
        `SELECT name, category, total_quantity AS "totalQuantity", note, revision
         FROM event_inventory_items WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE`,
        [event.id, id],
      );
      const before = beforeRes.rows[0];
      if (!before) throw new AppError('NOT_FOUND', 'Ekipman bulunamadı.');
      if (Number(before.revision) !== revision) {
        throw new AppError('CONFLICT', 'Bu ekipman kaydı başka bir organizatör tarafından değiştirildi.');
      }

      // Check existing overlapping active allocations do not exceed reduced quantity.
      const peakRes = await client.query<{ peak: number }>(
        `WITH events_pts AS (
           SELECT starts_at AS ts, quantity AS delta
           FROM event_inventory_allocations
           WHERE event_id = $1::bigint AND inventory_item_id = $2::bigint AND status = 'allocated'
           UNION ALL
           SELECT ends_at AS ts, -quantity AS delta
           FROM event_inventory_allocations
           WHERE event_id = $1::bigint AND inventory_item_id = $2::bigint AND status = 'allocated'
         ),
         grouped AS (SELECT ts, SUM(delta) AS net FROM events_pts GROUP BY ts),
         running AS (SELECT SUM(net) OVER (ORDER BY ts ASC) AS qty FROM grouped)
         SELECT COALESCE(MAX(qty), 0)::int AS peak FROM running`,
        [event.id, id],
      );
      if ((peakRes.rows[0]?.peak ?? 0) > totalQuantity) {
        throw new AppError('CONFLICT', 'Etkin tahsisler yeni toplam adedi aşıyor.');
      }

      const upd = await client.query<{ id: string; revision: number }>(
        `UPDATE event_inventory_items
         SET name = $3, category = $4, total_quantity = $5, note = $6,
             revision = revision + 1, updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $7
         RETURNING id::text AS id, revision`,
        [event.id, id, name, category, totalQuantity, note, revision],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'inventory_item',
        entityId: id,
        action: 'updated',
        actorUserId: principal.userId,
        beforeData: before,
        afterData: { name, category, totalQuantity, note },
      });
      return upd.rows[0];
    },
    'Ekipman kaydedilemedi.',
  );
}

/**
 * Allocates inventory with strict locking order: events -> event_inventory_items -> capacity sweep-line.
 * Prevents over-allocation even under concurrent requests.
 */
export async function allocateInventory(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const inventoryItemId = requireId(input.inventoryItemId, 'Ekipman');
  const targetType = input.targetType;
  if (targetType !== 'team' && targetType !== 'area') {
    throw new AppError('VALIDATION_ERROR', 'Tahsis hedefi takım veya alan olmalıdır.');
  }
  const teamId = targetType === 'team' ? requireId(input.teamId, 'Takım') : null;
  const areaName = targetType === 'area' ? assertText(input.areaName, 150, 'Alan adı', true) : '';
  const quantity = assertIntRange(input.quantity, 1, 100_000, 'Tahsis adedi');
  const startsAt = parseTurkeyDateTime(input.startsAt, 'Tahsis başlangıcı', false)!;
  const endsAt = parseTurkeyDateTime(input.endsAt, 'Tahsis bitişi', false)!;
  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new AppError('VALIDATION_ERROR', 'Tahsis bitişi başlangıçtan sonra olmalıdır.');
  }
  const note = assertText(input.note ?? '', 1000, 'Not', false);

  return withEventTx(
    event.id,
    async (client) => {
      // Lock inventory item deterministically after events row lock.
      const itemRes = await client.query<{ totalQuantity: number }>(
        `SELECT total_quantity AS "totalQuantity"
         FROM event_inventory_items
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [event.id, inventoryItemId],
      );
      const item = itemRes.rows[0];
      if (!item) throw new AppError('NOT_FOUND', 'Ekipman bulunamadı.');

      if (teamId) {
        const teamRes = await client.query(
          `SELECT 1 FROM event_teams WHERE event_id = $1::bigint AND id = $2::bigint`,
          [event.id, teamId],
        );
        if (!teamRes.rowCount) throw new AppError('NOT_FOUND', 'Takım bulunamadı.');
      }

      // Compute peak simultaneous quantity (DB trigger also enforces this invariant!).
      const peakRes = await client.query<{ peak: number }>(
        `WITH relevant AS (
           SELECT starts_at, ends_at, quantity
           FROM event_inventory_allocations
           WHERE event_id = $1::bigint
             AND inventory_item_id = $2::bigint
             AND status = 'allocated'
             AND starts_at < $4::timestamptz
             AND ends_at > $3::timestamptz
           UNION ALL
           SELECT $3::timestamptz, $4::timestamptz, $5::int
         ),
         pts AS (
           SELECT starts_at AS ts, quantity AS delta FROM relevant
           UNION ALL
           SELECT ends_at AS ts, -quantity AS delta FROM relevant
         ),
         grouped AS (SELECT ts, SUM(delta) AS net FROM pts GROUP BY ts),
         running AS (SELECT SUM(net) OVER (ORDER BY ts ASC) AS qty FROM grouped)
         SELECT COALESCE(MAX(qty), 0)::int AS peak FROM running`,
        [event.id, inventoryItemId, startsAt, endsAt, quantity],
      );
      if ((peakRes.rows[0]?.peak ?? 0) > item.totalQuantity) {
        throw new AppError(
          'CONFLICT',
          `Seçilen tarih aralığında yeterli ekipman yok (en fazla ${item.totalQuantity} adet).`,
        );
      }

      const ins = await client.query<{ id: string }>(
        `INSERT INTO event_inventory_allocations (
           event_id, inventory_item_id, target_type, team_id, area_name,
           quantity, starts_at, ends_at, note, created_by
         )
         VALUES ($1::bigint, $2::bigint, $3, $4::bigint, $5, $6, $7::timestamptz, $8::timestamptz, $9, $10)
         RETURNING id::text AS id`,
        [event.id, inventoryItemId, targetType, teamId, areaName, quantity, startsAt, endsAt, note, principal.userId],
      );

      await recordHistory(client, {
        eventId: event.id,
        entityType: 'inventory_allocation',
        entityId: ins.rows[0].id,
        action: 'created',
        actorUserId: principal.userId,
        beforeData: null,
        afterData: { inventoryItemId, targetType, teamId, areaName, quantity, startsAt, endsAt, note },
      });
      return ins.rows[0];
    },
    'Ekipman tahsisi yapılamadı.',
  );
}

export async function returnInventoryAllocation(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  allocationId: string,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const id = requireId(allocationId, 'Tahsis');
  return withEventTx(
    event.id,
    async (client) => {
      const beforeRes = await client.query<{ status: string; quantity: number; inventoryItemId: string }>(
        `SELECT status, quantity, inventory_item_id::text AS "inventoryItemId"
         FROM event_inventory_allocations
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [event.id, id],
      );
      if (!beforeRes.rows[0]) throw new AppError('NOT_FOUND', 'Tahsis bulunamadı.');
      if (beforeRes.rows[0].status === 'returned') {
        throw new AppError('CONFLICT', 'Bu tahsis zaten iade edildi.');
      }

      await client.query(
        `UPDATE event_inventory_allocations
         SET status = 'returned', returned_at = clock_timestamp(), revision = revision + 1
         WHERE event_id = $1::bigint AND id = $2::bigint`,
        [event.id, id],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'inventory_allocation',
        entityId: id,
        action: 'returned',
        actorUserId: principal.userId,
        beforeData: beforeRes.rows[0],
        afterData: { ...beforeRes.rows[0], status: 'returned' },
      });
      return { id, status: 'returned' };
    },
    'İade işlemi tamamlanamadı.',
  );
}

// --- Catering ---
export async function saveCateringItem(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const title = assertText(input.title, 200, 'Yemek/ikram başlığı');
  const personCount = assertIntRange(input.personCount, 1, 100_000, 'Kişi sayısı');
  const unitAmountCents = assertCents(input.unitAmountCents, 'Birim tutar', 100_000_000);
  const itemDate = assertDate(input.itemDate, 'Tarih', false)!;
  const note = assertText(input.note ?? '', 1000, 'Not', false);
  const id = input.id ? requireId(input.id, 'Yemek/ikram') : null;

  return withEventTx(
    event.id,
    async (client) => {
      const afterData = {
        title,
        personCount,
        unitAmountCents,
        totalAmountCents: personCount * unitAmountCents,
        itemDate,
        note,
      };
      if (!id) {
        const ins = await client.query<{ id: string; revision: number }>(
          `INSERT INTO event_catering_items (event_id, title, person_count, unit_amount_cents, item_date, note, created_by)
           VALUES ($1::bigint, $2, $3, $4::bigint, $5::date, $6, $7)
           RETURNING id::text AS id, revision`,
          [event.id, title, personCount, unitAmountCents, itemDate, note, principal.userId],
        );
        await recordHistory(client, {
          eventId: event.id,
          entityType: 'catering',
          entityId: ins.rows[0].id,
          action: 'created',
          actorUserId: principal.userId,
          beforeData: null,
          afterData,
        });
        return ins.rows[0];
      }

      const revision = assertRevision(input.revision);
      const beforeRes = await client.query<Record<string, unknown>>(
        `SELECT title, person_count AS "personCount", unit_amount_cents::bigint AS "unitAmountCents",
                total_amount_cents::bigint AS "totalAmountCents",
                to_char(item_date, 'YYYY-MM-DD') AS "itemDate", note, revision
         FROM event_catering_items WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE`,
        [event.id, id],
      );
      const before = beforeRes.rows[0];
      if (!before) throw new AppError('NOT_FOUND', 'Yemek/ikram kaydı bulunamadı.');
      if (Number(before.revision) !== revision) {
        throw new AppError('CONFLICT', 'Bu yemek/ikram kaydı başka bir organizatör tarafından değiştirildi.');
      }

      const upd = await client.query<{ id: string; revision: number }>(
        `UPDATE event_catering_items
         SET title = $3, person_count = $4, unit_amount_cents = $5::bigint,
             item_date = $6::date, note = $7, revision = revision + 1, updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $8
         RETURNING id::text AS id, revision`,
        [event.id, id, title, personCount, unitAmountCents, itemDate, note, revision],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'catering',
        entityId: id,
        action: 'updated',
        actorUserId: principal.userId,
        beforeData: before,
        afterData,
      });
      return upd.rows[0];
    },
    'Yemek/ikram kaydedilemedi.',
  );
}

export async function deleteCateringItem(principal: AuthenticatedPrincipal, eventSlug: string, cateringId: string) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const id = requireId(cateringId, 'Yemek/ikram');
  return withEventTx(
    event.id,
    async (client) => {
      const del = await client.query<Record<string, unknown>>(
        `DELETE FROM event_catering_items
         WHERE event_id = $1::bigint AND id = $2::bigint
         RETURNING title, person_count AS "personCount", unit_amount_cents::bigint AS "unitAmountCents",
                   total_amount_cents::bigint AS "totalAmountCents"`,
        [event.id, id],
      );
      if (!del.rows[0]) throw new AppError('NOT_FOUND', 'Yemek/ikram kaydı bulunamadı.');
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'catering',
        entityId: id,
        action: 'deleted',
        actorUserId: principal.userId,
        beforeData: del.rows[0],
        afterData: null,
      });
      return { deleted: true };
    },
    'Yemek/ikram kaydı silinemedi.',
  );
}

// --- Organizer Tasks ---
export async function saveOrganizerTask(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const title = assertText(input.title, 200, 'Görev başlığı');
  const assigneeUserId =
    input.assigneeUserId === null || input.assigneeUserId === undefined || input.assigneeUserId === ''
      ? null
      : assertText(input.assigneeUserId, 128, 'Sorumlu organizatör', true);
  const dueDate = assertDate(input.dueDate, 'Son tarih', true);
  const status = (input.status ?? 'todo') as TaskStatus;
  if (status !== 'todo' && status !== 'doing' && status !== 'done') {
    throw new AppError('VALIDATION_ERROR', 'Görev durumu geçersiz.');
  }
  const note = assertText(input.note ?? '', 1000, 'Not', false);
  const id = input.id ? requireId(input.id, 'Görev') : null;

  return withEventTx(
    event.id,
    async (client) => {
      if (assigneeUserId) {
        const valid = await client.query(
          `SELECT 1 FROM event_memberships
           WHERE event_id = $1::bigint AND user_id = $2 AND role_code = 'organizer' AND status = 'active'`,
          [event.id, assigneeUserId],
        );
        if (!valid.rowCount) {
          throw new AppError('VALIDATION_ERROR', 'Görev sorumlusu bu etkinliğin etkin organizatörü olmalıdır.');
        }
      }

      const afterData = { title, assigneeUserId, dueDate, status, note };
      if (!id) {
        const ins = await client.query<{ id: string; revision: number }>(
          `INSERT INTO event_organizer_tasks (
             event_id, title, assignee_user_id, due_date, status, note, created_by
           )
           VALUES ($1::bigint, $2, $3, $4::date, $5, $6, $7)
           RETURNING id::text AS id, revision`,
          [event.id, title, assigneeUserId, dueDate, status, note, principal.userId],
        );
        await recordHistory(client, {
          eventId: event.id,
          entityType: 'task',
          entityId: ins.rows[0].id,
          action: 'created',
          actorUserId: principal.userId,
          beforeData: null,
          afterData,
        });
        return ins.rows[0];
      }

      const revision = assertRevision(input.revision);
      const beforeRes = await client.query<Record<string, unknown>>(
        `SELECT title, assignee_user_id AS "assigneeUserId", to_char(due_date, 'YYYY-MM-DD') AS "dueDate",
                status, note, revision
         FROM event_organizer_tasks WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE`,
        [event.id, id],
      );
      const before = beforeRes.rows[0];
      if (!before) throw new AppError('NOT_FOUND', 'Görev bulunamadı.');
      if (Number(before.revision) !== revision) {
        throw new AppError('CONFLICT', 'Bu görev başka bir organizatör tarafından değiştirildi.');
      }

      const upd = await client.query<{ id: string; revision: number }>(
        `UPDATE event_organizer_tasks
         SET title = $3, assignee_user_id = $4, due_date = $5::date,
             status = $6, note = $7, revision = revision + 1, updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint AND revision = $8
         RETURNING id::text AS id, revision`,
        [event.id, id, title, assigneeUserId, dueDate, status, note, revision],
      );
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'task',
        entityId: id,
        action: 'updated',
        actorUserId: principal.userId,
        beforeData: before,
        afterData,
      });
      return upd.rows[0];
    },
    'Görev kaydedilemedi.',
  );
}

export async function deleteOrganizerTask(principal: AuthenticatedPrincipal, eventSlug: string, taskId: string) {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const id = requireId(taskId, 'Görev');
  return withEventTx(
    event.id,
    async (client) => {
      const del = await client.query<Record<string, unknown>>(
        `DELETE FROM event_organizer_tasks
         WHERE event_id = $1::bigint AND id = $2::bigint
         RETURNING title, status, to_char(due_date, 'YYYY-MM-DD') AS "dueDate"`,
        [event.id, id],
      );
      if (!del.rows[0]) throw new AppError('NOT_FOUND', 'Görev bulunamadı.');
      await recordHistory(client, {
        eventId: event.id,
        entityType: 'task',
        entityId: id,
        action: 'deleted',
        actorUserId: principal.userId,
        beforeData: del.rows[0],
        afterData: null,
      });
      return { deleted: true };
    },
    'Görev silinemedi.',
  );
}

// --- CSV Cost Report (formula-injection safe) ---
export async function exportBudgetCsv(principal: AuthenticatedPrincipal, eventSlug: string): Promise<string> {
  const { event } = await authorizeOrganizer(principal, eventSlug);
  const data = await fetchBudgetDashboardData(getDatabasePool(), event.id, event.slug);

  const header = ['Kategori', 'Tür', 'Planlanan (TL)', 'Gerçekleşen (TL)', 'Not'];
  const rows: unknown[][] = [header];

  for (const row of data.summary.byCategory) {
    rows.push([
      row.category,
      row.direction === 'income' ? 'Gelir' : 'Gider',
      row.plannedCents,
      row.actualCents,
      'Kategori özeti',
    ]);
  }
  rows.push(['Ayni sponsor desteği (nakit dışı)', 'Bilgi', data.summary.sponsorInKindValueCents, data.summary.sponsorInKindValueCents, 'Nakit toplamına dahil edilmez']);
  rows.push(['Bekleyen eğitmen hakedişi', 'Bilgi', data.summary.payoutPendingCents, 0, 'Henüz onaylanmadığı için gidere dahil değil']);
  rows.push(['Toplam gelir', 'Özet', data.summary.totalIncomePlannedCents, data.summary.totalIncomeActualCents, 'Nakdi sponsor desteği dahil (tek sayım)']);
  rows.push(['Toplam gider', 'Özet', data.summary.totalExpensePlannedCents, data.summary.totalExpenseActualCents, 'Yemek ve onaylı/ödenen hakediş dahil (tek sayım)']);
  rows.push(['Kalan bakiye', 'Özet', data.summary.balancePlannedCents, data.summary.balanceActualCents, 'Gelir - Gider']);

  for (const item of data.items) {
    rows.push([
      item.categoryName || 'Diğer',
      item.direction === 'income' ? 'Gelir kalemi' : 'Gider kalemi',
      item.plannedAmountCents,
      item.actualAmountCents,
      `${item.title}${item.note ? ' — ' + item.note : ''} (${item.itemDate})`,
    ]);
  }

  return '\uFEFF' + rows.map((row) => row.map(csvSafeCell).join(';')).join('\r\n');
}
