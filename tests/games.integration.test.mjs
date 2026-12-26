import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { readdir, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { crc32, createDeflateRaw, deflateRawSync, deflateSync } from "node:zlib";
import { Pool } from "pg";

const root = fileURLToPath(new URL("../", import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, "DATABASE_URL must point to the temporary G03 integration database");
assert.ok(process.env.GAME_STORAGE_DIR, "GAME_STORAGE_DIR must be outside the repository");
assert.ok(process.env.PRIVATE_DOCUMENT_STORAGE_DIR, "PRIVATE_DOCUMENT_STORAGE_DIR must be outside the repository");
assert.ok(process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32, "synthetic BETTER_AUTH_SECRET is required");
process.env.NODE_ENV = "test";
process.env.GAME_SCANNER_ADAPTER = "synthetic_dev";

function deflatedZip(files, options = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [filename, rawValue] of Object.entries(files)) {
    const meta = options.entryMeta?.[filename] ?? {};
    const name = Buffer.from(filename, "utf8");
    const raw = Buffer.isBuffer(rawValue) ? rawValue : Buffer.from(rawValue, "utf8");
    const method = meta.store ? 0 : 8;
    const payload = meta.store ? raw : deflateRawSync(raw);
    const flags = meta.encrypted ? 0x0001 : 0;
    const checksum = crc32(raw);
    const declaredUncompressed = meta.declaredUncompressed ?? raw.length;
    const externalAttrs = meta.symlink ? ((0o120777 << 16) >>> 0) : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(declaredUncompressed, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(declaredUncompressed, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(externalAttrs, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + payload.length;
  }
  const localBytes = Buffer.concat(locals);
  const centralBytes = Buffer.concat(centrals);
  const count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(localBytes.length, 16);
  return Buffer.concat([localBytes, centralBytes, end]);
}

async function makeBombZip(entryName, expandedBytes) {
  const oneMb = Buffer.alloc(1024 * 1024);
  const compChunks = [];
  const deflater = createDeflateRaw({ level: 9 });
  let checksum = 0;
  deflater.on("data", (chunk) => compChunks.push(chunk));
  const finished = new Promise((resolve, reject) => {
    deflater.once("end", resolve);
    deflater.once("error", reject);
  });
  for (let left = expandedBytes; left > 0; left -= oneMb.length) {
    const slice = oneMb.subarray(0, Math.min(left, oneMb.length));
    checksum = crc32(slice, checksum);
    if (!deflater.write(slice)) await new Promise((resolve) => deflater.once("drain", resolve));
  }
  deflater.end();
  await finished;
  const compressed = Buffer.concat(compChunks);
  const name = Buffer.from(entryName, "utf8");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(expandedBytes, 22);
  local.writeUInt16LE(name.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(expandedBytes, 24);
  central.writeUInt16LE(name.length, 28);

  const directory = Buffer.concat([central, name]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(30 + name.length + compressed.length, 16);
  return Buffer.concat([local, name, compressed, directory, end]);
}

function makeTinyPng() {
  const width = 4;
  const height = 4;
  const raw = Buffer.alloc(height * (1 + width * 4));
  const chunk = (type, data) => {
    const tag = Buffer.from(type, "ascii");
    const body = Buffer.concat([tag, data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function requestForBytes(bytes, kind = "html5_zip", name = "synthetic.zip", signal) {
  return new Request("http://127.0.0.1:3000/upload", {
    method: "POST",
    headers: {
      "x-game-file-kind": kind,
      "x-original-name": encodeURIComponent(name),
      "content-length": String(bytes.length + 111),
    },
    body: bytes,
    signal,
  });
}

function largeZipParts(size) {
  const zeros = Buffer.alloc(1024 * 1024);
  let checksum = 0;
  for (let left = size; left > 0; left -= zeros.length) {
    checksum = crc32(zeros.subarray(0, Math.min(left, zeros.length)), checksum);
  }
  const name = Buffer.from("index.html");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(size, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(size, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(name.length, 28);

  const directory = Buffer.concat([central, name]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(30 + name.length + size, 16);
  return { zeros, local: Buffer.concat([local, name]), directory, end };
}

async function* largeZipStream(size) {
  const parts = largeZipParts(size);
  yield parts.local;
  for (let left = size; left > 0; left -= parts.zeros.length) {
    yield parts.zeros.subarray(0, Math.min(left, parts.zeros.length));
  }
  yield parts.directory;
  yield parts.end;
}

async function* rawStream(size) {
  const bytes = Buffer.alloc(1024 * 1024);
  for (let left = size; left > 0; left -= bytes.length) {
    yield bytes.subarray(0, Math.min(left, bytes.length));
  }
}

function requestForStream(stream, kind = "html5_zip", name = "synthetic-large.zip", signal) {
  return new Request("http://127.0.0.1:3000/upload", {
    method: "POST",
    headers: { "x-game-file-kind": kind, "x-original-name": encodeURIComponent(name) },
    body: Readable.toWeb(Readable.from(stream)),
    duplex: "half",
    signal,
  });
}

function forgePreviewToken(userId, versionId, expiresAt) {
  const key = createHmac("sha256", process.env.BETTER_AUTH_SECRET).update("game-preview-purpose-v1").digest();
  const payload = Buffer.from(JSON.stringify({ userId, versionId, expiresAt })).toString("base64url");
  const sig = createHmac("sha256", key).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function loadServices() {
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const swc = require("next/dist/build/swc");
  const resolve = Module._resolveFilename;
  const previous = Module._extensions[".ts"];
  try {
    Module._resolveFilename = function (specifier, ...args) {
      return resolve.call(this, specifier.startsWith("@/") ? join(root, "src", specifier.slice(2)) : specifier, ...args);
    };
    Module._extensions[".ts"] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, "utf8"), {
        jsc: { parser: { syntax: "typescript" }, target: "es2022" },
        module: { type: "commonjs" },
      });
      module._compile(code, filename);
    };
    return {
      games: require(join(root, "src/lib/games/game-service.ts")),
      jam: require(join(root, "src/lib/jam/jam-service.ts")),
      gameFiles: require(join(root, "src/lib/games/game-files.ts")),
      gameZip: require(join(root, "src/lib/games/game-zip.ts")),
      contentRoute: require(join(root, "src/app/api/game-content/[versionId]/[...resource]/route.ts")),
      teamGameRoute: require(join(root, "src/app/api/events/[slug]/game/route.ts")),
      teamFilesRoute: require(join(root, "src/app/api/events/[slug]/game/files/route.ts")),
      teamDraftMediaRoute: require(join(root, "src/app/api/events/[slug]/game/files/[fileId]/route.ts")),
      organizerGamesRoute: require(join(root, "src/app/api/organizer/events/[slug]/games/route.ts")),
      authRoute: require(join(root, "src/app/api/auth/[...all]/route.ts")),
      tokenRoute: require(join(root, "src/app/api/auth/tokens/route.ts")),
      closePool: () => require(join(root, "src/lib/db/pool.ts")).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions[".ts"] = previous;
    else delete Module._extensions[".ts"];
  }
}

const sharedServices = loadServices();
const sharedPool = new Pool({ connectionString, max: 12 });
test.after(async () => {
  await sharedPool.end().catch(() => undefined);
  await sharedServices.closePool().catch(() => undefined);
});

async function createFixture(pool, prefix) {
  const run = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const event = await pool.query(
    `INSERT INTO events(slug, name, event_year, description, event_date, status)
     VALUES($1, $2, 2028, 'Synthetic integration event', '2028-06-01', 'published')
     RETURNING id::text`,
    [run, `Synthetic ${run}`],
  );
  const eventId = event.rows[0].id;
  const otherEvent = await pool.query(
    `INSERT INTO events(slug, name, event_year, description, event_date, status)
     VALUES($1, $2, 2029, 'Other synthetic event', '2029-06-01', 'published')
     RETURNING id::text`,
    [`other-${run}`, `Other ${run}`],
  );
  const otherEventId = otherEvent.rows[0].id;

  const users = [];
  async function makeUser(label, role, targetEventId = eventId, targetSlug = run) {
    const userId = `${label}-${run}`;
    const email = `${label}.${run}@synthetic.invalid`;
    users.push(userId);
    await pool.query(
      'INSERT INTO "user"("id", "name", "email", "emailVerified") VALUES($1, $2, $3, true)',
      [userId, `Synthetic ${label}`, email],
    );
    await pool.query(
      "INSERT INTO user_profiles(user_id, display_name, account_status) VALUES($1, $2, 'active')",
      [userId, `Synthetic ${label}`],
    );
    await pool.query(
      "INSERT INTO event_memberships(event_id, user_id, role_code, assigned_by) VALUES($1::bigint, $2, $3, $4)",
      [targetEventId, userId, role, users[0]],
    );
    return {
      userId,
      email,
      name: `Synthetic ${label}`,
      displayName: `Synthetic ${label}`,
      accountStatus: "active",
      sessionId: `session-${userId}`,
      globalRoles: [],
      eventMemberships: [
        {
          id: `${targetEventId}-${userId}-${role}`,
          eventId: targetEventId,
          eventSlug: targetSlug,
          eventName: `Synthetic ${targetSlug}`,
          roleCode: role,
          status: "active",
        },
      ],
    };
  }

  const organizer = await makeUser("organizer", "organizer");
  const participant = await makeUser("participant", "participant");
  const participantB = await makeUser("participant-b", "participant");
  const solo = await makeUser("solo", "participant");
  const otherTeamMember = await makeUser("other-team", "participant");
  const instructor = await makeUser("instructor", "instructor");
  const jury = await makeUser("jury", "jury");
  const otherEventOrganizer = await makeUser("other-org", "organizer", otherEventId, `other-${run}`);

  const teamId = (
    await pool.query(
      "INSERT INTO event_teams(event_id, generation, name, created_by) VALUES($1::bigint, 1, 'Synthetic team A', $2) RETURNING id::text",
      [eventId, organizer.userId],
    )
  ).rows[0].id;
  await pool.query(
    "INSERT INTO event_team_memberships(event_id, team_id, user_id, role_type) VALUES($1::bigint, $2::bigint, $3, 'programmer'), ($1::bigint, $2::bigint, $4, 'designer')",
    [eventId, teamId, participant.userId, participantB.userId],
  );
  const otherTeamId = (
    await pool.query(
      "INSERT INTO event_teams(event_id, generation, name, created_by) VALUES($1::bigint, 1, 'Synthetic team B', $2) RETURNING id::text",
      [eventId, organizer.userId],
    )
  ).rows[0].id;
  await pool.query(
    "INSERT INTO event_team_memberships(event_id, team_id, user_id, role_type) VALUES($1::bigint, $2::bigint, $3, 'designer')",
    [eventId, otherTeamId, otherTeamMember.userId],
  );
  await pool.query(
    "INSERT INTO event_jam_settings(event_id, starts_at, ends_at) VALUES($1::bigint, clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 hour')",
    [eventId],
  );

  return {
    slug: run,
    eventId,
    otherEventId,
    otherEventSlug: `other-${run}`,
    teamId,
    otherTeamId,
    organizer,
    participant,
    participantB,
    solo,
    otherTeamMember,
    instructor,
    jury,
    otherEventOrganizer,
  };
}

async function readStreamWithTimeout(webStream, timeoutMs = 4000) {
  const reader = webStream.getReader();
  const readAll = (async () => {
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  })();
  return Promise.race([
    readAll,
    new Promise((_, reject) => setTimeout(() => reject(new Error("STREAM_TIMEOUT")), timeoutMs)),
  ]);
}

test("G03 ZIP formats: deflated stream, engine assets, macOS metadata ignore, .br/.gz/.php rejection", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  const tempFiles = [];
  const writeTempZip = async (label, buffer) => {
    const target = join(process.env.GAME_STORAGE_DIR, `unit-${label}-${Date.now()}.zip`);
    tempFiles.push(target);
    await writeFile(target, buffer);
    return target;
  };
  try {
    const fx = await createFixture(pool, "zipfmt");
    const gameZipBytes = deflatedZip({
      "my-game/index.html": "<!doctype html><p>deflated game ready</p>",
      "my-game/game.pck": "godot-pck-bytes",
      "my-game/Build/app.data": "unity-data-bytes",
      "my-game/assets/mesh.bin": "bin-bytes",
      "my-game/assets/model.unityweb": "unityweb-bytes",
      "my-game/assets/scene.glb": "glb",
      "my-game/assets/scene.gltf": "{}",
      "my-game/assets/sprites.atlas": "atlas",
      "my-game/assets/font.fnt": "fnt",
      "my-game/assets/table.csv": "a,b",
      "my-game/site.webmanifest": "{}",
      "my-game/audio/track.flac": "flac",
      "my-game/audio/sfx.aac": "aac",
      "my-game/img/bg.avif": "avif",
      "__MACOSX/._index.html": "appledouble",
      "my-game/__MACOSX/._game.pck": "appledouble-nested",
      "my-game/.DS_Store": "ds-store",
      "my-game/Thumbs.db": "thumbs",
    });

    const upload = await services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(gameZipBytes, "html5_zip", "engine.zip"));
    assert.equal(upload.scanStatus, "clean");

    const storedEntries = (
      await pool.query("SELECT asset_path FROM event_game_zip_entries WHERE file_id = $1::uuid ORDER BY asset_path", [upload.id])
    ).rows.map((row) => row.asset_path);
    assert.ok(storedEntries.includes("my-game/index.html"));
    assert.ok(storedEntries.includes("my-game/game.pck"));
    assert.ok(storedEntries.includes("my-game/Build/app.data"));
    assert.equal(storedEntries.some((p) => p.includes("__MACOSX") || p.includes(".DS_Store") || p.includes("Thumbs.db")), false);

    assert.equal(services.gameZip.gameContentType("game.pck"), "application/octet-stream");
    assert.equal(services.gameZip.gameContentType("app.data"), "application/octet-stream");
    assert.equal(services.gameZip.gameContentType("model.unityweb"), "application/octet-stream");
    assert.equal(services.gameZip.gameContentType("scene.glb"), "model/gltf-binary");
    assert.equal(services.gameZip.gameContentType("site.webmanifest"), "application/manifest+json");
    assert.equal(services.gameZip.gameContentType("table.csv"), "text/csv; charset=utf-8");

    await services.games.saveTeamGameDraft(fx.participant, fx.slug, {
      title: "Engine Game",
      html5FileId: upload.id,
      githubUrl: "https://github.com/synthetic/engine-game",
    });
    const version = await services.games.submitTeamGame(fx.participant, fx.slug, "deflate-test-key-0001");
    const preview = await services.games.createTeamGamePreview(fx.participant, fx.slug, version.id);
    const mode = `p_${preview.token}`;
    const res = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${version.id}/${mode}/my-game/index.html`),
      { params: Promise.resolve({ versionId: version.id, resource: [mode, "my-game", "index.html"] }) },
    );
    assert.equal(res.status, 200);
    const body = (await readStreamWithTimeout(res.body)).toString("utf8");
    assert.match(body, /deflated game ready/);

    const ignoredRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${version.id}/${mode}/my-game/.DS_Store`),
      { params: Promise.resolve({ versionId: version.id, resource: [mode, "my-game", ".DS_Store"] }) },
    );
    assert.equal(ignoredRes.status, 404);

    for (const bad of ["Build/game.wasm.br", "Build/game.data.gz"]) {
      const z = deflatedZip({ "index.html": "<p>ok</p>", [bad]: "compressed" });
      await assert.rejects(
        () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(z, "html5_zip", "unity-compressed.zip")),
        /Unity'de sıkıştırmayı kapatıp yeniden dışa aktarın/,
      );
    }

    const phpZip = deflatedZip({ "index.html": "<p>ok</p>", "shell.php": "<?php echo 1; ?>" });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(phpZip, "html5_zip", "php.zip")),
      /izinli web oyunu/,
    );

    const traversal = deflatedZip({ "index.html": "<p>ok</p>", "../outside.js": "x" });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(traversal, "html5_zip", "traversal.zip")),
      /güvenli olmayan yol|ZIP/i,
    );

    const traversalInMac = deflatedZip({ "index.html": "<p>ok</p>", "__MACOSX/../evil.js": "x" });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(traversalInMac, "html5_zip", "mac-traversal.zip")),
      /güvenli olmayan yol|ZIP/i,
    );

    const dotSegment = deflatedZip({ "index.html": "<p>ok</p>", "foo/./bar.js": "x" });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(dotSegment, "html5_zip", "dot-segment.zip")),
      /güvenli olmayan yol/,
    );

    const duplicate = deflatedZip({ "index.html": "<p>ok</p>", "A.js": "1", "a.js": "2" });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(duplicate, "html5_zip", "dup.zip")),
      /yinelenen dosya yolu/,
    );

    const noIndex = deflatedZip({ "game.js": "1" });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(noIndex, "html5_zip", "noindex.zip")),
      /index\.html/,
    );

    const badImg = requestForBytes(Buffer.from("not an image"), "cover", "bad.png");
    await assert.rejects(() => services.games.uploadTeamGameFile(fx.participant, fx.slug, badImg), /PNG, JPEG veya WebP/);

    const directDeflated = await writeTempZip("direct", gameZipBytes);
    const { stream } = await services.gameZip.streamZipEntry(directDeflated, "my-game/game.pck");
    assert.equal((await readStreamWithTimeout(services.gameZip.nodeReadableToWeb(stream))).toString(), "godot-pck-bytes");
  } finally {
    for (const file of tempFiles) await unlink(file).catch(() => undefined);
  }
});

