import { randomBytes, randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import type { PoolClient } from "pg";
import { getDatabasePool } from "@/lib/db/pool";
import { AppError, toAppError } from "@/lib/errors/app-error";
import type { AuthenticatedPrincipal } from "@/lib/auth/roles";
import { authorizeWorkspaceRequest } from "@/lib/teams/workspace-access";
import { findActiveTeamForUser, hasActiveRole, lockEvent } from "@/lib/teams/team-repository";
import { inspectHtml5Zip } from "./game-zip";
import {
  GAME_FILE_LIMITS,
  promoteUpload,
  removeStoredGameFile,
  resolveStoredGameFile,
  validateUploadedSignature,
  writeUploadStream,
  type GameFileKind,
} from "./game-files";
import { scanGameFile } from "./game-scanner";
import { createGamePreviewToken } from "./game-access";

const INVALID_UNICODE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const POSITIVE_BIGINT_RE = /^[1-9]\d{0,17}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type GameDraft = {
  title: string;
  shortDescription: string;
  description: string;
  genre: string;
  engine: string;
  technologies: string[];
  instructions: string;
  memberTasks: { userId: string; task: string }[];
  videoUrl: string;
  githubUrl: string;
  downloadUrl: string;
  coverFileId: string | null;
  screenshotFileIds: string[];
  html5FileId: string | null;
  downloadFileId: string | null;
};

const emptyDraft: GameDraft = {
  title: "",
  shortDescription: "",
  description: "",
  genre: "",
  engine: "",
  technologies: [],
  instructions: "",
  memberTasks: [],
  videoUrl: "",
  githubUrl: "",
  downloadUrl: "",
  coverFileId: null,
  screenshotFileIds: [],
  html5FileId: null,
  downloadFileId: null,
};

export function parseBigintId(value: unknown, label: string): string {
  if (typeof value !== "string" || !POSITIVE_BIGINT_RE.test(value)) {
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  }
  return value;
}

export function parseUuid(value: unknown, label: string): string {
  if (typeof value !== "string" || !UUID_RE.test(value)) {
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  }
  return value.toLowerCase();
}

function parseDraftRevision(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 2147483647
  ) {
    throw new AppError("VALIDATION_ERROR", "Taslak değişiklik numarası geçersiz.");
  }
  return value;
}

function slugifyGameTitle(value: string): string {
  const transliterated = value
    .replace(/[ıİ]/g, "i")
    .replace(/[ğĞ]/g, "g")
    .replace(/[üÜ]/g, "u")
    .replace(/[şŞ]/g, "s")
    .replace(/[öÖ]/g, "o")
    .replace(/[çÇ]/g, "c")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  const base = transliterated
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return base || "oyun";
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("VALIDATION_ERROR", "Oyun bilgileri geçersiz.");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, label: string, optional = false): string {
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || value.length > max || value.includes("\0") || INVALID_UNICODE.test(value)) {
    throw new AppError("VALIDATION_ERROR", `${label} geçersiz.`);
  }
  return value.trim();
}

function https(value: unknown, label: string, githubOnly = false): string {
  const raw = text(value, 2048, label, true);
  if (!raw) return "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("VALIDATION_ERROR", `${label} https bağlantısı olmalıdır.`);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (githubOnly &&
      (url.hostname.toLowerCase() !== "github.com" ||
        !/^\/[A-Za-z0-9_.-]{1,39}\/[A-Za-z0-9_.-]{1,100}\/?$/.test(url.pathname)))
  ) {
    throw new AppError("VALIDATION_ERROR", `${label} geçerli bir https bağlantısı olmalıdır.`);
  }
  return url.toString().replace(/\/$/, "");
}

function parseDraft(raw: unknown): GameDraft {
  const b = object(raw);
  const technologies = Array.isArray(b.technologies)
    ? b.technologies.map((item) => text(item, 80, "Teknoloji")).filter(Boolean)
    : [];
  const memberTasks = Array.isArray(b.memberTasks)
    ? b.memberTasks.map((item) => {
        const row = object(item);
        return { userId: text(row.userId, 128, "Üye"), task: text(row.task, 500, "Üye görevi") };
      })
    : [];
  const coverFileId = b.coverFileId === null || b.coverFileId === undefined || b.coverFileId === ""
    ? null
    : parseUuid(b.coverFileId, "Kapak görseli");
  const screenshotFileIds = Array.isArray(b.screenshotFileIds)
    ? b.screenshotFileIds.map((id) => parseUuid(id, "Ekran görüntüsü"))
    : [];
  const html5FileId = b.html5FileId === null || b.html5FileId === undefined || b.html5FileId === ""
    ? null
    : parseUuid(b.html5FileId, "HTML5 ZIP");
  const downloadFileId = b.downloadFileId === null || b.downloadFileId === undefined || b.downloadFileId === ""
    ? null
    : parseUuid(b.downloadFileId, "İndirme ZIP");

  if (technologies.length > 20 || memberTasks.length > 12 || screenshotFileIds.length > 6) {
    throw new AppError("VALIDATION_ERROR", "Oyun alanı sınırları aşıldı.");
  }
  if (new Set(screenshotFileIds).size !== screenshotFileIds.length) {
    throw new AppError("VALIDATION_ERROR", "Aynı ekran görüntüsü birden fazla kez seçilemez.");
  }

  return {
    title: text(b.title, 120, "Oyun adı"),
    shortDescription: text(b.shortDescription, 280, "Kısa açıklama", true),
    description: text(b.description, 10000, "Açıklama", true),
    genre: text(b.genre, 100, "Tür", true),
    engine: text(b.engine, 100, "Motor", true),
    technologies,
    instructions: text(b.instructions, 5000, "Oynanış talimatı", true),
    memberTasks,
    videoUrl: https(b.videoUrl, "Video bağlantısı"),
    githubUrl: https(b.githubUrl, "GitHub deposu", true),
    downloadUrl: https(b.downloadUrl, "Dış indirme bağlantısı"),
    coverFileId,
    screenshotFileIds,
    html5FileId,
    downloadFileId,
  };
}

async function requireTeam(client: PoolClient, eventId: string, userId: string) {
  if (!(await hasActiveRole(client, eventId, userId, ["participant"]))) {
    throw new AppError("FORBIDDEN", "Etkin katılımcı üyeliği gerekir.");
  }
  const team = await findActiveTeamForUser(client, eventId, userId);
  if (!team) throw new AppError("NOT_FOUND", "Etkin takım bulunamadı.");
  return team as { teamId: string; name?: string; description?: string; generation?: number; roleType?: string; membershipId?: string };
}

async function deadlineOpen(client: PoolClient, eventId: string, requireStarted: boolean) {
  const result = await client.query<{ allowed: boolean }>(
    `SELECT CASE
       WHEN $2::boolean THEN starts_at IS NOT NULL AND starts_at <= clock_timestamp() AND (ends_at IS NULL OR ends_at > clock_timestamp())
       ELSE ends_at IS NULL OR ends_at > clock_timestamp()
     END AS allowed
     FROM event_jam_settings
     WHERE event_id = $1::bigint`,
    [eventId, requireStarted],
  );
  return result.rows[0]?.allowed ?? !requireStarted;
}

async function tx<T>(eventId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getDatabasePool().connect();
  try {
    await client.query("BEGIN");
    await lockEvent(client, eventId);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      "constraint" in error &&
      error.code === "23505" &&
      error.constraint === "event_game_zip_entries_casefold_unique"
    ) {
      throw new AppError("VALIDATION_ERROR", "ZIP içinde büyük/küçük harf farkıyla yinelenen dosya yolu var.");
    }
    throw toAppError(error, "INTERNAL", "Oyun işlemi tamamlanamadı.");
  } finally {
    client.release();
  }
}

