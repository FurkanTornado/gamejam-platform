import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getDatabasePool } from '@/lib/db/pool';
import { insertAuditLog } from '@/lib/auth/auth-repository';
import { authorizeEventAction } from '@/lib/auth/authorization-service';
import type { AuthenticatedPrincipal } from '@/lib/auth/roles';
import { AppError, toAppError } from '@/lib/errors/app-error';
import { isDatabaseId } from '@/lib/applications/validation';
import { consumeEventRateLimit } from './rate-limit';
import {
  SOCIAL_FILE_LIMITS,
  processAndStoreSocialUpload,
  removeStoredSocialFile,
  resolveStoredSocialFile,
  sanitizeDisplayFilename,
  writeSocialUploadStream,
} from './social-files';
import {
  countUnusedMedia,
  deleteUnusedMedia,
  listSocialFeed,
  makeSocialMemberRef,
  type SocialMediaDto,
  type SocialPostDto,
} from './social-repository';

const UNUSED_MEDIA_MAX_AGE_HOURS = 24;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INVALID_UNICODE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;

type EventAccess = {
  id: string;
  slug: string;
  name: string;
  status: string;
  isPublic: boolean;
  isActiveMember: boolean;
  isOrganizer: boolean;
};

function assertText(value: unknown, max: number, label: string, required = false): string {
  if (typeof value !== 'string' || value.includes('\0') || INVALID_UNICODE.test(value)) {
    throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    throw new AppError('VALIDATION_ERROR', `${label} zorunludur.`);
  }
  if (trimmed.length > max) {
    throw new AppError('VALIDATION_ERROR', `${label} en fazla ${max} karakter olabilir.`);
  }
  return trimmed;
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

function requireId(value: unknown, label: string): string {
  if (!isDatabaseId(value)) throw new AppError('VALIDATION_ERROR', `${label} kimliği geçersiz.`);
  return value;
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new AppError('NOT_FOUND', `${label} bulunamadı.`);
  }
  return value.toLowerCase();
}

function optionalDate(value: string | null | undefined, label: string): string | undefined {
  if (!value) return undefined;
  if (!DATE_RE.test(value)) throw new AppError('VALIDATION_ERROR', `${label} geçersiz.`);
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new AppError('VALIDATION_ERROR', `${label} takvimde geçersiz.`);
  }
  return value;
}

async function resolveEventAccess(
  principal: AuthenticatedPrincipal | null,
  eventSlug: string,
): Promise<EventAccess> {
  const slug = eventSlug.trim();
  if (!slug || slug.includes('\0')) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  const pool = getDatabasePool();
  const eventRes = await pool.query<{
    id: string;
    slug: string;
    name: string;
    status: string;
    isPublic: boolean;
  }>(
    `SELECT
       id::text AS id,
       slug,
       name,
       status,
       (settings #>> '{visibility,public}' = 'true') AS "isPublic"
     FROM events
     WHERE slug = $1
     LIMIT 1`,
    [slug],
  );
  const event = eventRes.rows[0];
  if (!event) throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');

  let isActiveMember = false;
  let isOrganizer = false;
  if (principal) {
    const rolesRes = await pool.query<{ role_code: string }>(
      `SELECT role_code
       FROM event_memberships
       WHERE event_id = $1::bigint AND user_id = $2 AND status = 'active'`,
      [event.id, principal.userId],
    );
    isActiveMember = rolesRes.rowCount !== null && rolesRes.rowCount > 0;
    isOrganizer = rolesRes.rows.some((r) => r.role_code === 'organizer');
  }

  const publiclyVisible = event.status !== 'draft' && event.isPublic;
  // Active members keep access when the event is not public; visitors never do.
  const memberVisible = isActiveMember && event.status !== 'draft';
  if (!publiclyVisible && !memberVisible && !isOrganizer) {
    throw new AppError('NOT_FOUND', 'Etkinlik bulunamadı.');
  }

  return { ...event, isActiveMember, isOrganizer };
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
    throw toAppError(error, 'INTERNAL', fallbackMessage);
  } finally {
    client.release();
  }
}