test("G03 ZIP security limits: symlink, encrypted, lying size, 600 MB bomb (413), 5000 files (413), abort, scanner", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  try {
    const fx = await createFixture(pool, "ziplim");
    const filesBefore = new Set(await readdir(process.env.GAME_STORAGE_DIR));

    const symlinkZip = deflatedZip(
      { "index.html": "<p>ok</p>", "link.js": "/etc/passwd" },
      { entryMeta: { "link.js": { symlink: true } } },
    );
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(symlinkZip, "html5_zip", "symlink.zip")),
      (err) => err.code === "VALIDATION_ERROR",
    );

    const macSymlinkZip = deflatedZip(
      { "index.html": "<p>ok</p>", ".DS_Store": "target" },
      { entryMeta: { ".DS_Store": { symlink: true } } },
    );
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(macSymlinkZip, "html5_zip", "mac-symlink.zip")),
      (err) => err.code === "VALIDATION_ERROR",
    );

    const encryptedZip = deflatedZip(
      { "index.html": "<p>ok</p>" },
      { entryMeta: { "index.html": { encrypted: true } } },
    );
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(encryptedZip, "html5_zip", "enc.zip")),
      (err) => err.code === "VALIDATION_ERROR",
    );

    const lyingSizeZip = deflatedZip(
      { "index.html": "0123456789".repeat(20) },
      { entryMeta: { "index.html": { declaredUncompressed: 10 } } },
    );
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(lyingSizeZip, "html5_zip", "lying.zip")),
      (err) => err.code === "VALIDATION_ERROR",
    );

    const bombZip = await makeBombZip("index.html", 600 * 1024 * 1024);
    assert.ok(bombZip.length < 2 * 1024 * 1024, "synthetic bomb ZIP should stay small on disk");
    await assert.rejects(
      () =>
        Promise.race([
          services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(bombZip, "html5_zip", "bomb.zip")),
          new Promise((_, reject) => setTimeout(() => reject(new Error("BOMB_HANG")), 4000)),
        ]),
      (err) => err.code === "PAYLOAD_TOO_LARGE",
    );

    const macBombZip = await makeBombZip("__MACOSX/._bomb", 600 * 1024 * 1024);
    await assert.rejects(
      () =>
        Promise.race([
          services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(macBombZip, "html5_zip", "mac-bomb.zip")),
          new Promise((_, reject) => setTimeout(() => reject(new Error("MAC_BOMB_HANG")), 4000)),
        ]),
      (err) => err.code === "PAYLOAD_TOO_LARGE",
    );

    const manyFiles = { "index.html": "<p>ok</p>" };
    for (let i = 0; i < 5001; i += 1) manyFiles[`f${i}.txt`] = "x";
    const manyZip = deflatedZip(manyFiles, { entryMeta: Object.fromEntries(Object.keys(manyFiles).map((k) => [k, { store: true }])) });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(manyZip, "html5_zip", "many.zip")),
      (err) => err.code === "PAYLOAD_TOO_LARGE",
    );

    await assert.rejects(
      () => services.gameFiles.writeUploadStream(requestForStream(rawStream(201 * 1024 * 1024), "download_zip", "over.zip"), "download_zip"),
      (err) => err.code === "PAYLOAD_TOO_LARGE",
    );

    const abortController = new AbortController();
    const abortStream = new ReadableStream({
      pull(controller) {
        controller.enqueue(Buffer.from("PK\x03\x04"));
        abortController.abort();
      },
    });
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForStream(Readable.fromWeb(abortStream), "html5_zip", "abort.zip", abortController.signal)),
      (err) => err.code === "CONFLICT",
    );

    const rejectZip = deflatedZip(
      { "index.html": "SYNTHETIC-GAME-SCAN-REJECT" },
      { entryMeta: { "index.html": { store: true } } },
    );
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(rejectZip, "html5_zip", "reject.zip")),
      /reddetti/,
    );

    const errorZip = deflatedZip(
      { "index.html": "SYNTHETIC-GAME-SCAN-ERROR" },
      { entryMeta: { "index.html": { store: true } } },
    );
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(errorZip, "html5_zip", "error.zip")),
      /hata sonucu/,
    );

    const savedAdapter = process.env.GAME_SCANNER_ADAPTER;
    delete process.env.GAME_SCANNER_ADAPTER;
    try {
      await assert.rejects(
        () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(deflatedZip({ "index.html": "<p>ok</p>" }), "html5_zip", "off.zip")),
        /tarayıcısı etkin değil/,
      );
    } finally {
      process.env.GAME_SCANNER_ADAPTER = savedAdapter;
    }

    const filesAfter = await readdir(process.env.GAME_STORAGE_DIR);
    assert.deepEqual(filesAfter.filter((name) => !filesBefore.has(name)), [], "failed/rejected/aborted uploads must leave no files behind");
    assert.equal((await pool.query("SELECT count(*)::int AS c FROM event_game_files WHERE event_id = $1::bigint", [fx.eventId])).rows[0].c, 0);
  } finally {
    /* shared pool closed in test.after */
  }
});