async function eventFor(principal: AuthenticatedPrincipal, slug: string) {
  return (await authorizeWorkspaceRequest(principal, slug)).event;
}

async function allocateUniqueSlug(client: PoolClient, title: string): Promise<string> {
  const base = slugifyGameTitle(title);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = `${base}-${randomBytes(4).toString("hex")}`;
    const exists = await client.query("SELECT 1 FROM event_games WHERE slug = $1", [candidate]);
    if (!exists.rowCount) return candidate;
  }
  return `${base}-${randomBytes(8).toString("hex")}`;
}

async function ensureGame(client: PoolClient, eventId: string, teamId: string, titleHint = "") {
  const existing = await client.query<{ id: string; slug: string; draft: GameDraft; draftRevision: number }>(
    'SELECT id::text, slug, draft, draft_revision AS "draftRevision" FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint AND NOT is_demo FOR UPDATE',
    [eventId, teamId],
  );
  if (existing.rows[0]) return existing.rows[0];
  const initialSlug = await allocateUniqueSlug(client, titleHint);
  const result = await client.query<{ id: string; slug: string; draft: GameDraft; draftRevision: number }>(
    `INSERT INTO event_games(event_id, team_id, slug)
     VALUES($1::bigint, $2::bigint, $3)
     ON CONFLICT(event_id, team_id) DO UPDATE SET updated_at = event_games.updated_at
     RETURNING id::text, slug, draft, draft_revision AS "draftRevision"`,
    [eventId, teamId, initialSlug],
  );
  return result.rows[0];
}

async function gameForTeam(client: PoolClient, eventId: string, teamId: string) {
  const result = await client.query<{ id: string; slug: string; draft: GameDraft; draftRevision: number }>(
    'SELECT id::text, slug, draft, draft_revision AS "draftRevision" FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint AND NOT is_demo FOR UPDATE',
    [eventId, teamId],
  );
  return result.rows[0] ?? null;
}

function cleanDraft(value: unknown): GameDraft {
  const row = (value && typeof value === "object" ? value : {}) as Partial<GameDraft>;
  return {
    ...emptyDraft,
    ...row,
    technologies: Array.isArray(row.technologies) ? row.technologies : [],
    memberTasks: Array.isArray(row.memberTasks) ? row.memberTasks : [],
    screenshotFileIds: Array.isArray(row.screenshotFileIds) ? row.screenshotFileIds : [],
  };
}

function sanitizeVersionSnapshot(snapshot: Record<string, unknown>) {
  const members = Array.isArray(snapshot.members) ? (snapshot.members as Record<string, unknown>[]) : [];
  const names = new Map(members.map((member) => [String(member.userId ?? ""), String(member.name ?? "Takım üyesi")]));
  const rawTasks = Array.isArray(snapshot.memberTasks) ? (snapshot.memberTasks as Record<string, unknown>[]) : [];
  return {
    title: String(snapshot.title ?? "İsimsiz oyun"),
    shortDescription: String(snapshot.shortDescription ?? ""),
    description: String(snapshot.description ?? ""),
    genre: String(snapshot.genre ?? ""),
    engine: String(snapshot.engine ?? ""),
    technologies: Array.isArray(snapshot.technologies) ? snapshot.technologies.map(String) : [],
    instructions: String(snapshot.instructions ?? ""),
    videoUrl: String(snapshot.videoUrl ?? ""),
    githubUrl: String(snapshot.githubUrl ?? ""),
    downloadUrl: String(snapshot.downloadUrl ?? ""),
    coverFileId: typeof snapshot.coverFileId === "string" ? snapshot.coverFileId : null,
    screenshotFileIds: Array.isArray(snapshot.screenshotFileIds) ? snapshot.screenshotFileIds.map(String) : [],
    members: members.map(({ name, roleType }) => ({ name: String(name ?? "Takım üyesi"), roleType: String(roleType ?? "other") })),
    memberTasks: rawTasks.map((task) => ({
      name: names.get(String(task.userId ?? "")) ?? String(task.name ?? "Takım üyesi"),
      task: String(task.task ?? ""),
    })),
  };
}

export async function getTeamGame(principal: AuthenticatedPrincipal, slug: string) {
  const context = await eventFor(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const team = await requireTeam(client, context.id, principal.userId);
    const game = await client.query<{ id: string; slug: string; draft: GameDraft; draftRevision: number }>(
      'SELECT id::text, slug, draft, draft_revision AS "draftRevision" FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint AND NOT is_demo',
      [context.id, team.teamId],
    );
    const row = game.rows[0];
    let files: { rows: Record<string, unknown>[] } = { rows: [] };
    let versions: { rows: Record<string, unknown>[] } = { rows: [] };
    let members: { rows: Record<string, unknown>[] } = { rows: [] };
    if (row) {
      const selectedIds = [
        row.draft.coverFileId,
        ...(row.draft.screenshotFileIds ?? []),
        row.draft.html5FileId,
        row.draft.downloadFileId,
      ].filter((id): id is string => typeof id === "string" && UUID_RE.test(id));
      files = await client.query(
        `SELECT f.id::text, f.file_kind AS kind, f.original_name AS "originalName", f.byte_size AS "byteSize", f.scan_status AS "scanStatus",
                EXISTS(SELECT 1 FROM event_game_version_files vf WHERE vf.file_id = f.id) AS "inVersion"
         FROM event_game_files f
         WHERE f.event_id = $1::bigint AND f.game_id = $2::bigint
           AND (f.id = ANY($3::uuid[]) OR NOT EXISTS(SELECT 1 FROM event_game_version_files vf WHERE vf.file_id = f.id))
         ORDER BY f.created_at`,
        [context.id, row.id, selectedIds],
      );
      versions = await client.query(
        `SELECT v.id::text, v.version_number AS "versionNumber", v.submitted_at::text AS "submittedAt",
                EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id
                       WHERE vf.version_id = v.id AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean') AS "hasHtml5"
         FROM event_game_versions v
         WHERE v.event_id = $1::bigint AND v.game_id = $2::bigint
         ORDER BY v.version_number DESC`,
        [context.id, row.id],
      );
      members = await client.query(
        `SELECT tm.user_id AS "userId", COALESCE(NULLIF(up.display_name, ''), u.name) AS name, tm.role_type AS "roleType"
         FROM event_team_memberships tm
         JOIN "user" u ON u.id = tm.user_id
         LEFT JOIN user_profiles up ON up.user_id = u.id
         WHERE tm.event_id = $1::bigint AND tm.team_id = $2::bigint AND tm.active
         ORDER BY u.name`,
        [context.id, team.teamId],
      );
    }
    const contest = await client.query<{
      startsAt: string | null;
      endsAt: string | null;
      serverNow: string;
      started: boolean;
      ended: boolean;
    }>(
      `SELECT starts_at::text AS "startsAt",
              ends_at::text AS "endsAt",
              clock_timestamp()::text AS "serverNow",
              starts_at IS NOT NULL AND starts_at <= clock_timestamp() AS started,
              ends_at IS NOT NULL AND ends_at <= clock_timestamp() AS ended
       FROM event_jam_settings
       WHERE event_id = $1::bigint`,
      [context.id],
    );
    return {
      teamId: team.teamId,
      game: row ? { id: row.id, slug: row.slug } : null,
      draft: cleanDraft(row?.draft),
      draftRevision: Number(row?.draftRevision ?? 0),
      files: files.rows,
      versions: versions.rows,
      members: members.rows,
      contest: contest.rows[0] ?? {
        startsAt: null,
        endsAt: null,
        serverNow: new Date().toISOString(),
        started: false,
        ended: false,
      },
    };
  } finally {
    client.release();
  }
}

