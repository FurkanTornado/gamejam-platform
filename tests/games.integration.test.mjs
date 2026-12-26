import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { Pool } from "pg";
import { crc32 } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, "DATABASE_URL must point to the temporary G03 integration database");
assert.ok(process.env.GAME_STORAGE_DIR, "GAME_STORAGE_DIR must be outside the repository");
assert.ok(process.env.PRIVATE_DOCUMENT_STORAGE_DIR, "PRIVATE_DOCUMENT_STORAGE_DIR must be outside the repository");
assert.ok(process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32, "synthetic BETTER_AUTH_SECRET is required");
process.env.NODE_ENV = "test";
process.env.GAME_SCANNER_ADAPTER = "synthetic_dev";

function smallZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [filename, text] of Object.entries(files)) {
    const name = Buffer.from(filename), data = Buffer.from(text), crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8); central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, name); offset += local.length + name.length + data.length;
  }
  const localBytes = Buffer.concat(locals), centralBytes = Buffer.concat(centrals), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10); end.writeUInt32LE(centralBytes.length, 12); end.writeUInt32LE(localBytes.length, 16);
  return Buffer.concat([localBytes, centralBytes, end]);
}

function requestForBytes(bytes, kind = "html5_zip", name = "synthetic.zip") {
  return new Request("http://127.0.0.1:3000/upload", {
    method: "POST",
    headers: { "x-game-file-kind": kind, "x-original-name": encodeURIComponent(name), "content-length": String(bytes.length + 111) },
    body: bytes,
  });
}
function largeZipParts(size) {
  const zeros = Buffer.alloc(1024 * 1024);
  let checksum = 0;
  for (let left = size; left > 0; left -= zeros.length) checksum = crc32(zeros.subarray(0, Math.min(left, zeros.length)), checksum);
  const name = Buffer.from("index.html"), local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
  local.writeUInt32LE(checksum, 14); local.writeUInt32LE(size, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8); central.writeUInt16LE(0, 10);
  central.writeUInt32LE(checksum, 16); central.writeUInt32LE(size, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(name.length, 28);
  const directory = Buffer.concat([central, name]), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(30 + name.length + size, 16);
  return { zeros, checksum, name, local: Buffer.concat([local, name]), directory, end };
}
async function* largeZipStream(size) {
  const parts = largeZipParts(size);
  yield parts.local;
  for (let left = size; left > 0; left -= parts.zeros.length) yield parts.zeros.subarray(0, Math.min(left, parts.zeros.length));
  yield parts.directory; yield parts.end;
}
async function* rawStream(size) {
  const bytes = Buffer.alloc(1024 * 1024);
  for (let left = size; left > 0; left -= bytes.length) yield bytes.subarray(0, Math.min(left, bytes.length));
}
function requestForStream(stream, kind = "html5_zip", name = "synthetic-large.zip") {
  return new Request("http://127.0.0.1:3000/upload", {
    method: "POST", headers: { "x-game-file-kind": kind, "x-original-name": encodeURIComponent(name) },
    body: Readable.toWeb(Readable.from(stream)), duplex: "half",
  });
}

function loadServices() {
  const require = createRequire(import.meta.url), Module = require("node:module"), swc = require("next/dist/build/swc");
  const resolve = Module._resolveFilename, previous = Module._extensions[".ts"];
  try {
    Module._resolveFilename = function (specifier, ...args) { return resolve.call(this, specifier.startsWith("@/") ? join(root, "src", specifier.slice(2)) : specifier, ...args); };
    Module._extensions[".ts"] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, "utf8"), { jsc: { parser: { syntax: "typescript" }, target: "es2022" }, module: { type: "commonjs" } });
      module._compile(code, filename);
    };
    return {
      games: require(join(root, "src/lib/games/game-service.ts")),
      jam: require(join(root, "src/lib/jam/jam-service.ts")),
      gameFiles: require(join(root, "src/lib/games/game-files.ts")),
      gameZip: require(join(root, "src/lib/games/game-zip.ts")),
      contentRoute: require(join(root, "src/app/api/game-content/[versionId]/[...resource]/route.ts")),
      teamGameRoute: require(join(root, "src/app/api/events/[slug]/game/route.ts")),
      authRoute: require(join(root, "src/app/api/auth/[...all]/route.ts")),
      tokenRoute: require(join(root, "src/app/api/auth/tokens/route.ts")),
      closePool: () => require(join(root, "src/lib/db/pool.ts")).getDatabasePool().end(),
    };
  } finally { Module._resolveFilename = resolve; if (previous) Module._extensions[".ts"] = previous; else delete Module._extensions[".ts"]; }
}