test("G03 AC-13 deadlines, slug permanence, concurrent submissions, and submit/pin race", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  let uploadedFilePath = "";
  try {
    const fx = await createFixture(pool, "ac13");
    const beforeExtension = (await pool.query("SELECT ends_at::text FROM event_jam_settings WHERE event_id = $1::bigint", [fx.eventId])).rows[0].ends_at;
    const extendedLocal = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 16);
    await services.jam.extendJam(fx.organizer, fx.slug, { endsAt: extendedLocal, reason: "synthetic extension" });
    const extended = await pool.query("SELECT ends_at > $2::timestamptz AS later FROM event_jam_settings WHERE event_id = $1::bigint", [fx.eventId, beforeExtension]);
    assert.equal(extended.rows[0].later, true);

    const archive = deflatedZip({ "index.html": "<!doctype html><p>v1</p>" });
    const upload = await services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(archive, "html5_zip", "game.zip"));
    uploadedFilePath = (await pool.query("SELECT storage_relative_path FROM event_game_files WHERE id = $1::uuid", [upload.id])).rows[0].storage_relative_path;

    const saved1 = await services.games.saveTeamGameDraft(fx.participant, fx.slug, {
      title: "Fenerli Kuş",
      shortDescription: "Türkçe başlıklı oyun",
      technologies: ["Godot", "Blender"],
      html5FileId: upload.id,
      githubUrl: "https://github.com/synthetic/fenerli-kus",
    });
    assert.match(saved1.slug, /^fenerli-kus-[a-f0-9]{8}$/, "slug must derive from title + random hex without team ID");
    assert.equal(saved1.slug.includes(fx.teamId), false);

    const [first, dup] = await Promise.all([
      services.games.submitTeamGame(fx.participant, fx.slug, "same-request-key-001"),
      services.games.submitTeamGame(fx.participant, fx.slug, "same-request-key-001"),
    ]);
    assert.equal(first.versionNumber, 1);
    assert.equal(dup.id, first.id);
    assert.equal(dup.repeated, true);

    const [diffA, diffB] = await Promise.all([
      services.games.submitTeamGame(fx.participant, fx.slug, "diff-request-key-001"),
      services.games.submitTeamGame(fx.participant, fx.slug, "diff-request-key-002"),
    ]);
    assert.notEqual(diffA.id, diffB.id);
    assert.deepEqual([diffA.versionNumber, diffB.versionNumber].sort((a, b) => a - b), [2, 3]);

    const raceBytes = deflatedZip({ "index.html": "<!doctype html><p>late</p>" });
    async function* midExpiryChunks() {
      yield raceBytes.subarray(0, 4);
      await new Promise((resolve) => setTimeout(resolve, 40));
      await pool.query("UPDATE event_jam_settings SET ends_at = clock_timestamp() - interval '1 millisecond' WHERE event_id = $1::bigint", [fx.eventId]);
      yield raceBytes.subarray(4);
    }
    const beforeFiles = (await pool.query("SELECT count(*)::int AS c FROM event_game_files WHERE event_id = $1::bigint", [fx.eventId])).rows[0].c;
    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForStream(midExpiryChunks(), "download_zip", "late.zip")),
      /Yükleme tamamlandıktan sonra yarışma süresi doldu/,
    );
    assert.equal((await pool.query("SELECT count(*)::int AS c FROM event_game_files WHERE event_id = $1::bigint", [fx.eventId])).rows[0].c, beforeFiles);

    await assert.rejects(
      () => services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(raceBytes, "download_zip", "after-end.zip")),
      /Yarışma bitti; dosya yüklenemez/,
    );

    const gameId = (await pool.query("SELECT id::text FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint", [fx.eventId, fx.teamId])).rows[0].id;
    await pool.query("UPDATE event_jam_settings SET ends_at = clock_timestamp() WHERE event_id = $1::bigint", [fx.eventId]);
    const [submitRace, pinRace] = await Promise.allSettled([
      services.games.submitTeamGame(fx.participant, fx.slug, "race-submit-key-009"),
      services.games.pinJuryVersions(fx.organizer, fx.slug),
    ]);
    assert.equal(submitRace.status, "rejected");
    assert.equal(pinRace.status, "fulfilled");
    const pinnedAfter = (await pool.query("SELECT pinned_version_id::text FROM event_games WHERE id = $1::bigint", [gameId])).rows[0].pinned_version_id;
    assert.ok(pinnedAfter);

    const pub = await services.games.publishGameVersion(fx.organizer, fx.slug, gameId, pinnedAfter);
    assert.equal(pub.published, true);
    await services.games.publishGameVersion(fx.organizer, fx.slug, gameId, pinnedAfter, "Slug sabit kalmalı", true);
    await pool.query("UPDATE event_jam_settings SET ends_at = clock_timestamp() + interval '1 hour' WHERE event_id = $1::bigint", [fx.eventId]);
    const savedAfterUnpub = await services.games.saveTeamGameDraft(fx.participant, fx.slug, {
      title: "Tamamen Farklı Yeni Başlık",
      html5FileId: upload.id,
      githubUrl: "https://github.com/synthetic/fenerli-kus",
    });
    assert.equal(savedAfterUnpub.slug, saved1.slug, "slug must never change after first publication");
  } finally {
    if (uploadedFilePath) await services.games.removeStoredGame(uploadedFilePath).catch(() => undefined);
  }
});