export async function getDraftMediaFile(principal: AuthenticatedPrincipal, slug: string, fileId: string) {
  const safeFileId = parseUuid(fileId, "Dosya kimliği");
  const context = await eventFor(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    const team = await requireTeam(client, context.id, principal.userId);
    const result = await client.query<{ storagePath: string; mime: string }>(
      `SELECT f.storage_relative_path AS "storagePath", f.detected_mime_type AS mime
       FROM event_game_files f
       JOIN event_games g ON g.id = f.game_id AND g.event_id = f.event_id
       WHERE f.event_id = $1::bigint
         AND g.team_id = $2::bigint
         AND NOT g.is_demo
         AND f.id = $3::uuid
         AND f.file_kind IN ('cover', 'screenshot')
         AND f.scan_status = 'clean'`,
      [context.id, team.teamId, safeFileId],
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

export async function createTeamGamePreview(principal: AuthenticatedPrincipal, slug: string, versionId: string) {
  const safeVersionId = parseBigintId(versionId, "Oyun sürüm kimliği");
  await eventFor(principal, slug);
  return { token: await createGamePreviewToken(principal, safeVersionId) };
}

export async function saveTeamGameDraft(principal: AuthenticatedPrincipal, slug: string, raw: unknown) {
  const context = await eventFor(principal, slug);
  const bodyObj = object(raw);
  const expectedRevision = parseDraftRevision(bodyObj.draftRevision);
  const draft = parseDraft(raw);
  return tx(context.id, async (client) => {
    const team = await requireTeam(client, context.id, principal.userId);
    if (!(await deadlineOpen(client, context.id, false))) {
      throw new AppError("CONFLICT", "Yarışma bitti; oyun bilgileri değiştirilemez.");
    }
    const existing = await gameForTeam(client, context.id, team.teamId);
    const currentRevision = Number(existing?.draftRevision ?? 0);
    if (currentRevision !== expectedRevision) {
      throw new AppError("CONFLICT", "Takım arkadaşın taslağı değiştirdi.");
    }
    const game = existing ?? (await ensureGame(client, context.id, team.teamId, draft.title));
    if (Number(game.draftRevision) !== expectedRevision) {
      throw new AppError("CONFLICT", "Takım arkadaşın taslağı değiştirdi.");
    }
    const memberIds = await client.query<{ userId: string }>(
      "SELECT user_id AS \"userId\" FROM event_team_memberships WHERE event_id = $1::bigint AND team_id = $2::bigint AND active",
      [context.id, team.teamId],
    );
    const allowed = new Set(memberIds.rows.map((row) => row.userId));
    if (draft.memberTasks.some((task) => !allowed.has(task.userId))) {
      throw new AppError("VALIDATION_ERROR", "Görev yalnız etkin takım üyesine atanabilir.");
    }
    const fileIds = [draft.coverFileId, ...draft.screenshotFileIds, draft.html5FileId, draft.downloadFileId].filter(
      (id): id is string => Boolean(id),
    );
    if (fileIds.length) {
      const owned = await client.query<{ id: string }>(
        "SELECT id::text FROM event_game_files WHERE event_id = $1::bigint AND game_id = $2::bigint AND scan_status = 'clean' AND id = ANY($3::uuid[])",
        [context.id, game.id, fileIds],
      );
      if (owned.rowCount !== fileIds.length) {
        throw new AppError("VALIDATION_ERROR", "Seçilen dosya oyun taslağına ait değil.");
      }
      const fileKinds = await client.query<{ id: string; kind: string }>(
        "SELECT id::text, file_kind AS kind FROM event_game_files WHERE event_id = $1::bigint AND game_id = $2::bigint AND id = ANY($3::uuid[])",
        [context.id, game.id, fileIds],
      );
      if (
        (draft.coverFileId && !fileKinds.rows.some((file) => file.id === draft.coverFileId && file.kind === "cover")) ||
        draft.screenshotFileIds.some((id) => !fileKinds.rows.some((file) => file.id === id && file.kind === "screenshot")) ||
        (draft.html5FileId && !fileKinds.rows.some((file) => file.id === draft.html5FileId && file.kind === "html5_zip")) ||
        (draft.downloadFileId && !fileKinds.rows.some((file) => file.id === draft.downloadFileId && file.kind === "download_zip"))
      ) {
        throw new AppError("VALIDATION_ERROR", "Seçilen dosya türü oyun alanıyla uyuşmuyor.");
      }
    }

    const pubCheck = await client.query<{ slug: string; everPublished: boolean }>(
      `SELECT g.slug,
              (g.published_at IS NOT NULL OR EXISTS(SELECT 1 FROM event_game_publication_history h WHERE h.game_id = g.id)) AS "everPublished"
       FROM event_games g
       WHERE g.event_id = $1::bigint AND g.id = $2::bigint`,
      [context.id, game.id],
    );
    let nextSlug = pubCheck.rows[0]?.slug ?? game.slug;
    if (!pubCheck.rows[0]?.everPublished && draft.title) {
      const desiredBase = slugifyGameTitle(draft.title);
      if (!new RegExp(`^${desiredBase}-[a-f0-9]{8}$`).test(nextSlug)) {
        nextSlug = await allocateUniqueSlug(client, draft.title);
      }
    }

    const updated = await client.query<{ draftRevision: number }>(
      'UPDATE event_games SET slug = $3, draft = $4::jsonb, draft_revision = draft_revision + 1, updated_at = clock_timestamp() WHERE event_id = $1::bigint AND id = $2::bigint RETURNING draft_revision AS "draftRevision"',
      [context.id, game.id, nextSlug, JSON.stringify(draft)],
    );
    return { saved: true, slug: nextSlug, draftRevision: Number(updated.rows[0].draftRevision) };
  });
}

export async function uploadTeamGameFile(principal: AuthenticatedPrincipal, slug: string, request: Request) {
  const context = await eventFor(principal, slug);
  const kind = request.headers.get("x-game-file-kind") as GameFileKind;
  if (!["html5_zip", "download_zip", "cover", "screenshot"].includes(kind)) {
    throw new AppError("VALIDATION_ERROR", "Dosya türü geçersiz.");
  }
  let providedName = request.headers.get("x-original-name") ?? "";
  try {
    providedName = decodeURIComponent(providedName);
  } catch {
    throw new AppError("VALIDATION_ERROR", "Dosya adı geçersiz.");
  }
  const originalName = text(providedName, 255, "Dosya adı");
  if (!originalName || /[\/\\]/.test(originalName)) {
    throw new AppError("VALIDATION_ERROR", "Dosya adı geçersiz.");
  }

  const initialClient = await getDatabasePool().connect();
  try {
    await requireTeam(initialClient, context.id, principal.userId);
    if (!(await deadlineOpen(initialClient, context.id, false))) {
      throw new AppError("CONFLICT", "Yarışma bitti; dosya yüklenemez.");
    }
  } finally {
    initialClient.release();
  }

  const upload = await writeUploadStream(request, kind);
  let stored: { storagePath: string; absolutePath: string } | null = null;
  try {
    const mime = await validateUploadedSignature(upload.temporaryPath, kind);
    let zipEntries: { path: string; uncompressedSize: number }[] = [];
    if (kind === "html5_zip") zipEntries = await inspectHtml5Zip(upload.temporaryPath);
    const scan = await scanGameFile(upload.temporaryPath, kind);
    if (request.signal.aborted) throw new AppError("CONFLICT", "Yükleme iptal edildi.");
    if (scan.verdict !== "clean") throw new AppError("CONFLICT", scan.detail);
    const promoted = await promoteUpload(upload.temporaryPath, kind === "cover" || kind === "screenshot" ? "img" : "zip");
    stored = promoted;
    const id = randomUUID();
    const saved = await tx(context.id, async (client) => {
      const team = await requireTeam(client, context.id, principal.userId);
      if (request.signal.aborted) throw new AppError("CONFLICT", "Yükleme iptal edildi.");
      if (!(await deadlineOpen(client, context.id, false))) {
        throw new AppError("CONFLICT", "Yükleme tamamlandıktan sonra yarışma süresi doldu; dosya kaydedilmedi.");
      }
      const game = await ensureGame(client, context.id, team.teamId);
      const count = await client.query<{ count: number }>(
        `SELECT count(*)::int AS count
         FROM event_game_files f
         WHERE f.event_id = $1::bigint AND f.game_id = $2::bigint AND f.file_kind = $3
           AND NOT EXISTS(SELECT 1 FROM event_game_version_files vf WHERE vf.file_id = f.id)`,
        [context.id, game.id, kind],
      );
      if (kind === "screenshot" && Number(count.rows[0]?.count) >= 6) {
        throw new AppError("CONFLICT", "En çok 6 ekran görüntüsü eklenebilir.");
      }
      if (kind === "cover" && Number(count.rows[0]?.count) >= 1) {
        throw new AppError("CONFLICT", "Kapak görseli zaten var; önce mevcut görseli kaldırın.");
      }
      if (["html5_zip", "download_zip"].includes(kind) && Number(count.rows[0]?.count) >= 1) {
        throw new AppError("CONFLICT", "Bu türde bir ZIP zaten ekli.");
      }
      await client.query(
        `INSERT INTO event_game_files(id, event_id, game_id, file_kind, original_name, storage_relative_path, detected_mime_type, byte_size, sha256, scan_status, scan_adapter, scan_detail)
         VALUES($1::uuid, $2::bigint, $3::bigint, $4, $5, $6, $7, $8, $9, 'clean', $10, $11)`,
        [id, context.id, game.id, kind, originalName, promoted.storagePath, mime, upload.size, upload.sha256, scan.adapter, scan.detail],
      );
      if (kind === "html5_zip") {
        for (const entry of zipEntries) {
          await client.query(
            "INSERT INTO event_game_zip_entries(file_id, asset_path, uncompressed_size) VALUES($1::uuid, $2, $3)",
            [id, entry.path, entry.uncompressedSize],
          );
        }
      }
      return { id, kind, originalName, byteSize: upload.size, scanStatus: scan.verdict };
    });
    stored = null;
    return saved;
  } catch (error) {
    if (stored) await removeStoredGameFile(stored.storagePath);
    else await unlink(upload.temporaryPath).catch(() => undefined);
    throw error;
  }
}

export async function removeDraftFile(principal: AuthenticatedPrincipal, slug: string, fileId: string) {
  const safeFileId = parseUuid(fileId, "Dosya kimliği");
  const context = await eventFor(principal, slug);
  const deleted = await tx(context.id, async (client) => {
    const team = await requireTeam(client, context.id, principal.userId);
    if (!(await deadlineOpen(client, context.id, false))) {
      throw new AppError("CONFLICT", "Yarışma bitti; taslak değiştirilemez.");
    }
    const game = await gameForTeam(client, context.id, team.teamId);
    if (!game) throw new AppError("NOT_FOUND", "Oyun taslağı bulunamadı.");
    const result = await client.query<{ path: string }>(
      `DELETE FROM event_game_files f
       USING event_games g
       WHERE f.event_id = $1::bigint AND f.id = $2::uuid AND f.game_id = g.id
         AND g.team_id = $3::bigint AND f.game_id = $4::bigint
         AND NOT EXISTS(SELECT 1 FROM event_game_version_files vf WHERE vf.file_id = f.id)
       RETURNING f.storage_relative_path AS path`,
      [context.id, safeFileId, team.teamId, game.id],
    );
    if (!result.rows[0]) throw new AppError("NOT_FOUND", "Taslak dosyası bulunamadı.");
    const prevDraft = cleanDraft(game.draft);
    const draft = {
      ...prevDraft,
      coverFileId: prevDraft.coverFileId === safeFileId ? null : prevDraft.coverFileId,
      screenshotFileIds: prevDraft.screenshotFileIds.filter((id) => id !== safeFileId),
      html5FileId: prevDraft.html5FileId === safeFileId ? null : prevDraft.html5FileId,
      downloadFileId: prevDraft.downloadFileId === safeFileId ? null : prevDraft.downloadFileId,
    };
    const draftChanged =
      draft.coverFileId !== prevDraft.coverFileId ||
      draft.html5FileId !== prevDraft.html5FileId ||
      draft.downloadFileId !== prevDraft.downloadFileId ||
      draft.screenshotFileIds.length !== prevDraft.screenshotFileIds.length;
    let draftRevision = Number(game.draftRevision);
    if (draftChanged) {
      const updated = await client.query<{ draftRevision: number }>(
        'UPDATE event_games SET draft = $3::jsonb, draft_revision = draft_revision + 1, updated_at = clock_timestamp() WHERE event_id = $1::bigint AND id = $2::bigint RETURNING draft_revision AS "draftRevision"',
        [context.id, game.id, JSON.stringify(draft)],
      );
      draftRevision = Number(updated.rows[0].draftRevision);
    }
    return { path: result.rows[0].path, draftChanged, draftRevision };
  });
  await removeStoredGameFile(deleted.path);
  return { removed: true, draftChanged: deleted.draftChanged, draftRevision: deleted.draftRevision };
}

export async function submitTeamGame(
  principal: AuthenticatedPrincipal,
  slug: string,
  submissionKey: string,
  expectedDraftRevision: unknown,
) {
  const context = await eventFor(principal, slug);
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(submissionKey)) {
    throw new AppError("VALIDATION_ERROR", "Teslim anahtarı geçersiz.");
  }
  return tx(context.id, async (client) => {
    const team = await requireTeam(client, context.id, principal.userId);
    const game = await gameForTeam(client, context.id, team.teamId);
    if (!game) throw new AppError("VALIDATION_ERROR", "Önce oyun taslağını kaydedin.");
    const old = await client.query<{ id: string; versionNumber: number }>(
      'SELECT id::text, version_number AS "versionNumber" FROM event_game_versions WHERE game_id = $1::bigint AND submission_key = $2',
      [game.id, submissionKey],
    );
    if (old.rows[0]) return { ...old.rows[0], repeated: true };
    if (!(await deadlineOpen(client, context.id, true))) {
      throw new AppError("CONFLICT", "Teslim yalnız yarışma başladıktan ve bitiş zamanından önce yapılabilir.");
    }
    const expectedRevision = parseDraftRevision(expectedDraftRevision);
    if (Number(game.draftRevision) !== expectedRevision) {
      throw new AppError("CONFLICT", "Takım arkadaşın taslağı değiştirdi.");
    }
    const draft = cleanDraft(game.draft);
    if (!draft.title) throw new AppError("VALIDATION_ERROR", "Oyun adı gereklidir.");
    const selectedIds = [draft.coverFileId, ...draft.screenshotFileIds, draft.html5FileId, draft.downloadFileId].filter(
      (id): id is string => Boolean(id),
    );
    const files = await client.query<{ id: string; kind: GameFileKind; scanStatus: string }>(
      'SELECT id::text, file_kind AS kind, scan_status AS "scanStatus" FROM event_game_files WHERE event_id = $1::bigint AND game_id = $2::bigint AND id = ANY($3::uuid[]) ORDER BY created_at',
      [context.id, game.id, selectedIds],
    );
    const source = files.rows.some((file) => ["html5_zip", "download_zip"].includes(file.kind));
    if (!source && !draft.githubUrl && !draft.downloadUrl) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Teslim için HTML5 ZIP, indirme ZIP'i, dış indirme bağlantısı veya GitHub deposu gereklidir.",
      );
    }
    if (files.rows.some((file) => file.scanStatus !== "clean")) {
      throw new AppError("CONFLICT", "Tarama sonucu temiz olmayan dosya teslim edilemez.");
    }
    for (const selected of [draft.coverFileId, ...draft.screenshotFileIds].filter(Boolean)) {
      if (!files.rows.some((file) => file.id === selected && ["cover", "screenshot"].includes(file.kind))) {
        throw new AppError("VALIDATION_ERROR", "Oyun görseli bulunamadı.");
      }
    }
    const members = await client.query(
      `SELECT tm.user_id AS "userId", COALESCE(NULLIF(up.display_name, ''), u.name) AS name, tm.role_type AS "roleType"
       FROM event_team_memberships tm
       JOIN "user" u ON u.id = tm.user_id
       LEFT JOIN user_profiles up ON up.user_id = u.id
       WHERE tm.event_id = $1::bigint AND tm.team_id = $2::bigint AND tm.active
         AND EXISTS(SELECT 1 FROM event_memberships em WHERE em.event_id = tm.event_id AND em.user_id = tm.user_id AND em.role_code = 'participant' AND em.status = 'active')
       ORDER BY tm.user_id`,
      [context.id, team.teamId],
    );
    const versionNumber = await client.query<{ next: number }>(
      "SELECT COALESCE(max(version_number), 0) + 1 AS next FROM event_game_versions WHERE game_id = $1::bigint",
      [game.id],
    );
    const snapshot = { ...draft, members: members.rows, files: files.rows.map((file) => file.id) };
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO event_game_versions(event_id, game_id, version_number, submitted_by, submission_key, snapshot)
       VALUES($1::bigint, $2::bigint, $3, $4, $5, $6::jsonb)
       RETURNING id::text`,
      [context.id, game.id, versionNumber.rows[0].next, principal.userId, submissionKey, JSON.stringify(snapshot)],
    );
    if (selectedIds.length > 0) {
      await client.query(
        "INSERT INTO event_game_version_files(event_id, game_id, version_id, file_id) SELECT $1::bigint, $2::bigint, $3::bigint, id FROM event_game_files WHERE event_id = $1::bigint AND game_id = $2::bigint AND id = ANY($4::uuid[])",
        [context.id, game.id, inserted.rows[0].id, selectedIds],
      );
    }
    return { id: inserted.rows[0].id, versionNumber: versionNumber.rows[0].next, repeated: false };
  });
}

async function organizerTx<T>(
  principal: AuthenticatedPrincipal,
  slug: string,
  work: (client: PoolClient, eventId: string) => Promise<T>,
): Promise<T> {
  const context = await eventFor(principal, slug);
  return tx(context.id, async (client) => {
    if (!(await hasActiveRole(client, context.id, principal.userId, ["organizer"]))) {
      throw new AppError("FORBIDDEN", "Etkin organizatör üyeliği gerekir.");
    }
    return work(client, context.id);
  });
}

export async function getOrganizerGames(principal: AuthenticatedPrincipal, slug: string) {
  const context = await eventFor(principal, slug);
  const client = await getDatabasePool().connect();
  try {
    if (!(await hasActiveRole(client, context.id, principal.userId, ["organizer"]))) {
      throw new AppError("FORBIDDEN", "Etkin organizatör üyeliği gerekir.");
    }
    const teams = await client.query(
      `SELECT t.id::text AS "teamId",
              t.name AS "teamName",
              t.active AS "teamActive",
              t.generation AS "teamGeneration",
              g.id::text AS "gameId",
              g.slug,
              COALESCE(NULLIF(latest.snapshot->>'title', ''), NULLIF(g.draft->>'title', ''), 'İsimsiz oyun') AS "gameTitle",
              g.pinned_version_id::text AS "pinnedVersionId",
              g.published_version_id::text AS "publishedVersionId",
              latest.id::text AS "latestVersionId",
              latest.version_number AS "latestVersionNumber",
              latest.submitted_at::text AS "latestSubmittedAt",
              COALESCE(files.scan_status, 'none') AS "scanStatus",
              COALESCE(files.file_count, 0)::int AS "fileCount"
       FROM event_teams t
       LEFT JOIN event_games g ON g.event_id = t.event_id AND g.team_id = t.id AND NOT g.is_demo
       LEFT JOIN LATERAL (
         SELECT id, version_number, submitted_at, snapshot
         FROM event_game_versions v
         WHERE v.event_id = t.event_id AND v.game_id = g.id
         ORDER BY version_number DESC
         LIMIT 1
       ) latest ON true
       LEFT JOIN LATERAL (
         SELECT count(*) AS file_count,
                CASE
                  WHEN count(*) = 0 THEN 'none'
                  WHEN bool_and(f.scan_status = 'clean') THEN 'clean'
                  WHEN bool_or(f.scan_status = 'rejected') THEN 'rejected'
                  ELSE 'error'
                END AS scan_status
         FROM event_game_version_files vf
         JOIN event_game_files f ON f.id = vf.file_id
         WHERE vf.version_id = latest.id
       ) files ON true
       WHERE t.event_id = $1::bigint
         AND (t.active OR EXISTS (
           SELECT 1
           FROM event_game_versions v2
           JOIN event_games g2 ON g2.id = v2.game_id AND g2.event_id = v2.event_id
           WHERE g2.event_id = t.event_id AND g2.team_id = t.id AND NOT g2.is_demo
         ))
       ORDER BY t.active DESC, t.generation DESC, t.name`,
      [context.id],
    );

    const versions = await client.query<{
      gameId: string;
      id: string;
      versionNumber: number;
      submittedAt: string;
      snapshot: Record<string, unknown>;
      clean: boolean;
      fileCount: number;
      hasHtml5: boolean;
      hasDownload: boolean;
      scanStatus: string;
      files: { id: string; kind: string; originalName: string; byteSize: number; scanStatus: string }[];
    }>(
      `SELECT v.game_id::text AS "gameId",
              v.id::text,
              v.version_number AS "versionNumber",
              v.submitted_at::text AS "submittedAt",
              v.snapshot,
              COALESCE(bool_and(f.scan_status = 'clean'), true) AS clean,
              count(f.id)::int AS "fileCount",
              COALESCE(bool_or(f.file_kind = 'html5_zip' AND f.scan_status = 'clean'), false) AS "hasHtml5",
              COALESCE(bool_or(f.file_kind IN ('html5_zip', 'download_zip') AND f.scan_status = 'clean'), false) AS "hasDownload",
              CASE
                WHEN count(f.id) = 0 THEN 'none'
                WHEN bool_and(f.scan_status = 'clean') THEN 'clean'
                WHEN bool_or(f.scan_status = 'rejected') THEN 'rejected'
                ELSE 'error'
              END AS "scanStatus",
              COALESCE(
                jsonb_agg(
                  jsonb_build_object(
                    'id', f.id::text,
                    'kind', f.file_kind,
                    'originalName', f.original_name,
                    'byteSize', f.byte_size,
                    'scanStatus', f.scan_status
                  )
                  ORDER BY f.created_at, f.id
                ) FILTER (WHERE f.id IS NOT NULL),
                '[]'::jsonb
              ) AS files
       FROM event_game_versions v
       JOIN event_games g ON g.id = v.game_id AND g.event_id = v.event_id AND NOT g.is_demo
       LEFT JOIN event_game_version_files vf ON vf.version_id = v.id
       LEFT JOIN event_game_files f ON f.id = vf.file_id
       WHERE v.event_id = $1::bigint
       GROUP BY v.id
       ORDER BY v.game_id, v.version_number DESC`,
      [context.id],
    );

    const settings = await client.query(
      `SELECT ends_at::text AS "endsAt",
              starts_at IS NOT NULL AND starts_at <= clock_timestamp() AS started,
              ends_at IS NOT NULL AND ends_at <= clock_timestamp() AS ended
       FROM event_jam_settings
       WHERE event_id = $1::bigint`,
      [context.id],
    );

    return {
      teams: teams.rows,
      versions: versions.rows.map((version) => ({
        ...version,
        snapshot: sanitizeVersionSnapshot(version.snapshot),
      })),
      contest: settings.rows[0] ?? { endsAt: null, started: false, ended: false },
    };
  } finally {
    client.release();
  }
}

export async function pinJuryVersions(
  principal: AuthenticatedPrincipal,
  slug: string,
  reason?: string,
  teamId?: string,
  versionId?: string,
) {
  const hasTeam = teamId !== undefined;
  const safeTeamId = hasTeam ? parseBigintId(teamId, "Takım kimliği") : undefined;
  const safeVersionId = versionId !== undefined ? parseBigintId(versionId, "Oyun sürüm kimliği") : undefined;

  return organizerTx(principal, slug, async (client, eventId) => {
    const ended = await client.query<{ ended: boolean }>(
      "SELECT ends_at IS NOT NULL AND ends_at <= clock_timestamp() AS ended FROM event_jam_settings WHERE event_id = $1::bigint",
      [eventId],
    );
    if (!ended.rows[0]?.ended) {
      throw new AppError("CONFLICT", "Jüri sürümü yalnız yarışma bittikten sonra sabitlenebilir.");
    }

    const why = safeTeamId ? text(reason, 1000, "Gerekçe") : "Jüri sürümleri toplu sabitlendi.";
    if (safeTeamId && !why) {
      throw new AppError("VALIDATION_ERROR", "Tek takım sürümünü değiştirmek için gerekçe gereklidir.");
    }

    const games = safeTeamId
      ? await client.query<{ id: string; teamId: string; current: string | null }>(
          'SELECT g.id::text, g.team_id::text AS "teamId", g.pinned_version_id::text AS current FROM event_games g WHERE g.event_id = $1::bigint AND g.team_id = $2::bigint AND NOT g.is_demo FOR UPDATE',
          [eventId, safeTeamId],
        )
      : await client.query<{ id: string; teamId: string; current: string | null }>(
          `SELECT g.id::text, g.team_id::text AS "teamId", g.pinned_version_id::text AS current
           FROM event_games g
           JOIN event_teams t ON t.event_id = g.event_id AND t.id = g.team_id AND t.active
           WHERE g.event_id = $1::bigint AND g.team_id IS NOT NULL AND NOT g.is_demo
           ORDER BY g.team_id
           FOR UPDATE OF g`,
          [eventId],
        );

    if (safeTeamId && games.rows.length === 0) {
      throw new AppError("NOT_FOUND", "Takım oyunu bulunamadı.");
    }

    let updated = 0;
    let skipped = 0;
    let skippedWithoutClean = 0;
    let skippedPreviousGeneration = 0;

    if (!safeTeamId) {
      const prevCount = await client.query<{ count: number }>(
        `SELECT count(DISTINCT g.id)::int AS count
         FROM event_games g
         JOIN event_teams t ON t.event_id = g.event_id AND t.id = g.team_id AND NOT t.active
         JOIN event_game_versions v ON v.game_id = g.id AND v.event_id = g.event_id
         WHERE g.event_id = $1::bigint AND NOT g.is_demo`,
        [eventId],
      );
      skippedPreviousGeneration = prevCount.rows[0]?.count ?? 0;
    }

    for (const game of games.rows) {
      if (!safeTeamId && game.current !== null) {
        skipped += 1;
        continue;
      }

      const chosen =
        safeVersionId && safeTeamId
          ? await client.query<{ id: string }>(
              `SELECT v.id::text
               FROM event_game_versions v
               WHERE v.id = $1::bigint AND v.game_id = $2::bigint AND v.event_id = $3::bigint
                 AND NOT EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id WHERE vf.version_id = v.id AND f.scan_status <> 'clean')`,
              [safeVersionId, game.id, eventId],
            )
          : await client.query<{ id: string }>(
              `SELECT v.id::text
               FROM event_game_versions v
               WHERE v.game_id = $1::bigint
                 AND NOT EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id WHERE vf.version_id = v.id AND f.scan_status <> 'clean')
               ORDER BY v.version_number DESC
               LIMIT 1`,
              [game.id],
            );

      if (!chosen.rows[0]) {
        if (safeTeamId && safeVersionId) {
          throw new AppError("NOT_FOUND", "Takıma ait temiz sürüm bulunamadı.");
        }
        skippedWithoutClean += 1;
        continue;
      }

      const nextId = chosen.rows[0].id;
      if (nextId === game.current) {
        skipped += 1;
        continue;
      }

      const evalStarted = await client.query<{ started: boolean }>(
        `SELECT EXISTS(
           SELECT 1 FROM event_jury_evaluations
           WHERE event_id = $1::bigint AND game_id = $2::bigint
         ) AS started`,
        [eventId, game.id],
      );
      if (evalStarted.rows[0]?.started) {
        throw new AppError("CONFLICT", "Değerlendirmesi başlamış oyunun jüri sürümü değiştirilemez.");
      }

      await client.query(
        "UPDATE event_games SET pinned_version_id = $3::bigint, updated_at = clock_timestamp() WHERE event_id = $1::bigint AND id = $2::bigint",
        [eventId, game.id, nextId],
      );
      await client.query(
        "INSERT INTO event_game_pin_history(event_id, game_id, previous_version_id, next_version_id, actor_user_id, reason) VALUES($1::bigint, $2::bigint, $3::bigint, $4::bigint, $5, $6)",
        [eventId, game.id, game.current, nextId, principal.userId, why],
      );
      updated += 1;
    }

    return {
      pinned: updated,
      skipped,
      skippedWithoutClean,
      skippedPreviousGeneration,
    };
  });
}

export async function publishGameVersion(
  principal: AuthenticatedPrincipal,
  slug: string,
  gameId: string,
  versionId: string,
  reason?: string,
  unpublish = false,
) {
  const safeGameId = parseBigintId(gameId, "Oyun kimliği");
  const safeVersionId = parseBigintId(versionId, "Oyun sürüm kimliği");

  return organizerTx(principal, slug, async (client, eventId) => {
    if (!unpublish) {
      const ended = await client.query<{ ended: boolean }>(
        "SELECT ends_at IS NOT NULL AND ends_at <= clock_timestamp() AS ended FROM event_jam_settings WHERE event_id = $1::bigint",
        [eventId],
      );
      if (!ended.rows[0]?.ended) {
        throw new AppError("CONFLICT", "Yayın yalnız yarışma bittikten sonra yapılabilir.");
      }
    }
    const why = text(reason, 1000, "Gerekçe", true);
    if (unpublish && !why) {
      throw new AppError("VALIDATION_ERROR", "Yayından kaldırma gerekçesi gereklidir.");
    }
    const version = await client.query<{ id: string; gameId: string; filesClean: boolean }>(
      `SELECT v.id::text, v.game_id::text AS "gameId", COALESCE(bool_and(f.scan_status = 'clean'), true) AS "filesClean"
       FROM event_game_versions v
       LEFT JOIN event_game_version_files vf ON vf.version_id = v.id
       LEFT JOIN event_game_files f ON f.id = vf.file_id
       WHERE v.event_id = $1::bigint AND v.game_id = $2::bigint AND v.id = $3::bigint
       GROUP BY v.id`,
      [eventId, safeGameId, safeVersionId],
    );
    if (!version.rows[0]) throw new AppError("NOT_FOUND", "Oyun sürümü bulunamadı.");
    if (!unpublish && !version.rows[0].filesClean) {
      throw new AppError("CONFLICT", "Yalnız temiz taranmış sürüm yayımlanabilir.");
    }
    const game = await client.query<{ published: string | null }>(
      "SELECT published_version_id::text AS published FROM event_games WHERE event_id = $1::bigint AND id = $2::bigint FOR UPDATE",
      [eventId, safeGameId],
    );
    if (!game.rows[0]) throw new AppError("NOT_FOUND", "Oyun bulunamadı.");
    if (unpublish && game.rows[0].published !== safeVersionId) {
      throw new AppError("CONFLICT", "Belirtilen sürüm şu anda yayımlanmamış.");
    }
    if (!unpublish && game.rows[0].published === safeVersionId) {
      return { published: true, repeated: true };
    }
    await client.query(
      "UPDATE event_games SET published_version_id = $3::bigint, published_at = CASE WHEN $3::bigint IS NULL THEN NULL ELSE clock_timestamp() END, updated_at = clock_timestamp() WHERE event_id = $1::bigint AND id = $2::bigint",
      [eventId, safeGameId, unpublish ? null : safeVersionId],
    );
    await client.query(
      "INSERT INTO event_game_publication_history(event_id, game_id, version_id, action, actor_user_id, reason) VALUES($1::bigint, $2::bigint, $3::bigint, $4, $5, $6)",
      [eventId, safeGameId, safeVersionId, unpublish ? "unpublished" : "published", principal.userId, why],
    );
    const members = await client.query<{ userId: string; email: string }>(
      `SELECT DISTINCT u.id AS "userId", lower(u.email) AS email
       FROM event_team_memberships tm
       JOIN event_memberships em ON em.event_id = tm.event_id AND em.user_id = tm.user_id AND em.role_code = 'participant' AND em.status = 'active'
       JOIN "user" u ON u.id = tm.user_id
       WHERE tm.event_id = $1::bigint
         AND tm.team_id = (SELECT team_id FROM event_games WHERE id = $2::bigint)
         AND tm.active`,
      [eventId, safeGameId],
    );
    for (const member of members.rows) {
      await client.query(
        `INSERT INTO email_outbox(deduplication_key, event_id, application_id, recipient_email, mailbox_channel, message_type, subject, body_text)
         VALUES($1, $2::bigint, NULL, $3, 'event_notification', $4, $5, $6)
         ON CONFLICT(deduplication_key) DO NOTHING`,
        [
          `game:${safeGameId}:version:${safeVersionId}:${unpublish ? "unpublished" : "published"}:${member.userId}`,
          eventId,
          member.email,
          unpublish ? "game_unpublished" : "game_published",
          unpublish ? "Oyun yayından kaldırıldı" : "Oyun yayımlandı",
          unpublish ? "Organizatör oyunun yayından kaldırıldığını bildirdi." : "Organizatör oyununuzu yayımladı.",
        ],
      );
    }
    return { published: !unpublish, repeated: false };
  });
}

export async function listPublishedGames() {
  const result = await getDatabasePool().query(
    `SELECT g.slug, g.is_demo AS "isDemo", e.name AS "eventName", e.event_year AS "eventYear", v.version_number AS "versionNumber",
            v.snapshot->>'title' AS title, v.snapshot->>'shortDescription' AS "shortDescription", v.snapshot->>'genre' AS genre, v.snapshot->>'engine' AS engine,
            (v.snapshot->>'coverFileId' IS NOT NULL) AS "hasCover",
            EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id WHERE vf.version_id = v.id AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean') AS "hasHtml5",
            EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id WHERE vf.version_id = v.id AND f.file_kind IN ('html5_zip', 'download_zip') AND f.scan_status = 'clean') AS "hasDownload"
     FROM event_games g
     JOIN events e ON e.id = g.event_id
     JOIN event_game_versions v ON v.id = g.published_version_id
     WHERE g.published_version_id IS NOT NULL
     ORDER BY e.event_year DESC, v.submitted_at DESC`,
  );
  return result.rows.map(sanitizePublicGame);
}

export async function getPublishedGame(slug: string) {
  const result = await getDatabasePool().query(
    `SELECT g.slug, g.is_demo AS "isDemo", e.name AS "eventName", e.event_year AS "eventYear", v.version_number AS "versionNumber",
            v.snapshot->>'title' AS title, v.snapshot->>'shortDescription' AS "shortDescription",
            v.snapshot->>'description' AS description, v.snapshot->>'genre' AS genre, v.snapshot->>'engine' AS engine, v.snapshot->'technologies' AS technologies,
            v.snapshot->'members' AS members, v.snapshot->'memberTasks' AS "memberTasks", v.snapshot->>'instructions' AS instructions,
            v.snapshot->>'videoUrl' AS "videoUrl", v.snapshot->>'githubUrl' AS "githubUrl", v.snapshot->>'downloadUrl' AS "downloadUrl",
            (v.snapshot->>'coverFileId' IS NOT NULL) AS "hasCover", jsonb_array_length(COALESCE(v.snapshot->'screenshotFileIds', '[]'::jsonb))::int AS "screenshotCount",
            EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id WHERE vf.version_id = v.id AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean') AS "hasHtml5",
            EXISTS(SELECT 1 FROM event_game_version_files vf JOIN event_game_files f ON f.id = vf.file_id WHERE vf.version_id = v.id AND f.file_kind IN ('html5_zip', 'download_zip') AND f.scan_status = 'clean') AS "hasDownload"
     FROM event_games g
     JOIN events e ON e.id = g.event_id
     JOIN event_game_versions v ON v.id = g.published_version_id
     WHERE g.slug = $1 AND g.published_version_id IS NOT NULL`,
    [slug],
  );
  return result.rows[0] ? sanitizePublicGame(result.rows[0]) : null;
}

function sanitizePublicGame(row: Record<string, unknown>): Record<string, unknown> {
  const members = Array.isArray(row.members) ? (row.members as Record<string, unknown>[]) : [];
  const names = new Map(members.map((member) => [String(member.userId), String(member.name ?? "Takım üyesi")]));
  return {
    ...row,
    members: members.map(({ name, roleType }) => ({ name, roleType })),
    memberTasks: (Array.isArray(row.memberTasks) ? (row.memberTasks as Record<string, unknown>[]) : []).map((task) => ({
      name: names.get(String(task.userId)) ?? "Takım üyesi",
      task: task.task,
    })),
  };
}

export async function findGameFileForPlay(versionId: string, assetPath: string) {
  if (!POSITIVE_BIGINT_RE.test(versionId)) return null;
  const result = await getDatabasePool().query<{ storagePath: string; size: string; kind: string }>(
    `SELECT f.storage_relative_path AS "storagePath", z.uncompressed_size::text AS size, f.file_kind AS kind
     FROM event_game_zip_entries z
     JOIN event_game_files f ON f.id = z.file_id
     JOIN event_game_version_files vf ON vf.file_id = f.id
     JOIN event_game_versions v ON v.id = vf.version_id
     JOIN event_games g ON g.id = v.game_id AND g.event_id = v.event_id
     WHERE v.id = $1::bigint AND z.asset_path = $2 AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean'`,
    [versionId, assetPath],
  );
  return result.rows[0] ?? null;
}