export async function getSocialWall(
  principal: AuthenticatedPrincipal | null,
  eventSlug: string,
  filters: {
    album?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    page?: string | null;
    pageSize?: string | null;
  } = {},
): Promise<{
  event: { slug: string; name: string };
  canPost: boolean;
  isOrganizer: boolean;
  posts: SocialPostDto[];
  total: number;
  page: number;
  pageSize: number;
  albums: string[];
  taggableMembers: { ref: string; name: string }[];
  taggableTeams: { id: string; name: string }[];
  draftPhotos: SocialMediaDto[];
}> {
  const access = await resolveEventAccess(principal, eventSlug);
  const album = filters.album?.trim() || undefined;
  if (album && album.length > 100) throw new AppError('VALIDATION_ERROR', 'Albüm adı çok uzun.');
  const dateFrom = optionalDate(filters.dateFrom, 'Başlangıç tarihi');
  const dateTo = optionalDate(filters.dateTo, 'Bitiş tarihi');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new AppError('VALIDATION_ERROR', 'Başlangıç tarihi bitiş tarihinden sonra olamaz.');
  }

  const pageRaw = filters.page ? Number(filters.page) : 1;
  const pageSizeRaw = filters.pageSize ? Number(filters.pageSize) : 12;
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 ? Math.min(pageRaw, 1000) : 1;
  const pageSize = Number.isInteger(pageSizeRaw) && pageSizeRaw >= 1 ? Math.min(pageSizeRaw, 30) : 12;

  const pool = getDatabasePool();
  const feed = await listSocialFeed(pool, {
    eventId: access.id,
    eventSlug: access.slug,
    viewerUserId: principal?.userId ?? null,
    isActiveMember: access.isActiveMember,
    isOrganizer: access.isOrganizer,
    album,
    dateFrom,
    dateTo,
    page,
    pageSize,
    includeHidden: false,
  });

  let taggableMembers: { ref: string; name: string }[] = [];
  let taggableTeams: { id: string; name: string }[] = [];
  if (access.isActiveMember) {
    const [membersRes, teamsRes] = await Promise.all([
      pool.query<{ userId: string; name: string }>(
        `SELECT DISTINCT u.id AS "userId", u.name
         FROM event_memberships m
         JOIN "user" u ON u.id = m.user_id
         JOIN user_profiles p ON p.user_id = u.id
         WHERE m.event_id = $1::bigint
           AND m.status = 'active'
           AND p.account_status = 'active'
         ORDER BY u.name ASC`,
        [access.id],
      ),
      pool.query<{ id: string; name: string }>(
        `SELECT id::text AS id,
                CASE WHEN btrim(name) <> '' THEN name ELSE 'Takım #' || id::text END AS name
         FROM event_teams
         WHERE event_id = $1::bigint AND active = true
         ORDER BY name ASC`,
        [access.id],
      ),
    ]);
    taggableMembers = membersRes.rows.map((m) => ({
      ref: makeSocialMemberRef(access.id, m.userId),
      name: m.name,
    }));
    taggableTeams = teamsRes.rows;
  }

  // Own photos that were uploaded but never shared, so they can be reused or removed.
  let draftPhotos: SocialMediaDto[] = [];
  if (principal && access.isActiveMember) {
    const drafts = await pool.query<Omit<SocialMediaDto, 'url'>>(
      `SELECT id::text AS id, original_name AS "originalName", detected_mime_type AS mime, width, height
       FROM social_media_files
       WHERE event_id = $1::bigint AND uploaded_by = $2 AND purpose = 'post_photo'
         AND post_id IS NULL AND scan_status = 'clean'
       ORDER BY created_at ASC`,
      [access.id, principal.userId],
    );
    draftPhotos = drafts.rows.map((row) => ({
      ...row,
      url: `/api/events/${encodeURIComponent(access.slug)}/social/media/${encodeURIComponent(row.id)}`,
    }));
  }

  return {
    draftPhotos,
    event: { slug: access.slug, name: access.name },
    canPost: access.isActiveMember,
    isOrganizer: access.isOrganizer,
    posts: feed.posts,
    total: feed.total,
    page,
    pageSize,
    albums: feed.albums,
    taggableMembers,
    taggableTeams,
  };
}

/**
 * Streams an image upload to quarantine WITHOUT holding a DB connection,
 * validates signature, runs fail-closed scanner, strips metadata while preserving
 * upright orientation, then inserts metadata into social_media_files.
 */