test("G03 organizer jury pin rules and previous-generation teams", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  try {
    const fx = await createFixture(pool, "pin");
    await pool.query("UPDATE event_jam_settings SET ends_at = NULL WHERE event_id = $1::bigint", [fx.eventId]);
    await services.games.saveTeamGameDraft(fx.participant, fx.slug, { title: "Oyun 1", githubUrl: "https://github.com/synthetic/game-1" });
    const v1 = await services.games.submitTeamGame(fx.participant, fx.slug, "pin-v1-key-0001");
    await services.games.saveTeamGameDraft(fx.participant, fx.slug, { title: "Oyun 1 v2", githubUrl: "https://github.com/synthetic/game-1" });
    const v2 = await services.games.submitTeamGame(fx.participant, fx.slug, "pin-v2-key-0002");

    const openState = await services.games.getOrganizerGames(fx.organizer, fx.slug);
    assert.equal(openState.contest.ended, false, "unset ends_at must not be treated as ended");
    await assert.rejects(() => services.games.pinJuryVersions(fx.organizer, fx.slug), (err) => err.code === "CONFLICT");
    await assert.rejects(() => services.games.pinJuryVersions(fx.organizer, fx.slug, "erken", fx.teamId, v1.id), (err) => err.code === "CONFLICT");

    await pool.query("UPDATE event_jam_settings SET ends_at = clock_timestamp() + interval '1 hour' WHERE event_id = $1::bigint", [fx.eventId]);
    await assert.rejects(() => services.games.pinJuryVersions(fx.organizer, fx.slug), (err) => err.code === "CONFLICT");
    await assert.rejects(() => services.games.pinJuryVersions(fx.organizer, fx.slug, "erken", fx.teamId, v1.id), (err) => err.code === "CONFLICT");

    await services.games.saveTeamGameDraft(fx.otherTeamMember, fx.slug, { title: "Eski Takım Oyunu", githubUrl: "https://github.com/synthetic/game-old" });
    await services.games.submitTeamGame(fx.otherTeamMember, fx.slug, "old-team-key-001");
    await pool.query("UPDATE event_team_memberships SET active = false, ended_at = clock_timestamp(), ended_by = $2, end_reason = 'redistribute' WHERE event_id = $1::bigint AND team_id = $3::bigint", [fx.eventId, fx.organizer.userId, fx.otherTeamId]);
    await pool.query("UPDATE event_teams SET active = false, ended_at = clock_timestamp() WHERE event_id = $1::bigint AND id = $2::bigint", [fx.eventId, fx.otherTeamId]);

    await pool.query("UPDATE event_jam_settings SET ends_at = clock_timestamp() - interval '1 minute' WHERE event_id = $1::bigint", [fx.eventId]);
    await services.games.pinJuryVersions(fx.organizer, fx.slug, "Jüri için v1 seçildi", fx.teamId, v1.id);
    const bulk = await services.games.pinJuryVersions(fx.organizer, fx.slug);
    assert.equal(bulk.pinned, 0);
    assert.equal(bulk.skipped, 1);
    assert.equal(bulk.skippedPreviousGeneration, 1);

    const pinnedId = (await pool.query("SELECT pinned_version_id::text AS id FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint", [fx.eventId, fx.teamId])).rows[0].id;
    assert.equal(pinnedId, v1.id, "bulk pin must not overwrite a reasoned pin");
    assert.notEqual(pinnedId, v2.id);

    const oldPinned = (await pool.query("SELECT pinned_version_id::text AS id FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint", [fx.eventId, fx.otherTeamId])).rows[0].id;
    assert.equal(oldPinned, null, "previous-generation team must not be bulk-pinned");

    const orgList = await services.games.getOrganizerGames(fx.organizer, fx.slug);
    const oldEntry = orgList.teams.find((team) => team.teamId === fx.otherTeamId);
    assert.ok(oldEntry, "previous-generation team with submission must stay visible");
    assert.equal(oldEntry.teamActive, false);
    assert.equal(oldEntry.gameTitle, "Eski Takım Oyunu");
  } finally {
    /* shared pool closed in test.after */
  }
});