export async function getGameIndexPath(versionId: string) {
  if (!POSITIVE_BIGINT_RE.test(versionId)) return null;
  const result = await getDatabasePool().query<{ path: string }>(
    `SELECT z.asset_path AS path
     FROM event_game_zip_entries z
     JOIN event_game_version_files vf ON vf.file_id = z.file_id
     JOIN event_game_files f ON f.id = vf.file_id
     WHERE vf.version_id = $1::bigint AND f.file_kind = 'html5_zip' AND f.scan_status = 'clean'
       AND (lower(z.asset_path) = 'index.html' OR lower(z.asset_path) LIKE '%/index.html')
     ORDER BY (lower(z.asset_path) = 'index.html') DESC, length(z.asset_path)
     LIMIT 1`,
    [versionId],
  );
  return result.rows[0]?.path ?? null;
}

export async function getPublishedVersionId(publicReference: string) {
  const match = /^(.*)\.v([1-9][0-9]{0,8})$/.exec(publicReference);
  if (!match || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(match[1])) return null;
  const result = await getDatabasePool().query<{ id: string }>(
    `SELECT v.id::text AS id
     FROM event_games g
     JOIN event_game_versions v ON v.id = g.published_version_id
     WHERE g.slug = $1 AND v.version_number = $2::integer`,
    [match[1], match[2]],
  );
  return result.rows[0]?.id ?? null;
}