export async function uploadSocialMediaFile(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  request: Request,
  purpose: 'post_photo' | 'sponsor_logo',
) {
  const access = await resolveEventAccess(principal, eventSlug);
  if (purpose === 'sponsor_logo') {
    if (!access.isOrganizer) throw new AppError('FORBIDDEN', 'Sponsor logosu yüklemek için organizatör yetkisi gerekir.');
  } else if (!access.isActiveMember) {
    throw new AppError('FORBIDDEN', 'Fotoğraf yüklemek için etkin etkinlik üyeliği gerekir.');
  }

  const originalName = sanitizeDisplayFilename(
    request.headers.get('x-file-name')
      ? decodeHeaderFilename(request.headers.get('x-file-name')!)
      : null,
  );

  const unsharedLimitError = () =>
    new AppError(
      'CONFLICT',
      `Kullanılmamış en fazla ${SOCIAL_FILE_LIMITS.maxUnsharedPerUser} dosyanız olabilir. Birini paylaşın veya silin.`,
    );
  // Each attempt counts against the rate limit, and old unused files are swept here
  // (no background process).
  const pre = await withEventTx(
    access.id,
    async (client) => {
      await consumeEventRateLimit(client, access.id, principal.userId, 'social_upload');
      const stale = await deleteUnusedMedia(client, access.id, { olderThanHours: UNUSED_MEDIA_MAX_AGE_HOURS });
      const unused = await countUnusedMedia(client, access.id, principal.userId, purpose);
      return { stale, full: unused >= SOCIAL_FILE_LIMITS.maxUnsharedPerUser };
    },
    'Görsel yüklenemedi.',
  );
  for (const stalePath of pre.stale) await removeStoredSocialFile(stalePath);
  if (pre.full) throw unsharedLimitError();

  // No DB connection held while streaming & scanning the file.
  const written = await writeSocialUploadStream(request);
  const processed = await processAndStoreSocialUpload(written.temporaryPath);

  const fileId = randomUUID();
  try {
    await withEventTx(
      access.id,
      async (client) => {
        // Re-checked under the lock: concurrent uploads may not pass the limit together.
        const unused = await countUnusedMedia(client, access.id, principal.userId, purpose);
        if (unused >= SOCIAL_FILE_LIMITS.maxUnsharedPerUser) throw unsharedLimitError();
        await client.query(
          `INSERT INTO social_media_files (
             id, event_id, uploaded_by, purpose, original_name,
             storage_relative_path, detected_mime_type, byte_size,
             width, height, sha256, scan_status, scan_adapter, scan_detail
           )
           VALUES (
             $1::uuid, $2::bigint, $3, $4, $5,
             $6, $7, $8::bigint,
             $9, $10, $11, $12, $13, $14
           )`,
          [
            fileId,
            access.id,
            principal.userId,
            purpose,
            originalName,
            processed.storagePath,
            processed.mime,
            processed.size,
            processed.width,
            processed.height,
            processed.sha256,
            processed.scan.verdict,
            processed.scan.adapter,
            processed.scan.detail,
          ],
        );
      },
      'Görsel kaydı oluşturulamadı.',
    );
  } catch (error) {
    await removeStoredSocialFile(processed.storagePath);
    throw error;
  }

  return {
    id: fileId,
    url:
      purpose === 'sponsor_logo'
        ? `/api/events/${encodeURIComponent(access.slug)}/sponsors/logo/${encodeURIComponent(fileId)}`
        : `/api/events/${encodeURIComponent(access.slug)}/social/media/${encodeURIComponent(fileId)}`,
    originalName,
    mime: processed.mime,
    size: processed.size,
    width: processed.width,
    height: processed.height,
  };
}