test("G03 invalid IDs return 400 or 404 (never 500)", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  try {
    const fx = await createFixture(pool, "badid");
    for (const badUuid of ["123", "not-a-uuid", "------------------------------------", ""]) {
      await assert.rejects(() => services.games.removeDraftFile(fx.participant, fx.slug, badUuid), (err) => err.code === "VALIDATION_ERROR");
      await assert.rejects(() => services.games.getDraftMediaFile(fx.participant, fx.slug, badUuid), (err) => err.code === "VALIDATION_ERROR");
    }
    for (const badInt of ["abc", "0", "-1", "9".repeat(30), "12.5", "00000000-0000-0000-0000-000000000001", ""]) {
      await assert.rejects(() => services.games.createTeamGamePreview(fx.organizer, fx.slug, badInt), (err) => err.code === "VALIDATION_ERROR");
      await assert.rejects(() => services.games.pinJuryVersions(fx.organizer, fx.slug, "r", badInt, "1"), (err) => err.code === "VALIDATION_ERROR");
      await assert.rejects(() => services.games.pinJuryVersions(fx.organizer, fx.slug, "r", fx.teamId, badInt), (err) => err.code === "VALIDATION_ERROR");
      await assert.rejects(() => services.games.publishGameVersion(fx.organizer, fx.slug, badInt, "1"), (err) => err.code === "VALIDATION_ERROR");
      await assert.rejects(() => services.games.publishGameVersion(fx.organizer, fx.slug, "1", badInt), (err) => err.code === "VALIDATION_ERROR");

      const res = await services.contentRoute.GET(
        new Request(`http://127.0.0.1:3000/api/game-content/${encodeURIComponent(badInt || "x")}/public/index.html`),
        { params: Promise.resolve({ versionId: badInt || "x", resource: ["public", "index.html"] }) },
      );
      assert.equal(res.status, 404);
      assert.match(res.headers.get("content-security-policy"), /sandbox allow-scripts allow-pointer-lock/);
    }
  } finally {
    /* shared pool closed in test.after */
  }
});