export async function findPublishedGameFile(publicReference: string, assetPath: string) {
  const versionId = await getPublishedVersionId(publicReference);
  if (!versionId) return null;
  const file = await findGameFileForPlay(versionId, assetPath);
  return file ? { ...file, versionId } : null;
}

export async function getPublishedDownload(publicReference: string) {
  const versionId = await getPublishedVersionId(publicReference);
  if (!versionId) return null;
  const result = await getDatabasePool().query<{ storagePath: string; name: string; kind: string; size: string }>(
    `SELECT f.storage_relative_path AS "storagePath", f.original_name AS name, f.file_kind AS kind, f.byte_size::text AS size
     FROM event_game_version_files vf
     JOIN event_game_files f ON f.id = vf.file_id
     WHERE vf.version_id = $1::bigint AND f.file_kind IN ('html5_zip', 'download_zip') AND f.scan_status = 'clean'
     ORDER BY (f.file_kind = 'download_zip') DESC
     LIMIT 1`,
    [versionId],
  );
  return result.rows[0] ? { ...result.rows[0], versionId } : null;
}

export async function getVersionMediaByRole(
  versionId: string,
  role: "cover" | "screenshot",
  screenshotIndex = 0,
) {
  if (!POSITIVE_BIGINT_RE.test(versionId)) return null;
  if (!Number.isInteger(screenshotIndex) || screenshotIndex < 0 || screenshotIndex >= 100) return null;
  const result =
    role === "cover"
      ? await getDatabasePool().query<{ storagePath: string; mime: string; versionId: string }>(
          `SELECT f.storage_relative_path AS "storagePath", f.detected_mime_type AS mime, v.id::text AS "versionId"
           FROM event_game_versions v
           JOIN event_game_version_files vf ON vf.version_id = v.id
           JOIN event_game_files f ON f.id = vf.file_id
           WHERE v.id = $1::bigint AND f.id = (v.snapshot->>'coverFileId')::uuid AND f.file_kind = 'cover' AND f.scan_status = 'clean'`,
          [versionId],
        )
      : await getDatabasePool().query<{ storagePath: string; mime: string; versionId: string }>(
          `SELECT f.storage_relative_path AS "storagePath", f.detected_mime_type AS mime, v.id::text AS "versionId"
           FROM event_game_versions v
           JOIN LATERAL jsonb_array_elements_text(COALESCE(v.snapshot->'screenshotFileIds', '[]'::jsonb)) WITH ORDINALITY image(file_id, position) ON image.position = $2
           JOIN event_game_version_files vf ON vf.version_id = v.id
           JOIN event_game_files f ON f.id = vf.file_id
           WHERE v.id = $1::bigint AND f.id = image.file_id::uuid AND f.file_kind = 'screenshot' AND f.scan_status = 'clean'`,
          [versionId, screenshotIndex + 1],
        );
  return result.rows[0] ?? null;
}