test("W04 G03: streamed delivery, immutable versions, permissions, jury/publish and isolation headers", async (t) => {
  const services = loadServices(), pool = new Pool({ connectionString, max: 12 }), run = `g03-${Date.now().toString(36)}`;
  const slug = run, emails = [], users = [];
  let eventId = "", teamId = "", gameId = "", uploadedFileId = "", versionId = "", demoPath = "";
  const storageFilesBefore = new Set(await readdir(process.env.GAME_STORAGE_DIR));
  async function makeUser(label, role) {
    const userId = `${label}-${run}`, email = `${label}.${run}@synthetic.invalid`;
    users.push(userId); emails.push(email);
    await pool.query(`INSERT INTO "user"("id","name","email","emailVerified") VALUES($1,$2,$3,true)`, [userId, `Synthetic ${label}`, email]);
    await pool.query("INSERT INTO user_profiles(user_id,display_name,account_status) VALUES($1,$2,'active')", [userId, `Synthetic ${label}`]);
    await pool.query("INSERT INTO event_memberships(event_id,user_id,role_code,assigned_by) VALUES($1::bigint,$2,$3,$4)", [eventId, userId, role, users[0]]);
    return { userId, email, name: `Synthetic ${label}`, displayName: `Synthetic ${label}`, accountStatus: "active", sessionId: `session-${userId}`, globalRoles: [], eventMemberships: [{ id: `${eventId}-${userId}-${role}`, eventId, eventSlug: slug, eventName: `Synthetic ${run}`, roleCode: role, status: "active" }] };
  }
  try {
    const event = await pool.query(`INSERT INTO events(slug,name,event_year,description,event_date,status) VALUES($1,$2,2028,'Synthetic integration event','2028-06-01','published') RETURNING id::text`, [slug, `Synthetic ${run}`]);
    eventId = event.rows[0].id;
    const organizer = await makeUser("organizer", "organizer");
    const participant = await makeUser("participant", "participant");
    const instructor = await makeUser("instructor", "instructor");
    const solo = await makeUser("solo", "participant");
    const otherTeamMember = await makeUser("other-team", "participant");
    await pool.query("INSERT INTO event_teams(event_id,generation,name,created_by) VALUES($1::bigint,1,'Synthetic team',$2) RETURNING id::text", [eventId, organizer.userId]).then((result) => { teamId = result.rows[0].id; });
    await pool.query("INSERT INTO event_team_memberships(event_id,team_id,user_id,role_type) VALUES($1::bigint,$2::bigint,$3,'programmer')", [eventId, teamId, participant.userId]);
    const otherTeamId = (await pool.query("INSERT INTO event_teams(event_id,generation,name,created_by) VALUES($1::bigint,1,'Other synthetic team',$2) RETURNING id::text", [eventId, organizer.userId])).rows[0].id;
    await pool.query("INSERT INTO event_team_memberships(event_id,team_id,user_id,role_type) VALUES($1::bigint,$2::bigint,$3,'designer')", [eventId, otherTeamId, otherTeamMember.userId]);
    await pool.query("INSERT INTO event_jam_settings(event_id,starts_at,ends_at) VALUES($1::bigint,clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour')", [eventId]);
    const beforeExtension = (await pool.query("SELECT ends_at::text AS ends_at FROM event_jam_settings WHERE event_id=$1::bigint", [eventId])).rows[0].ends_at;
    const extendedLocal = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
    await services.jam.extendJam(organizer, slug, { endsAt: extendedLocal, reason: "synthetic extension boundary check" });
    const afterExtension = await pool.query("SELECT ends_at> $2::timestamptz AS later,count(*) OVER()::int AS history_count FROM event_jam_settings s JOIN event_jam_extension_history h ON h.event_id=s.event_id WHERE s.event_id=$1::bigint", [eventId, beforeExtension]);
    assert.equal(afterExtension.rows[0].later, true);
    assert.equal(afterExtension.rows[0].history_count, 1);

    await assert.rejects(() => services.games.getTeamGame(instructor, slug), (error) => error.code === "FORBIDDEN");
    await assert.rejects(() => services.games.getTeamGame(solo, slug), (error) => error.code === "NOT_FOUND");
    await assert.rejects(() => services.games.getTeamGame({ ...participant, eventMemberships: [] }, slug), (error) => error.code === "NOT_FOUND");

    const current = await services.games.getTeamGame(participant, slug);
    assert.equal(current.versions.length, 0);
    const archive = smallZip({ "index.html": "<!doctype html><p id='ready'>synthetic small test</p><script type='module' src='game.js'></script>", "game.js": "window.__moduleReady=true;" });
    const upload = await services.games.uploadTeamGameFile(participant, slug, requestForBytes(archive));
    uploadedFileId = upload.id;
    assert.equal(upload.scanStatus, "clean");
    await services.games.saveTeamGameDraft(participant, slug, {
      title: "Synthetic Lantern", shortDescription: "Short synthetic description", description: "A harmless integration game.", genre: "Puzzle", engine: "HTML5",
      technologies: ["JavaScript"], instructions: "Use the arrow keys.", memberTasks: [{ userId: participant.userId, task: "Build the canvas scene." }],
      html5FileId: upload.id, coverFileId: null, screenshotFileIds: [], videoUrl: "", githubUrl: "https://github.com/synthetic/game-jam", downloadUrl: "",
    });
    const [first, repeated] = await Promise.all([
      services.games.submitTeamGame(participant, slug, "same-request-key-001"),
      services.games.submitTeamGame(participant, slug, "same-request-key-001"),
    ]);
    versionId = first.id;
    assert.equal(first.versionNumber, 1);
    assert.equal(repeated.id, first.id);
    assert.equal(repeated.repeated, true);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM event_game_versions WHERE game_id=(SELECT id FROM event_games WHERE event_id=$1::bigint)", [eventId])).rows[0].count, 1);
    gameId = (await pool.query("SELECT id::text FROM event_games WHERE event_id=$1::bigint", [eventId])).rows[0].id;
    await assert.rejects(() => services.games.createTeamGamePreview(otherTeamMember, slug, versionId), (error) => error.code === "FORBIDDEN");
    await services.games.saveTeamGameDraft(participant, slug, {
      title: "Synthetic Lantern v2", shortDescription: "A revised synthetic description", description: "The previous version remains in history.", genre: "Puzzle", engine: "HTML5",
      technologies: ["JavaScript"], instructions: "Use the arrow keys.", memberTasks: [{ userId: participant.userId, task: "Tune the puzzle." }],
      html5FileId: upload.id, coverFileId: null, screenshotFileIds: [], videoUrl: "", githubUrl: "https://github.com/synthetic/game-jam", downloadUrl: "",
    });
    const second = await services.games.submitTeamGame(participant, slug, "second-version-key-002");
    assert.equal(second.versionNumber, 2);
    const secondVersionId = second.id;
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM event_game_version_files WHERE file_id=$1::uuid", [uploadedFileId])).rows[0].count, 2, "an immutable uploaded file can be referenced by both versions");

    const preview = await services.games.createTeamGamePreview(participant, slug, versionId);
    const privateMode = `p_${preview.token}`;
    const privateRequest = new Request(`http://127.0.0.1:3000/api/game-content/${versionId}/${privateMode}/index.html`, { headers: { origin: "null", cookie: "better-auth.session_token=not-used" } });
    const privateResponse = await services.contentRoute.GET(privateRequest, { params: Promise.resolve({ versionId, resource: [privateMode, "index.html"] }) });
    assert.equal(privateResponse.status, 200);
    assert.match(privateResponse.headers.get("content-security-policy"), /sandbox allow-scripts allow-pointer-lock/);
    assert.equal(privateResponse.headers.get("x-content-type-options"), "nosniff");
    assert.equal(privateResponse.headers.get("referrer-policy"), "no-referrer");
    assert.equal(privateResponse.headers.get("access-control-allow-origin"), "*");
    assert.equal(privateResponse.headers.get("set-cookie"), null);
    assert.match(await privateResponse.text(), /synthetic small test/);
    const wrongVersion = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${secondVersionId}/${privateMode}/index.html`), { params: Promise.resolve({ versionId: secondVersionId, resource: [privateMode, "index.html"] }) });
    assert.equal(wrongVersion.status, 404, "signed private access is bound to a single version");
    const unsigned = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${versionId}/public/index.html`), { params: Promise.resolve({ versionId, resource: ["public", "index.html"] }) });
    assert.equal(unsigned.status, 404, "unpublished version must not open without a signed private URL");

    const traversal = smallZip({ "index.html": "<p>ok</p>", "../outside.js": "not allowed" });
    await assert.rejects(() => services.games.uploadTeamGameFile(participant, slug, requestForBytes(traversal, "html5_zip", "traversal.zip")), /güvenli olmayan yol|ZIP/i);
    const duplicate = smallZip({ "index.html": "<p>ok</p>", "A.js": "one", "a.js": "two" });
    await assert.rejects(() => services.games.uploadTeamGameFile(participant, slug, requestForBytes(duplicate, "html5_zip", "duplicate.zip")), /yinelenen dosya yolu/);
    const noIndex = smallZip({ "game.js": "window.x=1" });
    await assert.rejects(() => services.games.uploadTeamGameFile(participant, slug, requestForBytes(noIndex, "html5_zip", "no-index.zip")), /index.html/);
    const wrongSignature = await services.games.uploadTeamGameFile.bind(services.games, participant, slug, requestForBytes(Buffer.from("not an image"), "cover", "bad.png"));
    await assert.rejects(wrongSignature, /PNG, JPEG veya WebP/);

    const off = process.env.GAME_SCANNER_ADAPTER;
    delete process.env.GAME_SCANNER_ADAPTER;
    const beforeClosedScan = await pool.query("SELECT count(*)::int AS count FROM event_game_files WHERE game_id=$1::bigint", [gameId]);
    await assert.rejects(() => services.games.uploadTeamGameFile(participant, slug, requestForBytes(archive, "html5_zip", "scanner-off.zip")), /tarayıcısı etkin değil/);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM event_game_files WHERE game_id=$1::bigint", [gameId])).rows[0].count, beforeClosedScan.rows[0].count);
    process.env.GAME_SCANNER_ADAPTER = off;

    await assert.rejects(
      () => services.gameFiles.writeUploadStream(requestForStream(rawStream(201 * 1024 * 1024), "download_zip", "over-limit.zip"), "download_zip"),
      (error) => error.code === "PAYLOAD_TOO_LARGE",
    );
    assert.equal((await readdir(process.env.GAME_STORAGE_DIR)).some((name) => name.endsWith(".part")), false, "oversized upload removes its partial file");

    const largeBytes = 190 * 1024 * 1024;
    let peak = process.memoryUsage().rss;
    const monitor = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 10);
    const memoryBefore = process.memoryUsage().rss;
    const bigUpload = await services.games.uploadTeamGameFile(participant, slug, requestForStream(largeZipStream(largeBytes), "html5_zip", "synthetic-190mb.zip"));
    clearInterval(monitor);
    const memoryAfter = process.memoryUsage().rss;
    const memoryDelta = Math.max(peak, memoryAfter) - memoryBefore;
    demoPath = (await pool.query("SELECT storage_relative_path FROM event_game_files WHERE id=$1::uuid", [bigUpload.id])).rows[0].storage_relative_path;
    console.info(`G03 190 MB synthetic ZIP: RSS before=${Math.round(memoryBefore / 1024 / 1024)} MB peak=${Math.round(peak / 1024 / 1024)} MB after=${Math.round(memoryAfter / 1024 / 1024)} MB delta=${Math.round(memoryDelta / 1024 / 1024)} MB`);
    assert.ok(memoryDelta < largeBytes, `streaming RSS growth ${Math.round(memoryDelta / 1024 / 1024)} MB should be below the 190 MB file size`);
    await services.games.removeDraftFile(participant, slug, bigUpload.id);
    demoPath = "";

    const beforeRace = Number((await pool.query("SELECT count(*)::int AS count FROM event_game_files WHERE game_id=$1::bigint", [gameId])).rows[0].count);
    const raceBytes = smallZip({ "index.html": "<!doctype html><p>late upload</p>" });
    let delivered = false;
    const raceBody = new ReadableStream({
      async pull(controller) {
        if (!delivered) { delivered = true; controller.enqueue(raceBytes.subarray(0, 4)); return; }
        await pool.query("UPDATE event_jam_settings SET ends_at=clock_timestamp()-interval '1 millisecond' WHERE event_id=$1::bigint", [eventId]);
        controller.enqueue(raceBytes.subarray(4)); controller.close();
      },
    });
    await assert.rejects(() => services.games.uploadTeamGameFile(participant, slug, requestForStream(Readable.fromWeb(raceBody), "html5_zip", "finish-after-deadline.zip")), /Yükleme tamamlandıktan sonra yarışma süresi doldu/);
    assert.equal(Number((await pool.query("SELECT count(*)::int AS count FROM event_game_files WHERE game_id=$1::bigint", [gameId])).rows[0].count), beforeRace, "late completed file leaves no row");
    await pool.query("UPDATE event_jam_settings SET ends_at=clock_timestamp() WHERE event_id=$1::bigint", [eventId]);
    assert.equal((await pool.query("SELECT ends_at<=clock_timestamp() AS closed FROM event_jam_settings WHERE event_id=$1::bigint", [eventId])).rows[0].closed, true, "database-clock equality is closed");
    await assert.rejects(() => services.games.submitTeamGame(participant, slug, "new-after-deadline-key-01"), /Teslim yalnız yarışma başladıktan/);
    assert.equal(Number((await pool.query("SELECT count(*)::int AS count FROM event_game_versions WHERE game_id=$1::bigint", [gameId])).rows[0].count), 2);

    await services.games.pinJuryVersions(organizer, slug);
    const pinned = (await pool.query("SELECT pinned_version_id::text AS id FROM event_games WHERE id=$1::bigint", [gameId])).rows[0].id;
    assert.equal(pinned, secondVersionId);
    await services.games.publishGameVersion(organizer, slug, gameId, secondVersionId);
    const publicGame = await services.games.getPublishedGame((await pool.query("SELECT slug FROM event_games WHERE id=$1::bigint", [gameId])).rows[0].slug);
    assert.equal(publicGame.title, "Synthetic Lantern v2");
    assert.equal("versionId" in publicGame, false);
    assert.equal("gameId" in publicGame, false);
    assert.equal(JSON.stringify(publicGame).includes(participant.userId), false);
    assert.equal(JSON.stringify(publicGame).includes(participant.email), false);
    const publicSlug = (await pool.query("SELECT slug FROM event_games WHERE id=$1::bigint", [gameId])).rows[0].slug;
    const publicReference = `${publicSlug}.v2`;
    const publicResponse = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${publicReference}/public/index.html`), { params: Promise.resolve({ versionId: publicReference, resource: ["public", "index.html"] }) });
    assert.equal(publicResponse.status, 200);
    assert.equal(publicResponse.headers.get("content-type"), "text/html; charset=utf-8");
    assert.match(publicResponse.headers.get("content-security-policy"), /frame-ancestors 'self'/);
    assert.match(await publicResponse.text(), /synthetic small test/);
    const standalone = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${publicReference}/public/index.html`, { headers: { "sec-fetch-dest": "document", host: "127.0.0.1:3000" } }), { params: Promise.resolve({ versionId: publicReference, resource: ["public", "index.html"] }) });
    const standaloneHtml = await standalone.text();
    assert.equal(standalone.status, 200);
    assert.match(standaloneHtml, /<iframe[^>]+sandbox="allow-scripts allow-pointer-lock"/);
    assert.doesNotMatch(standaloneHtml, /synthetic small test/, "server wrapper does not embed uploaded HTML");
    assert.match(standalone.headers.get("content-security-policy"), /frame-src/);
    assert.equal(standalone.headers.get("set-cookie"), null);
    const publishedIds = await pool.query("SELECT count(*)::int AS count FROM email_outbox WHERE event_id=$1::bigint AND message_type='game_published'", [eventId]);
    assert.equal(publishedIds.rows[0].count, 1);
    await services.games.publishGameVersion(organizer, slug, gameId, secondVersionId, "Sentetik yayın kontrolü", true);
    assert.equal(await services.games.getPublishedGame(publicSlug), null);
    const unpublishedPublic = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${publicReference}/public/index.html`), { params: Promise.resolve({ versionId: publicReference, resource: ["public", "index.html"] }) });
    assert.equal(unpublishedPublic.status, 404);
    assert.match(unpublishedPublic.headers.get("content-security-policy"), /sandbox allow-scripts allow-pointer-lock/);
    assert.equal(unpublishedPublic.headers.get("x-content-type-options"), "nosniff");
    assert.equal(unpublishedPublic.headers.get("set-cookie"), null);
    const privateAfterUnpublish = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${versionId}/${privateMode}/index.html`), { params: Promise.resolve({ versionId, resource: [privateMode, "index.html"] }) });
    assert.equal(privateAfterUnpublish.status, 200, "active team member retains signed private preview access");

    const nullOrigin = await services.teamGameRoute.PUT(new Request("http://127.0.0.1:3000/api/events/synthetic/game", { method: "PUT", headers: { origin: "null", "content-type": "application/json" }, body: "{}" }), { params: Promise.resolve({ slug }) });
    assert.equal(nullOrigin.status, 403);
    const authNullOrigin = await services.authRoute.POST(new Request("http://127.0.0.1:3000/api/auth/sign-up/email", { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: JSON.stringify({ name: "synthetic", email: `null-origin-${run}@synthetic.invalid`, password: "synthetic-password-32-chars" }) }));
    assert.equal(authNullOrigin.status, 403);
    const tokenNullOrigin = await services.tokenRoute.POST(new Request("http://127.0.0.1:3000/api/auth/tokens", { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: JSON.stringify({ mode: "consume", purpose: "password_reset", token: "synthetic", newPassword: "synthetic-password-32-chars" }) }));
    assert.equal(tokenNullOrigin.status, 403);

    const outbox = await pool.query("SELECT message_type,count(*)::int AS count FROM email_outbox WHERE event_id=$1::bigint AND message_type IN ('game_published','game_unpublished') GROUP BY message_type ORDER BY message_type", [eventId]);
    assert.deepEqual(outbox.rows.map((row) => [row.message_type, row.count]), [["game_published", 1], ["game_unpublished", 1]]);
    await pool.query("UPDATE event_team_memberships SET active=false,ended_at=clock_timestamp(),ended_by=$3,end_reason='synthetic access revocation' WHERE event_id=$1::bigint AND team_id=$2::bigint AND user_id=$4", [eventId, teamId, organizer.userId, participant.userId]);
    await pool.query("UPDATE event_memberships SET status='revoked',revoked_at=clock_timestamp() WHERE event_id=$1::bigint AND user_id=$2 AND role_code='participant'", [eventId, participant.userId]);
    const removedMember = await services.contentRoute.GET(new Request(`http://127.0.0.1:3000/api/game-content/${versionId}/${privateMode}/index.html`), { params: Promise.resolve({ versionId, resource: [privateMode, "index.html"] }) });
    assert.equal(removedMember.status, 404, "team departure revokes private file access on the next request");
    assert.equal(await services.games.createTeamGamePreview(participant, slug, secondVersionId).then(() => "allowed", (error) => error.code), "FORBIDDEN");
    assert.ok((await readdir(process.env.GAME_STORAGE_DIR)).some((name) => !storageFilesBefore.has(name)), "submitted version file stays in private storage");
  } finally {
    if (demoPath) await services.games.removeStoredGame(demoPath).catch(() => undefined);
    await pool.end();
    await services.closePool().catch(() => undefined);
  }
});