test("G03 full role matrix, signed preview isolation (AC-23), draft media, Origin: null, and member revocation", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  const storedPaths = [];
  try {
    const fx = await createFixture(pool, "auth");
    const coverPng = makeTinyPng();
    const coverUpload = await services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(coverPng, "cover", "cover.png"));
    const zipUpload = await services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForBytes(deflatedZip({ "index.html": "<!doctype html><p>safe</p>" }), "html5_zip", "g.zip"));
    for (const id of [coverUpload.id, zipUpload.id]) {
      storedPaths.push((await pool.query("SELECT storage_relative_path FROM event_game_files WHERE id = $1::uuid", [id])).rows[0].storage_relative_path);
    }
    await services.games.saveTeamGameDraft(fx.participant, fx.slug, {
      title: "İzole Oyun",
      coverFileId: coverUpload.id,
      html5FileId: zipUpload.id,
      githubUrl: "https://github.com/synthetic/isolated",
    });
    const v1 = await services.games.submitTeamGame(fx.participant, fx.slug, "auth-v1-key-0001");
    const v2 = await services.games.submitTeamGame(fx.participant, fx.slug, "auth-v2-key-0002");

    // Draft media access: owner team ok, other team / instructor / jury / solo denied
    assert.ok(await services.games.getDraftMediaFile(fx.participant, fx.slug, coverUpload.id));
    assert.ok(await services.games.getDraftMediaFile(fx.participantB, fx.slug, coverUpload.id));
    assert.equal(await services.games.getDraftMediaFile(fx.otherTeamMember, fx.slug, coverUpload.id), null);
    await assert.rejects(() => services.games.getDraftMediaFile(fx.solo, fx.slug, coverUpload.id), (err) => err.code === "NOT_FOUND");
    await assert.rejects(() => services.games.getDraftMediaFile(fx.instructor, fx.slug, coverUpload.id), (err) => err.code === "FORBIDDEN");
    await assert.rejects(() => services.games.getDraftMediaFile(fx.jury, fx.slug, coverUpload.id), (err) => err.code === "FORBIDDEN");

    // Role matrix
    for (const actor of [fx.instructor, fx.jury]) {
      await assert.rejects(() => services.games.getTeamGame(actor, fx.slug), (err) => err.code === "FORBIDDEN");
      await assert.rejects(() => services.games.getOrganizerGames(actor, fx.slug), (err) => err.code === "FORBIDDEN");
      await assert.rejects(() => services.games.createTeamGamePreview(actor, fx.slug, v1.id), (err) => err.code === "FORBIDDEN");
    }
    await assert.rejects(() => services.games.getTeamGame(fx.solo, fx.slug), (err) => err.code === "NOT_FOUND");
    await assert.rejects(() => services.games.getOrganizerGames(fx.solo, fx.slug), (err) => err.code === "FORBIDDEN");
    await assert.rejects(() => services.games.getOrganizerGames(fx.participant, fx.slug), (err) => err.code === "FORBIDDEN");
    await assert.rejects(() => services.games.getOrganizerGames(fx.otherEventOrganizer, fx.slug), (err) => err.code === "NOT_FOUND");
    await assert.rejects(() => services.games.createTeamGamePreview(fx.otherTeamMember, fx.slug, v1.id), (err) => err.code === "FORBIDDEN");
    await assert.rejects(() => services.games.createTeamGamePreview(fx.otherEventOrganizer, fx.slug, v1.id), (err) => err.code === "NOT_FOUND");

    // Signed preview: valid, signed media, wrong version, expired token, other user token, unsigned
    const orgToken = (await services.games.createTeamGamePreview(fx.organizer, fx.slug, v1.id)).token;
    const validRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v1.id}/p_${orgToken}/media/${coverUpload.id}`),
      { params: Promise.resolve({ versionId: v1.id, resource: [`p_${orgToken}`, "media", coverUpload.id] }) },
    );
    assert.equal(validRes.status, 200);
    assert.equal(validRes.headers.get("content-type"), "image/png");
    assert.equal(validRes.headers.get("set-cookie"), null);
    assert.match(validRes.headers.get("content-security-policy"), /sandbox allow-scripts allow-pointer-lock/);

    const expiredToken = forgePreviewToken(fx.organizer.userId, v1.id, Date.now() - 1000);
    const expiredRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v1.id}/p_${expiredToken}/index.html`),
      { params: Promise.resolve({ versionId: v1.id, resource: [`p_${expiredToken}`, "index.html"] }) },
    );
    assert.equal(expiredRes.status, 404);

    const otherUserToken = forgePreviewToken(fx.otherTeamMember.userId, v1.id, Date.now() + 60_000);
    const otherUserRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v1.id}/p_${otherUserToken}/index.html`),
      { params: Promise.resolve({ versionId: v1.id, resource: [`p_${otherUserToken}`, "index.html"] }) },
    );
    assert.equal(otherUserRes.status, 404);

    const wrongVersionRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v2.id}/p_${orgToken}/index.html`),
      { params: Promise.resolve({ versionId: v2.id, resource: [`p_${orgToken}`, "index.html"] }) },
    );
    assert.equal(wrongVersionRes.status, 404);

    const unsignedRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v1.id}/public/index.html`),
      { params: Promise.resolve({ versionId: v1.id, resource: ["public", "index.html"] }) },
    );
    assert.equal(unsignedRes.status, 404);

    const standalone = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v1.id}/p_${orgToken}/index.html`, {
        headers: { "sec-fetch-dest": "document", host: "127.0.0.1:3000" },
      }),
      { params: Promise.resolve({ versionId: v1.id, resource: [`p_${orgToken}`, "index.html"] }) },
    );
    const standaloneHtml = await standalone.text();
    assert.match(standaloneHtml, /sandbox="allow-scripts allow-pointer-lock"/);
    assert.match(standaloneHtml, /allow="fullscreen; gamepad"/);
    assert.doesNotMatch(standaloneHtml, /allow="[^"]*pointer-lock/);

    // Organizer detail includes sanitized snapshot and file list, no emails
    const orgGames = await services.games.getOrganizerGames(fx.organizer, fx.slug);
    assert.equal(JSON.stringify(orgGames).includes(fx.participant.email), false);
    const v1Row = orgGames.versions.find((row) => row.id === v1.id);
    assert.equal(v1Row.hasHtml5, true);
    assert.equal(v1Row.files.length, 2);

    // Public game leaks no email / internal IDs / paths
    await pool.query("UPDATE event_jam_settings SET ends_at = clock_timestamp() - interval '1 minute' WHERE event_id = $1::bigint", [fx.eventId]);
    const gameId = (await pool.query("SELECT id::text, slug FROM event_games WHERE event_id = $1::bigint AND team_id = $2::bigint", [fx.eventId, fx.teamId])).rows[0];
    await services.games.publishGameVersion(fx.organizer, fx.slug, gameId.id, v1.id);
    const pub = await services.games.getPublishedGame(gameId.slug);
    assert.equal(JSON.stringify(pub).includes(fx.participant.email), false);
    assert.equal(JSON.stringify(pub).includes(fx.participant.userId), false);
    assert.equal("gameId" in pub, false);
    assert.equal("versionId" in pub, false);

    // Outbox has one row per active member
    const outbox = await pool.query("SELECT count(*)::int AS c FROM email_outbox WHERE event_id = $1::bigint AND message_type = 'game_published'", [fx.eventId]);
    assert.equal(outbox.rows[0].c, 2);

    // Unpublish + team departure revokes signed preview
    await services.games.publishGameVersion(fx.organizer, fx.slug, gameId.id, v1.id, "Kaldırma testi", true);
    const memberToken = (await services.games.createTeamGamePreview(fx.participant, fx.slug, v1.id)).token;
    await pool.query("UPDATE event_team_memberships SET active = false, ended_at = clock_timestamp(), ended_by = $2, end_reason = 'left' WHERE event_id = $1::bigint AND user_id = $3", [fx.eventId, fx.organizer.userId, fx.participant.userId]);
    const revokedRes = await services.contentRoute.GET(
      new Request(`http://127.0.0.1:3000/api/game-content/${v1.id}/p_${memberToken}/index.html`),
      { params: Promise.resolve({ versionId: v1.id, resource: [`p_${memberToken}`, "index.html"] }) },
    );
    assert.equal(revokedRes.status, 404);

    // Origin: null rejected on write endpoints
    assert.equal(
      (await services.teamGameRoute.PUT(new Request("http://127.0.0.1:3000/api/events/x/game", { method: "PUT", headers: { origin: "null" }, body: "{}" }), { params: Promise.resolve({ slug: fx.slug }) })).status,
      403,
    );
    assert.equal(
      (await services.authRoute.POST(new Request("http://127.0.0.1:3000/api/auth/sign-up/email", { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: JSON.stringify({ name: "x", email: "x@synthetic.invalid", password: "synthetic-password-123" }) }))).status,
      403,
    );
    assert.equal(
      (await services.tokenRoute.POST(new Request("http://127.0.0.1:3000/api/auth/tokens", { method: "POST", headers: { origin: "null", "content-type": "application/json" }, body: "{}" }))).status,
      403,
    );

    // Unauthenticated route calls return 401
    assert.equal((await services.teamGameRoute.GET(new Request("http://127.0.0.1:3000/api/events/x/game"), { params: Promise.resolve({ slug: fx.slug }) })).status, 401);
    assert.equal((await services.organizerGamesRoute.GET(new Request("http://127.0.0.1:3000/api/organizer/events/x/games"), { params: Promise.resolve({ slug: fx.slug }) })).status, 401);
  } finally {
    for (const p of storedPaths) await services.games.removeStoredGame(p).catch(() => undefined);
  }
});