export async function getPublishedMedia(
  publicReference: string,
  role: "cover" | "screenshot",
  screenshotIndex = 0,
) {
  const versionId = await getPublishedVersionId(publicReference);
  if (!versionId) return null;
  return getVersionMediaByRole(versionId, role, screenshotIndex);
}

export async function getVersionDownload(versionId: string, fileId: string) {
  if (!POSITIVE_BIGINT_RE.test(versionId) || !UUID_RE.test(fileId)) return null;
  const result = await getDatabasePool().query<{ storagePath: string; name: string; kind: string; size: string }>(
    `SELECT f.storage_relative_path AS "storagePath", f.original_name AS name, f.file_kind AS kind, f.byte_size::text AS size
     FROM event_game_files f
     JOIN event_game_version_files vf ON vf.file_id = f.id
     JOIN event_game_versions v ON v.id = vf.version_id
     JOIN event_games g ON g.id = v.game_id AND g.event_id = v.event_id
     WHERE v.id = $1::bigint AND f.id = $2::uuid AND f.file_kind IN ('html5_zip', 'download_zip') AND f.scan_status = 'clean'`,
    [versionId, fileId],
  );
  return result.rows[0] ?? null;
}

export async function getCoverFile(fileId: string) {
  if (!UUID_RE.test(fileId)) return null;
  const result = await getDatabasePool().query<{ storagePath: string; mime: string }>(
    `SELECT f.storage_relative_path AS "storagePath", f.detected_mime_type AS mime
     FROM event_game_files f
     JOIN event_game_version_files vf ON vf.file_id = f.id
     JOIN event_game_versions v ON v.id = vf.version_id
     JOIN event_games g ON g.id = v.game_id AND g.event_id = v.event_id
     WHERE f.id = $1::uuid AND f.file_kind IN ('cover', 'screenshot') AND f.scan_status = 'clean' AND g.published_version_id = v.id`,
    [fileId],
  );
  return result.rows[0] ?? null;
}

