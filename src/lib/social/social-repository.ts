import { createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

function refSecret(): string {
  return process.env.BETTER_AUTH_SECRET || 'local-social-ref-fallback';
}

/**
 * Generates an event-scoped opaque member reference so member/public responses
 * never expose raw internal user IDs or email addresses.
 */
export function makeSocialMemberRef(eventId: string, userId: string): string {
  return createHmac('sha256', refSecret())
    .update(`social-member:${eventId}:${userId}`)
    .digest('hex')
    .slice(0, 16);
}

export type SocialMediaDto = {
  id: string;
  url: string;
  originalName: string;
  mime: string;
  width: number | null;
  height: number | null;
};

export type SocialCommentDto = {
  id: string;
  authorName: string;
  body: string;
  isOwn: boolean;
  moderationStatus?: 'visible' | 'hidden';
  hiddenReason?: string;
  createdAt: string;
};

export type SocialPostDto = {
  id: string;
  authorName: string;
  caption: string;
  album: string;
  videoUrl: string | null;
  visibility: 'public' | 'event_members';
  isOwn: boolean;
  likeCount: number;
  isLikedByMe: boolean;
  isTaggedMe: boolean;
  taggedUsers: { ref: string; name: string; isMe: boolean }[];
  taggedTeams: { id: string; name: string }[];
  photos: SocialMediaDto[];
  comments: SocialCommentDto[];
  moderationStatus?: 'visible' | 'hidden';
  hiddenReason?: string;
  createdAt: string;
};

/**
 * Deletes media rows that no post and no sponsor uses and returns their disk paths.
 * The caller holds the events row lock, so a file cannot become used in between, and
 * removes the paths from disk only after commit.
 */
export async function deleteUnusedMedia(
  client: PoolClient,
  eventId: string,
  filter: { fileId: string } | { olderThanHours: number },
): Promise<string[]> {
  const byId = 'fileId' in filter;
  const result = await client.query<{ storagePath: string }>(
    `DELETE FROM social_media_files f
     WHERE f.event_id = $1::bigint
       AND f.post_id IS NULL
       AND ${byId ? 'f.id = $2::uuid' : 'f.created_at < clock_timestamp() - make_interval(hours => $2::int)'}
       AND NOT EXISTS (
         SELECT 1 FROM event_sponsors s WHERE s.event_id = f.event_id AND s.logo_file_id = f.id
       )
     RETURNING f.storage_relative_path AS "storagePath"`,
    [eventId, byId ? filter.fileId : filter.olderThanHours],
  );
  return result.rows.map((row) => row.storagePath);
}

export async function countUnusedMedia(
  client: Db,
  eventId: string,
  userId: string,
  purpose: 'post_photo' | 'sponsor_logo',
): Promise<number> {
  const result = await client.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM social_media_files f
     WHERE f.event_id = $1::bigint AND f.uploaded_by = $2 AND f.purpose = $3 AND f.post_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM event_sponsors s WHERE s.event_id = f.event_id AND s.logo_file_id = f.id
       )`,
    [eventId, userId, purpose],
  );
  return result.rows[0]?.n ?? 0;
}

export async function listSocialFeed(
  db: Db,
  params: {
    eventId: string;
    eventSlug: string;
    viewerUserId: string | null;
    isActiveMember: boolean;
    isOrganizer: boolean;
    album?: string;
    dateFrom?: string;
    dateTo?: string;
    page: number;
    pageSize: number;
    includeHidden?: boolean;
  },
): Promise<{ posts: SocialPostDto[]; total: number; albums: string[]; albumsTruncated: boolean }> {
  const conditions: string[] = ['p.event_id = $1::bigint', 'p.deleted_at IS NULL'];
  const args: unknown[] = [params.eventId];
  let idx = 2;

  if (!params.isOrganizer || !params.includeHidden) {
    conditions.push(`p.moderation_status = 'visible'`);
  }
  if (!params.isActiveMember && !params.isOrganizer) {
    conditions.push(`p.visibility = 'public'`);
  }
  if (params.album) {
    conditions.push(`p.album = $${idx}`);
    args.push(params.album);
    idx += 1;
  }
  if (params.dateFrom) {
    conditions.push(`p.created_at >= ($${idx}::date::timestamp AT TIME ZONE 'Europe/Istanbul')`);
    args.push(params.dateFrom);
    idx += 1;
  }
  if (params.dateTo) {
    conditions.push(`p.created_at < (($${idx}::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul')`);
    args.push(params.dateTo);
    idx += 1;
  }

  const where = conditions.join(' AND ');
  const countRes = await db.query<{ total: number }>(
    `SELECT count(*)::int AS total FROM social_posts p WHERE ${where}`,
    args,
  );
  const total = countRes.rows[0]?.total ?? 0;

  const albumsConditions: string[] = [
    `p.event_id = $1::bigint`,
    `p.deleted_at IS NULL`,
    `btrim(p.album) <> ''`,
  ];
  if (!params.isOrganizer || !params.includeHidden) albumsConditions.push(`p.moderation_status = 'visible'`);
  if (!params.isActiveMember && !params.isOrganizer) albumsConditions.push(`p.visibility = 'public'`);
  const albumsRes = await db.query<{ album: string }>(
    `SELECT DISTINCT p.album
     FROM social_posts p
     WHERE ${albumsConditions.join(' AND ')}
     ORDER BY p.album ASC
     LIMIT 101`,
    [params.eventId],
  );

  const offset = (params.page - 1) * params.pageSize;
  const viewerIdx = idx;
  args.push(params.viewerUserId ?? '');
  const limitIdx = idx + 1;
  args.push(params.pageSize);
  const offsetIdx = idx + 2;
  args.push(offset);

  const postsRes = await db.query<{
    id: string;
    authorUserId: string;
    authorName: string;
    caption: string;
    album: string;
    videoUrl: string | null;
    visibility: 'public' | 'event_members';
    moderationStatus: 'visible' | 'hidden';
    hiddenReason: string;
    likeCount: number;
    isLikedByMe: boolean;
    createdAt: string;
  }>(
    `SELECT
       p.id::text AS id,
       p.author_user_id AS "authorUserId",
       u.name AS "authorName",
       p.caption,
       p.album,
       p.video_url AS "videoUrl",
       p.visibility,
       p.moderation_status AS "moderationStatus",
       p.hidden_reason AS "hiddenReason",
       (SELECT count(*)::int FROM social_post_likes l WHERE l.event_id = p.event_id AND l.post_id = p.id) AS "likeCount",
       EXISTS (
         SELECT 1 FROM social_post_likes l
         WHERE l.event_id = p.event_id AND l.post_id = p.id AND l.user_id = $${viewerIdx}
       ) AS "isLikedByMe",
       p.created_at::text AS "createdAt"
     FROM social_posts p
     JOIN "user" u ON u.id = p.author_user_id
     WHERE ${where}
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    args,
  );

  const postIds = postsRes.rows.map((r) => r.id);
  if (postIds.length === 0) {
    return {
      posts: [], total,
      albums: albumsRes.rows.slice(0, 100).map((r) => r.album),
      albumsTruncated: albumsRes.rows.length > 100,
    };
  }

  const [photosRes, userTagsRes, teamTagsRes, commentsRes] = await Promise.all([
    db.query<{
      postId: string;
      id: string;
      originalName: string;
      mime: string;
      width: number | null;
      height: number | null;
    }>(
      `SELECT
         post_id::text AS "postId",
         id::text AS id,
         original_name AS "originalName",
         detected_mime_type AS mime,
         width,
         height
       FROM social_media_files
       WHERE event_id = $1::bigint
         AND purpose = 'post_photo'
         AND scan_status = 'clean'
         AND post_id = ANY($2::bigint[])
       ORDER BY sort_order ASC, created_at ASC`,
      [params.eventId, postIds],
    ),
    db.query<{ postId: string; userId: string; name: string }>(
      `SELECT t.post_id::text AS "postId", t.user_id AS "userId", u.name
       FROM social_post_user_tags t
       JOIN "user" u ON u.id = t.user_id
       WHERE t.event_id = $1::bigint AND t.post_id = ANY($2::bigint[])
       ORDER BY u.name ASC`,
      [params.eventId, postIds],
    ),
    db.query<{ postId: string; teamId: string; name: string }>(
      `SELECT tt.post_id::text AS "postId", tt.team_id::text AS "teamId",
              CASE WHEN btrim(tm.name) <> '' THEN tm.name ELSE 'Takım #' || tm.id::text END AS name
       FROM social_post_team_tags tt
       JOIN event_teams tm ON tm.event_id = tt.event_id AND tm.id = tt.team_id
       WHERE tt.event_id = $1::bigint AND tt.post_id = ANY($2::bigint[])
       ORDER BY name ASC`,
      [params.eventId, postIds],
    ),
    db.query<{
      postId: string;
      id: string;
      authorUserId: string;
      authorName: string;
      body: string;
      moderationStatus: 'visible' | 'hidden';
      hiddenReason: string;
      createdAt: string;
    }>(
      `SELECT
         c.post_id::text AS "postId",
         c.id::text AS id,
         c.author_user_id AS "authorUserId",
         u.name AS "authorName",
         c.body,
         c.moderation_status AS "moderationStatus",
         c.hidden_reason AS "hiddenReason",
         c.created_at::text AS "createdAt"
       FROM social_post_comments c
       JOIN "user" u ON u.id = c.author_user_id
       WHERE c.event_id = $1::bigint
         AND c.post_id = ANY($2::bigint[])
         AND c.deleted_at IS NULL
         AND ($3::boolean OR c.moderation_status = 'visible')
       ORDER BY c.created_at ASC, c.id ASC`,
      [params.eventId, postIds, params.isOrganizer && Boolean(params.includeHidden)],
    ),
  ]);

  const photosByPost = new Map<string, SocialMediaDto[]>();
  for (const row of photosRes.rows) {
    const list = photosByPost.get(row.postId) ?? [];
    list.push({
      id: row.id,
      url: `/api/events/${encodeURIComponent(params.eventSlug)}/social/media/${encodeURIComponent(row.id)}`,
      originalName: row.originalName,
      mime: row.mime,
      width: row.width,
      height: row.height,
    });
    photosByPost.set(row.postId, list);
  }

  const userTagsByPost = new Map<string, { ref: string; name: string; isMe: boolean }[]>();
  const taggedMeByPost = new Set<string>();
  for (const row of userTagsRes.rows) {
    const isMe = Boolean(params.viewerUserId && row.userId === params.viewerUserId);
    if (isMe) taggedMeByPost.add(row.postId);
    const list = userTagsByPost.get(row.postId) ?? [];
    list.push({ ref: makeSocialMemberRef(params.eventId, row.userId), name: row.name, isMe });
    userTagsByPost.set(row.postId, list);
  }

  const teamTagsByPost = new Map<string, { id: string; name: string }[]>();
  for (const row of teamTagsRes.rows) {
    const list = teamTagsByPost.get(row.postId) ?? [];
    list.push({ id: row.teamId, name: row.name });
    teamTagsByPost.set(row.postId, list);
  }

  const commentsByPost = new Map<string, SocialCommentDto[]>();
  for (const row of commentsRes.rows) {
    const list = commentsByPost.get(row.postId) ?? [];
    const dto: SocialCommentDto = {
      id: row.id,
      authorName: row.authorName,
      body: row.body,
      isOwn: Boolean(params.viewerUserId && row.authorUserId === params.viewerUserId),
      createdAt: row.createdAt,
    };
    if (params.isOrganizer && params.includeHidden) {
      dto.moderationStatus = row.moderationStatus;
      dto.hiddenReason = row.hiddenReason;
    }
    list.push(dto);
    commentsByPost.set(row.postId, list);
  }

  const posts: SocialPostDto[] = postsRes.rows.map((row) => {
    const dto: SocialPostDto = {
      id: row.id,
      authorName: row.authorName,
      caption: row.caption,
      album: row.album,
      videoUrl: row.videoUrl,
      visibility: row.visibility,
      isOwn: Boolean(params.viewerUserId && row.authorUserId === params.viewerUserId),
      likeCount: row.likeCount,
      isLikedByMe: row.isLikedByMe,
      isTaggedMe: taggedMeByPost.has(row.id),
      taggedUsers: userTagsByPost.get(row.id) ?? [],
      taggedTeams: teamTagsByPost.get(row.id) ?? [],
      photos: photosByPost.get(row.id) ?? [],
      comments: commentsByPost.get(row.id) ?? [],
      createdAt: row.createdAt,
    };
    if (params.isOrganizer && params.includeHidden) {
      dto.moderationStatus = row.moderationStatus;
      dto.hiddenReason = row.hiddenReason;
    }
    return dto;
  });

  return {
    posts, total,
    albums: albumsRes.rows.slice(0, 100).map((r) => r.album),
    albumsTruncated: albumsRes.rows.length > 100,
  };
}