test("G03 190 MB synthetic ZIP streams without proportional RSS spike", async () => {
  const services = sharedServices;
  const pool = sharedPool;
  let storedPath = "";
  let timer;
  try {
    const fx = await createFixture(pool, "rss190");
    const size = 190 * 1024 * 1024;
    const before = process.memoryUsage().rss;
    let peak = before;
    timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 10);
    const uploaded = await services.games.uploadTeamGameFile(fx.participant, fx.slug, requestForStream(largeZipStream(size), "html5_zip", "synthetic-190mb.zip"));
    clearInterval(timer);
    timer = undefined;
    const after = process.memoryUsage().rss;
    const delta = Math.max(peak, after) - before;
    storedPath = (await pool.query("SELECT storage_relative_path FROM event_game_files WHERE id = $1::uuid", [uploaded.id])).rows[0].storage_relative_path;
    console.info(`G03 190 MB synthetic ZIP: RSS before=${Math.round(before / 1024 / 1024)} MB peak=${Math.round(peak / 1024 / 1024)} MB after=${Math.round(after / 1024 / 1024)} MB delta=${Math.round(delta / 1024 / 1024)} MB`);
    assert.ok(delta < size, `streaming RSS growth ${Math.round(delta / 1024 / 1024)} MB should stay well below 190 MB`);
    await services.games.removeDraftFile(fx.participant, fx.slug, uploaded.id);
    storedPath = "";
  } finally {
    if (timer) clearInterval(timer);
    if (storedPath) await services.games.removeStoredGame(storedPath).catch(() => undefined);
  }
});