export async function getVersionMediaFile(versionId: string, fileId: string) {
  if (!POSITIVE_BIGINT_RE.test(versionId) || !UUID_RE.test(fileId)) return null;
  const result = await getDatabasePool().query<{ storagePath: string; mime: string }>(
    `SELECT f.storage_relative_path AS "storagePath", f.detected_mime_type AS mime
     FROM event_game_files f
     JOIN event_game_version_files vf ON vf.file_id = f.id
     JOIN event_game_versions v ON v.id = vf.version_id
     WHERE v.id = $1::bigint AND f.id = $2::uuid AND f.file_kind IN ('cover', 'screenshot') AND f.scan_status = 'clean'`,
    [versionId, fileId],
  );
  return result.rows[0] ?? null;
}

export async function openStoredGameFile(storagePath: string) {
  return resolveStoredGameFile(storagePath);
}

export async function removeStoredGame(storagePath: string) {
  return removeStoredGameFile(storagePath);
}

export function safeDownloadName(value: string) {
  return (
    Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f"\\/;]/g, "_").trim())
      .slice(0, 180)
      .join("") || "oyun.zip"
  );
}

export function contentDispositionAttachment(value: string) {
  const displayName = safeDownloadName(value);
  const asciiName =
    Array.from(
      displayName
        .replace(/[ıİ]/g, (ch) => (ch === "ı" ? "i" : "I"))
        .replace(/[ğĞ]/g, (ch) => (ch === "ğ" ? "g" : "G"))
        .replace(/[üÜ]/g, (ch) => (ch === "ü" ? "u" : "U"))
        .replace(/[şŞ]/g, (ch) => (ch === "ş" ? "s" : "S"))
        .replace(/[öÖ]/g, (ch) => (ch === "ö" ? "o" : "O"))
        .replace(/[çÇ]/g, (ch) => (ch === "ç" ? "c" : "C"))
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Za-z0-9._ -]/g, "_")
        .trim(),
    )
      .slice(0, 180)
      .join("") || "oyun.zip";
  const encoded = encodeURIComponent(displayName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`;
}

export function gameFileLimits() {
  return GAME_FILE_LIMITS;
}