function decodeHeaderFilename(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function createSocialPost(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const access = await resolveEventAccess(principal, eventSlug);
  if (!access.isActiveMember) {
    throw new AppError('FORBIDDEN', 'Paylaşım yapmak için etkin etkinlik üyeliği gerekir.');
  }

  const caption = assertText(input.caption ?? '', 3000, 'Açıklama', false);
  const album = assertText(input.album ?? '', 100, 'Albüm', false);
  const videoUrl = assertHttpsUrl(input.videoUrl, 'Video bağlantısı');
  const visibility = input.visibility === undefined ? 'event_members' : input.visibility;
  if (visibility !== 'public' && visibility !== 'event_members') {
    throw new AppError('VALIDATION_ERROR', 'Görünürlük seçimi geçersiz.');
  }

  const rawPhotoIds = Array.isArray(input.photoFileIds) ? input.photoFileIds : [];
  if (rawPhotoIds.length > SOCIAL_FILE_LIMITS.maxPhotosPerPost) {
    throw new AppError('VALIDATION_ERROR', `Bir paylaşımda en fazla ${SOCIAL_FILE_LIMITS.maxPhotosPerPost} fotoğraf olabilir.`);
  }
  const photoFileIds = [...new Set(rawPhotoIds.map((id) => requireUuid(id, 'Fotoğraf')))];

  if (!caption && !videoUrl && photoFileIds.length === 0) {
    throw new AppError('VALIDATION_ERROR', 'Açıklama, fotoğraf veya video bağlantısından en az biri gereklidir.');
  }

  const rawMemberRefs = Array.isArray(input.taggedMemberRefs) ? input.taggedMemberRefs : [];
  const memberRefs = [...new Set(rawMemberRefs.filter((r): r is string => typeof r === 'string' && /^[a-f0-9]{16}$/.test(r)))];
  if (memberRefs.length > 30) throw new AppError('VALIDATION_ERROR', 'En fazla 30 kişi etiketlenebilir.');

  const rawTeamIds = Array.isArray(input.taggedTeamIds) ? input.taggedTeamIds : [];
  const teamIds = [...new Set(rawTeamIds.map((id) => requireId(id, 'Takım')))];
  if (teamIds.length > 20) throw new AppError('VALIDATION_ERROR', 'En fazla 20 takım etiketlenebilir.');

  return withEventTx(
    access.id,
    async (client) => {
      // Re-verify active membership inside lock.
      const stillMember = await client.query(
        `SELECT 1 FROM event_memberships WHERE event_id = $1::bigint AND user_id = $2 AND status = 'active' LIMIT 1`,
        [access.id, principal.userId],
      );
      if (!stillMember.rowCount) {
        throw new AppError('FORBIDDEN', 'Etkinlik üyeliğiniz etkin değil.');
      }

      await consumeEventRateLimit(client, access.id, principal.userId, 'social_post');

      const postRes = await client.query<{ id: string }>(
        `INSERT INTO social_posts (event_id, author_user_id, caption, album, video_url, visibility)
         VALUES ($1::bigint, $2, $3, $4, $5, $6)
         RETURNING id::text AS id`,
        [access.id, principal.userId, caption, album, videoUrl, visibility],
      );
      const postId = postRes.rows[0].id;

      if (photoFileIds.length > 0) {
        const filesRes = await client.query<{ id: string }>(
          `SELECT id::text AS id
           FROM social_media_files
           WHERE event_id = $1::bigint
             AND id = ANY($2::uuid[])
             AND uploaded_by = $3
             AND purpose = 'post_photo'
             AND post_id IS NULL
             AND scan_status = 'clean'
           FOR UPDATE`,
          [access.id, photoFileIds, principal.userId],
        );
        if (filesRes.rows.length !== photoFileIds.length) {
          throw new AppError('VALIDATION_ERROR', 'Seçilen fotoğraflardan biri geçersiz, taranmamış veya başka bir paylaşıma ait.');
        }
        for (let i = 0; i < photoFileIds.length; i += 1) {
          await client.query(
            `UPDATE social_media_files
             SET post_id = $2::bigint, sort_order = $3
             WHERE event_id = $1::bigint AND id = $4::uuid`,
            [access.id, postId, i, photoFileIds[i]],
          );
        }
      }

      if (memberRefs.length > 0) {
        const activeMembers = await client.query<{ userId: string }>(
          `SELECT DISTINCT user_id AS "userId"
           FROM event_memberships
           WHERE event_id = $1::bigint AND status = 'active'`,
          [access.id],
        );
        const refMap = new Map(activeMembers.rows.map((m) => [makeSocialMemberRef(access.id, m.userId), m.userId]));
        for (const ref of memberRefs) {
          const targetUserId = refMap.get(ref);
          if (targetUserId) {
            await client.query(
              `INSERT INTO social_post_user_tags (event_id, post_id, user_id)
               VALUES ($1::bigint, $2::bigint, $3)
               ON CONFLICT DO NOTHING`,
              [access.id, postId, targetUserId],
            );
          }
        }
      }

      if (teamIds.length > 0) {
        const validTeams = await client.query<{ id: string }>(
          `SELECT id::text AS id FROM event_teams
           WHERE event_id = $1::bigint AND id = ANY($2::bigint[])`,
          [access.id, teamIds],
        );
        for (const team of validTeams.rows) {
          await client.query(
            `INSERT INTO social_post_team_tags (event_id, post_id, team_id)
             VALUES ($1::bigint, $2::bigint, $3::bigint)
             ON CONFLICT DO NOTHING`,
            [access.id, postId, team.id],
          );
        }
      }

      return { id: postId };
    },
    'Paylaşım oluşturulamadı.',
  );
}

/**
 * Deletes an unattached draft photo owned by the user (e.g. cancelled upload).
 */
export async function deleteDraftSocialMedia(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  fileId: string,
): Promise<void> {
  const access = await resolveEventAccess(principal, eventSlug);
  const validFileId = requireUuid(fileId, 'Fotoğraf');

  const storagePath = await withEventTx(
    access.id,
    async (client) => {
      const res = await client.query<{ storagePath: string }>(
        `DELETE FROM social_media_files
         WHERE event_id = $1::bigint
           AND id = $2::uuid
           AND uploaded_by = $3
           AND post_id IS NULL
           AND NOT EXISTS (SELECT 1 FROM event_sponsors s WHERE s.event_id = $1::bigint AND s.logo_file_id = $2::uuid)
         RETURNING storage_relative_path AS "storagePath"`,
        [access.id, validFileId, principal.userId],
      );
      if (!res.rows[0]) throw new AppError('NOT_FOUND', 'Taslak görsel bulunamadı.');
      return res.rows[0].storagePath;
    },
    'Görsel silinemedi.',
  );

  await removeStoredSocialFile(storagePath);
}

/**
 * Deletes a post owned by the caller and physically removes its image files from disk.
 */
export async function deleteOwnSocialPost(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  postId: string,
): Promise<{ deleted: true }> {
  const access = await resolveEventAccess(principal, eventSlug);
  const validPostId = requireId(postId, 'Paylaşım');

  const filesToDelete = await withEventTx(
    access.id,
    async (client) => {
      const postRes = await client.query<{ authorUserId: string; deletedAt: string | null }>(
        `SELECT author_user_id AS "authorUserId", deleted_at::text AS "deletedAt"
         FROM social_posts
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [access.id, validPostId],
      );
      const post = postRes.rows[0];
      if (!post || post.deletedAt) throw new AppError('NOT_FOUND', 'Paylaşım bulunamadı.');
      if (post.authorUserId !== principal.userId) {
        throw new AppError('FORBIDDEN', 'Yalnız kendi paylaşımınızı silebilirsiniz.');
      }

      const mediaRes = await client.query<{ storagePath: string }>(
        `DELETE FROM social_media_files
         WHERE event_id = $1::bigint AND post_id = $2::bigint
         RETURNING storage_relative_path AS "storagePath"`,
        [access.id, validPostId],
      );

      await client.query(
        `UPDATE social_posts
         SET deleted_at = clock_timestamp(), deleted_by = $3, updated_at = clock_timestamp()
         WHERE event_id = $1::bigint AND id = $2::bigint`,
        [access.id, validPostId, principal.userId],
      );

      await client.query(
        `INSERT INTO social_moderation_history (event_id, target_type, target_id, action, actor_user_id, reason)
         VALUES ($1::bigint, 'post', $2::bigint, 'post_deleted', $3, 'Paylaşım sahibi tarafından silindi.')`,
        [access.id, validPostId, principal.userId],
      );

      return mediaRes.rows.map((r) => r.storagePath);
    },
    'Paylaşım silinemedi.',
  );

  for (const path of filesToDelete) {
    await removeStoredSocialFile(path);
  }
  return { deleted: true };
}

export async function removeOwnTagFromPost(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  postId: string,
): Promise<{ removed: boolean }> {
  const access = await resolveEventAccess(principal, eventSlug);
  const validPostId = requireId(postId, 'Paylaşım');

  return withEventTx(
    access.id,
    async (client) => {
      const res = await client.query(
        `DELETE FROM social_post_user_tags
         WHERE event_id = $1::bigint AND post_id = $2::bigint AND user_id = $3`,
        [access.id, validPostId, principal.userId],
      );
      return { removed: (res.rowCount ?? 0) > 0 };
    },
    'Etiket kaldırılamadı.',
  );
}

/**
 * Atomic single-like-per-person-per-post (concurrency-safe via PK).
 */
export async function setPostLike(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  postId: string,
  liked: boolean,
): Promise<{ liked: boolean; likeCount: number }> {
  const access = await resolveEventAccess(principal, eventSlug);
  if (!access.isActiveMember) {
    throw new AppError('FORBIDDEN', 'Beğenmek için etkin etkinlik üyeliği gerekir.');
  }
  const validPostId = requireId(postId, 'Paylaşım');

  return withEventTx(
    access.id,
    async (client) => {
      const post = await client.query(
        `SELECT 1 FROM social_posts
         WHERE event_id = $1::bigint AND id = $2::bigint
           AND deleted_at IS NULL AND moderation_status = 'visible'`,
        [access.id, validPostId],
      );
      if (!post.rowCount) throw new AppError('NOT_FOUND', 'Paylaşım bulunamadı.');

      if (liked) {
        await client.query(
          `INSERT INTO social_post_likes (event_id, post_id, user_id)
           VALUES ($1::bigint, $2::bigint, $3)
           ON CONFLICT (post_id, user_id) DO NOTHING`,
          [access.id, validPostId, principal.userId],
        );
      } else {
        await client.query(
          `DELETE FROM social_post_likes
           WHERE event_id = $1::bigint AND post_id = $2::bigint AND user_id = $3`,
          [access.id, validPostId, principal.userId],
        );
      }

      const countRes = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM social_post_likes WHERE event_id = $1::bigint AND post_id = $2::bigint`,
        [access.id, validPostId],
      );
      return { liked, likeCount: countRes.rows[0]?.n ?? 0 };
    },
    'Beğeni güncellenemedi.',
  );
}

export async function addSocialComment(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  postId: string,
  input: Record<string, unknown>,
) {
  const access = await resolveEventAccess(principal, eventSlug);
  if (!access.isActiveMember) {
    throw new AppError('FORBIDDEN', 'Yorum yapmak için etkin etkinlik üyeliği gerekir.');
  }
  const validPostId = requireId(postId, 'Paylaşım');
  const body = assertText(input.body, 2000, 'Yorum', true);

  return withEventTx(
    access.id,
    async (client) => {
      const post = await client.query(
        `SELECT 1 FROM social_posts
         WHERE event_id = $1::bigint AND id = $2::bigint
           AND deleted_at IS NULL AND moderation_status = 'visible'`,
        [access.id, validPostId],
      );
      if (!post.rowCount) throw new AppError('NOT_FOUND', 'Paylaşım bulunamadı.');

      await consumeEventRateLimit(client, access.id, principal.userId, 'social_comment');

      const res = await client.query<{ id: string; createdAt: string }>(
        `INSERT INTO social_post_comments (event_id, post_id, author_user_id, body)
         VALUES ($1::bigint, $2::bigint, $3, $4)
         RETURNING id::text AS id, created_at::text AS "createdAt"`,
        [access.id, validPostId, principal.userId, body],
      );
      return {
        id: res.rows[0].id,
        authorName: principal.displayName || principal.name,
        body,
        isOwn: true,
        createdAt: res.rows[0].createdAt,
      };
    },
    'Yorum eklenemedi.',
  );
}

export async function deleteOwnSocialComment(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  commentId: string,
): Promise<{ deleted: true }> {
  const access = await resolveEventAccess(principal, eventSlug);
  const validCommentId = requireId(commentId, 'Yorum');

  return withEventTx(
    access.id,
    async (client) => {
      const res = await client.query<{ authorUserId: string; deletedAt: string | null }>(
        `SELECT author_user_id AS "authorUserId", deleted_at::text AS "deletedAt"
         FROM social_post_comments
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [access.id, validCommentId],
      );
      const comment = res.rows[0];
      if (!comment || comment.deletedAt) throw new AppError('NOT_FOUND', 'Yorum bulunamadı.');
      if (comment.authorUserId !== principal.userId) {
        throw new AppError('FORBIDDEN', 'Yalnız kendi yorumunuzu silebilirsiniz.');
      }

      await client.query(
        `UPDATE social_post_comments
         SET deleted_at = clock_timestamp(), deleted_by = $3
         WHERE event_id = $1::bigint AND id = $2::bigint`,
        [access.id, validCommentId, principal.userId],
      );
      await client.query(
        `INSERT INTO social_moderation_history (event_id, target_type, target_id, action, actor_user_id, reason)
         VALUES ($1::bigint, 'comment', $2::bigint, 'comment_deleted', $3, 'Yorum sahibi tarafından silindi.')`,
        [access.id, validCommentId, principal.userId],
      );
      return { deleted: true };
    },
    'Yorum silinemedi.',
  );
}

export async function reportSocialContent(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  input: Record<string, unknown>,
) {
  const access = await resolveEventAccess(principal, eventSlug);
  if (!access.isActiveMember) {
    throw new AppError('FORBIDDEN', 'İçerik bildirmek için etkin etkinlik üyeliği gerekir.');
  }
  const targetType = input.targetType;
  if (targetType !== 'post' && targetType !== 'comment') {
    throw new AppError('VALIDATION_ERROR', 'Bildirim türü geçersiz.');
  }
  const targetId = requireId(input.targetId, 'İçerik');
  const reason = assertText(input.reason, 1000, 'Bildirim gerekçesi', true);

  return withEventTx(
    access.id,
    async (client) => {
      await consumeEventRateLimit(client, access.id, principal.userId, 'social_report');

      if (targetType === 'post') {
        const exists = await client.query(
          `SELECT 1 FROM social_posts WHERE event_id = $1::bigint AND id = $2::bigint AND deleted_at IS NULL`,
          [access.id, targetId],
        );
        if (!exists.rowCount) throw new AppError('NOT_FOUND', 'Paylaşım bulunamadı.');
      } else {
        const exists = await client.query(
          `SELECT 1 FROM social_post_comments WHERE event_id = $1::bigint AND id = $2::bigint AND deleted_at IS NULL`,
          [access.id, targetId],
        );
        if (!exists.rowCount) throw new AppError('NOT_FOUND', 'Yorum bulunamadı.');
      }

      const res = await client.query<{ id: string }>(
        `INSERT INTO social_content_reports (event_id, target_type, post_id, comment_id, reporter_user_id, reason)
         VALUES (
           $1::bigint,
           $2,
           CASE WHEN $2 = 'post' THEN $3::bigint ELSE NULL END,
           CASE WHEN $2 = 'comment' THEN $3::bigint ELSE NULL END,
           $4,
           $5
         )
         RETURNING id::text AS id`,
        [access.id, targetType, targetId, principal.userId, reason],
      );
      return { id: res.rows[0].id };
    },
    'Bildirim kaydedilemedi.',
  );
}

export async function getOrganizerSocialDashboard(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
) {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  const pool = getDatabasePool();

  const [feed, reportsRes, historyRes] = await Promise.all([
    listSocialFeed(pool, {
      eventId: event.id,
      eventSlug: event.slug,
      viewerUserId: principal.userId,
      isActiveMember: true,
      isOrganizer: true,
      page: 1,
      pageSize: 50,
      includeHidden: true,
    }),
    pool.query<{
      id: string;
      targetType: 'post' | 'comment';
      targetId: string;
      reporterName: string;
      reason: string;
      status: 'open' | 'reviewed' | 'dismissed';
      resolutionNote: string;
      resolvedByName: string | null;
      resolvedAt: string | null;
      createdAt: string;
    }>(
      `SELECT
         r.id::text AS id,
         r.target_type AS "targetType",
         COALESCE(r.post_id, r.comment_id)::text AS "targetId",
         u.name AS "reporterName",
         r.reason,
         r.status,
         r.resolution_note AS "resolutionNote",
         ru.name AS "resolvedByName",
         r.resolved_at::text AS "resolvedAt",
         r.created_at::text AS "createdAt"
       FROM social_content_reports r
       JOIN "user" u ON u.id = r.reporter_user_id
       LEFT JOIN "user" ru ON ru.id = r.resolved_by
       WHERE r.event_id = $1::bigint
       ORDER BY (r.status = 'open') DESC, r.created_at DESC, r.id DESC
       LIMIT 101`,
      [event.id],
    ),
    pool.query<{
      id: string;
      targetType: string;
      targetId: string;
      action: string;
      actorName: string;
      reason: string;
      createdAt: string;
    }>(
      `SELECT
         h.id::text AS id,
         h.target_type AS "targetType",
         h.target_id::text AS "targetId",
         h.action,
         u.name AS "actorName",
         h.reason,
         h.created_at::text AS "createdAt"
       FROM social_moderation_history h
       JOIN "user" u ON u.id = h.actor_user_id
       WHERE h.event_id = $1::bigint
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT 101`,
      [event.id],
    ),
  ]);

  return {
    event: { id: event.id, slug: event.slug, name: event.name },
    posts: feed.posts,
    reports: reportsRes.rows.slice(0, 100),
    reportsTruncated: reportsRes.rows.length > 100,
    history: historyRes.rows.slice(0, 100),
    historyTruncated: historyRes.rows.length > 100,
  };
}

export async function moderateSocialTarget(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  targetType: 'post' | 'comment',
  targetId: string,
  action: 'hide' | 'restore',
  reasonInput: unknown,
) {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  const validId = requireId(targetId, targetType === 'post' ? 'Paylaşım' : 'Yorum');
  const reason = assertText(reasonInput, 1000, 'Moderasyon gerekçesi', true);
  const table = targetType === 'post' ? 'social_posts' : 'social_post_comments';

  return withEventTx(
    event.id,
    async (client) => {
      const exists = await client.query<{ deletedAt: string | null; status: string }>(
        `SELECT deleted_at::text AS "deletedAt", moderation_status AS status
         FROM ${table}
         WHERE event_id = $1::bigint AND id = $2::bigint
         FOR UPDATE`,
        [event.id, validId],
      );
      const row = exists.rows[0];
      if (!row || row.deletedAt) throw new AppError('NOT_FOUND', 'İçerik bulunamadı.');

      if (action === 'hide') {
        await client.query(
          `UPDATE ${table}
           SET moderation_status = 'hidden',
               hidden_at = clock_timestamp(),
               hidden_by = $3,
               hidden_reason = $4
           WHERE event_id = $1::bigint AND id = $2::bigint`,
          [event.id, validId, principal.userId, reason],
        );
      } else {
        await client.query(
          `UPDATE ${table}
           SET moderation_status = 'visible',
               hidden_at = NULL,
               hidden_by = NULL,
               hidden_reason = ''
           WHERE event_id = $1::bigint AND id = $2::bigint`,
          [event.id, validId],
        );
      }

      await client.query(
        `INSERT INTO social_moderation_history (event_id, target_type, target_id, action, actor_user_id, reason)
         VALUES ($1::bigint, $2, $3::bigint, $4, $5, $6)`,
        [event.id, targetType, validId, action === 'hide' ? 'hidden' : 'restored', principal.userId, reason],
      );

      await insertAuditLog(
        {
          actorUserId: principal.userId,
          action: `social:${targetType}_${action}`,
          resourceType: table,
          resourceId: validId,
          eventId: event.id,
          outcome: 'succeeded',
          metadata: { reason },
        },
        client,
      );

      return { id: validId, moderationStatus: action === 'hide' ? 'hidden' : 'visible' };
    },
    'Moderasyon işlemi tamamlanamadı.',
  );
}

export async function resolveSocialReport(
  principal: AuthenticatedPrincipal,
  eventSlug: string,
  reportId: string,
  input: Record<string, unknown>,
) {
  const { event } = await authorizeEventAction(principal, eventSlug, 'event:manage_settings');
  const validId = requireId(reportId, 'Bildirim');
  const decision = input.decision;
  if (decision !== 'reviewed' && decision !== 'dismissed') {
    throw new AppError('VALIDATION_ERROR', 'Bildirim kararı geçersiz.');
  }
  const note = assertText(input.note, 1000, 'İnceleme notu', true);

  return withEventTx(
    event.id,
    async (client) => {
      const updated = await client.query<{ id: string }>(
        `UPDATE social_content_reports
         SET status = $3,
             resolved_by = $4,
             resolved_at = clock_timestamp(),
             resolution_note = $5
         WHERE event_id = $1::bigint AND id = $2::bigint AND status = 'open'
         RETURNING id::text AS id`,
        [event.id, validId, decision, principal.userId, note],
      );
      if (!updated.rowCount) throw new AppError('NOT_FOUND', 'Açık bildirim bulunamadı.');

      await client.query(
        `INSERT INTO social_moderation_history (event_id, target_type, target_id, action, actor_user_id, reason)
         VALUES ($1::bigint, 'report', $2::bigint, $3, $4, $5)`,
        [
          event.id,
          validId,
          decision === 'reviewed' ? 'report_reviewed' : 'report_dismissed',
          principal.userId,
          note,
        ],
      );

      return { id: validId, status: decision };
    },
    'Bildirim güncellenemedi.',
  );
}

/**
 * Per-request access check for social photos.
 * Enforces event scoping, scan_status = 'clean', post moderation status, and visibility!
 */
export async function getAuthorizedSocialMediaFile(
  principal: AuthenticatedPrincipal | null,
  eventSlug: string,
  fileId: string,
): Promise<{ diskPath: string; mime: string; originalName: string; size: number }> {
  const access = await resolveEventAccess(principal, eventSlug);
  const validFileId = requireUuid(fileId, 'Fotoğraf');
  const pool = getDatabasePool();

  const res = await pool.query<{
    storagePath: string;
    mime: string;
    originalName: string;
    size: string;
    scanStatus: string;
    purpose: string;
    uploadedBy: string;
    postId: string | null;
    visibility: string | null;
    moderationStatus: string | null;
    deletedAt: string | null;
  }>(
    `SELECT
       f.storage_relative_path AS "storagePath",
       f.detected_mime_type AS mime,
       f.original_name AS "originalName",
       f.byte_size::text AS size,
       f.scan_status AS "scanStatus",
       f.purpose,
       f.uploaded_by AS "uploadedBy",
       f.post_id::text AS "postId",
       p.visibility,
       p.moderation_status AS "moderationStatus",
       p.deleted_at::text AS "deletedAt"
     FROM social_media_files f
     LEFT JOIN social_posts p ON p.event_id = f.event_id AND p.id = f.post_id
     WHERE f.event_id = $1::bigint AND f.id = $2::uuid
     LIMIT 1`,
    [access.id, validFileId],
  );
  const file = res.rows[0];
  if (!file || file.purpose !== 'post_photo' || file.scanStatus !== 'clean') {
    throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
  }

  if (!file.postId) {
    // Unattached draft upload: visible only to its uploader (while still active member).
    if (!principal || file.uploadedBy !== principal.userId || !access.isActiveMember) {
      throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
    }
  } else {
    if (file.deletedAt) throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
    if (file.moderationStatus !== 'visible' && !access.isOrganizer) {
      throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
    }
    if (file.visibility === 'event_members' && !access.isActiveMember && !access.isOrganizer) {
      throw new AppError('NOT_FOUND', 'Görsel bulunamadı.');
    }
  }

  const diskPath = await resolveStoredSocialFile(file.storagePath);
  return {
    diskPath,
    mime: file.mime,
    originalName: file.originalName,
    size: Number(file.size),
  };
}

/**
 * Per-request access check for sponsor logos.
 * Publicly visible ONLY when sponsor has show_on_public_page = true and event is public.
 */
export async function getAuthorizedSponsorLogoFile(
  principal: AuthenticatedPrincipal | null,
  eventSlug: string,
  fileId: string,
): Promise<{ diskPath: string; mime: string; originalName: string; size: number }> {
  const access = await resolveEventAccess(principal, eventSlug);
  const validFileId = requireUuid(fileId, 'Sponsor logosu');
  const pool = getDatabasePool();

  const res = await pool.query<{
    storagePath: string;
    mime: string;
    originalName: string;
    size: string;
    scanStatus: string;
    uploadedBy: string;
    sponsorPublic: boolean | null;
  }>(
    `SELECT
       f.storage_relative_path AS "storagePath",
       f.detected_mime_type AS mime,
       f.original_name AS "originalName",
       f.byte_size::text AS size,
       f.scan_status AS "scanStatus",
       f.uploaded_by AS "uploadedBy",
       (SELECT bool_or(s.show_on_public_page) FROM event_sponsors s WHERE s.event_id = f.event_id AND s.logo_file_id = f.id) AS "sponsorPublic"
     FROM social_media_files f
     WHERE f.event_id = $1::bigint AND f.id = $2::uuid AND f.purpose = 'sponsor_logo'
     LIMIT 1`,
    [access.id, validFileId],
  );
  const file = res.rows[0];
  if (!file || file.scanStatus !== 'clean') {
    throw new AppError('NOT_FOUND', 'Sponsor logosu bulunamadı.');
  }
  if (!access.isOrganizer && !file.sponsorPublic) {
    throw new AppError('NOT_FOUND', 'Sponsor logosu bulunamadı.');
  }

  const diskPath = await resolveStoredSocialFile(file.storagePath);
  return {
    diskPath,
    mime: file.mime,
    originalName: file.originalName,
    size: Number(file.size),
  };
}
