import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';
import { Pool } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, 'DATABASE_URL must point at the temporary integration database');
assert.ok(process.env.SOCIAL_STORAGE_DIR, 'SOCIAL_STORAGE_DIR must be outside the repository');
assert.ok(process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32);
process.env.NODE_ENV = 'test';

function makePngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function makeSyntheticPng({ textChunk } = {}) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 255, 255, 255]);
  const idat = deflateSync(raw);
  const chunks = [sig, makePngChunk('IHDR', ihdr)];
  if (textChunk) {
    chunks.push(makePngChunk('tEXt', Buffer.from(textChunk, 'latin1')));
    chunks.push(makePngChunk('eXIf', Buffer.from('FAKE_GPS_LAT_40_0_DEVICE_SYNTH', 'latin1')));
  }
  chunks.push(makePngChunk('IDAT', idat));
  chunks.push(makePngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

function makeSyntheticJpegWithExif({ orientation = 6, gpsMarker = 'GPS_SYNTH_41_29', extraMarker = '' } = {}) {
  const soi = Buffer.from([0xff, 0xd8]);
  // Build APP1 Exif with TIFF MM header, IFD0 Orientation + Make string
  const makeStr = Buffer.from(`SynthCam_${gpsMarker}${extraMarker}\0`, 'ascii');
  const ifdOffset = 8;
  const ifdCount = 2;
  const valueOffset = ifdOffset + 2 + ifdCount * 12 + 4;
  const tiff = Buffer.alloc(valueOffset + makeStr.length);
  tiff.write('MM', 0, 2, 'ascii');
  tiff.writeUInt16BE(0x002a, 2);
  tiff.writeUInt32BE(ifdOffset, 4);
  tiff.writeUInt16BE(ifdCount, ifdOffset);
  // Entry 0: Make (0x010F), ASCII (2), count, offset
  tiff.writeUInt16BE(0x010f, ifdOffset + 2);
  tiff.writeUInt16BE(2, ifdOffset + 4);
  tiff.writeUInt32BE(makeStr.length, ifdOffset + 6);
  tiff.writeUInt32BE(valueOffset, ifdOffset + 10);
  // Entry 1: Orientation (0x0112), SHORT (3), count 1, value
  tiff.writeUInt16BE(0x0112, ifdOffset + 14);
  tiff.writeUInt16BE(3, ifdOffset + 16);
  tiff.writeUInt32BE(1, ifdOffset + 18);
  tiff.writeUInt16BE(orientation, ifdOffset + 22);
  tiff.writeUInt32BE(0, ifdOffset + 26);
  makeStr.copy(tiff, valueOffset);

  const app1Payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const app1 = Buffer.alloc(4);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(app1Payload.length + 2, 2);

  // Minimal COM marker
  const comData = Buffer.from('CAMERA_COMMENT_DEVICE', 'ascii');
  const com = Buffer.alloc(4);
  com[0] = 0xff;
  com[1] = 0xfe;
  com.writeUInt16BE(comData.length + 2, 2);

  // Minimal SOF0 (width=20, height=10)
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x0a, 0x00, 0x14, 0x01, 0x01, 0x11, 0x00,
  ]);
  // Minimal SOS + dummy scan data + EOI
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xbb, 0xff, 0xd9]);
  return Buffer.concat([soi, app1, app1Payload, com, comData, sof0, sos]);
}

const sharp = createRequire(createRequire(import.meta.url).resolve('next/package.json'))('sharp');

const pixels = async (bytes) => sharp(bytes).raw().toBuffer({ resolveWithObject: true });

async function assertSamePicture(actual, expected, label) {
  const [a, b] = await Promise.all([pixels(actual), pixels(expected)]);
  assert.deepEqual([a.info.width, a.info.height, a.info.channels], [b.info.width, b.info.height, b.info.channels], label);
  assert.ok(a.data.equals(b.data), `${label}: pixel colours must not change`);
}

function solidImage(width = 48, height = 32) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 90 } } });
}

function segment(marker, payload) {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function insertBeforeScan(jpeg, scanIndex, extra) {
  let at = -1;
  for (let i = 0; i <= scanIndex; i += 1) at = jpeg.indexOf(Buffer.from([0xff, 0xda]), at + 1);
  assert.ok(at > 0, 'fixture has the requested scan');
  return Buffer.concat([jpeg.subarray(0, at), extra, jpeg.subarray(at)]);
}

function makeSizedPng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc(height * (1 + width * 3));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr), makePngChunk('IDAT', deflateSync(raw)), makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function loadServices() {
  const require = createRequire(import.meta.url);
  const Module = require('node:module');
  const swc = require('next/dist/build/swc');
  const resolve = Module._resolveFilename;
  const previous = Module._extensions['.ts'];
  try {
    Module._resolveFilename = function (specifier, ...args) {
      return resolve.call(
        this,
        specifier.startsWith('@/') ? join(root, 'src', specifier.slice(2)) : specifier,
        ...args,
      );
    };
    Module._extensions['.ts'] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, 'utf8'), {
        jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
        module: { type: 'commonjs' },
      });
      module._compile(code, filename);
    };
    return {
      social: require(join(root, 'src/lib/social/social-service.ts')),
      meta: require(join(root, 'src/lib/social/image-metadata.ts')),
      rateLimit: require(join(root, 'src/lib/social/rate-limit.ts')),
      budget: require(join(root, 'src/lib/budget/budget-service.ts')),
      toJsonErrorResponse: require(join(root, 'src/lib/errors/http-error.ts')).toJsonErrorResponse,
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

test('W05 social and AC-19: media rules, metadata stripping, orientation, visibility, moderation, concurrent likes', async (t) => {
  const services = loadServices();
  const pool = new Pool({ connectionString, max: 12 });
  const run = `soc-${Date.now().toString(36)}`;
  const users = [];
  const slugA = `soc-ev-a-${run}`;
  const slugB = `soc-ev-b-${run}`;
  const evARes = await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2026, 'Synthetic event A', '2026-11-14', 'published')
     RETURNING id::text AS id`,
    [slugA, `Sosyal A ${run}`],
  );
  const eventA = evARes.rows[0].id;
  const evBRes = await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2026, 'Synthetic event B', '2026-11-15', 'published')
     RETURNING id::text AS id`,
    [slugB, `Sosyal B ${run}`],
  );
  const eventB = evBRes.rows[0].id;

  async function addUser(label) {
    const id = `${label}-${run}`;
    const email = `${label}.${run}@synthetic.test`;
    users.push(id);
    await pool.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified") VALUES ($1, $2, $3, true)`,
      [id, `Sentetik ${label}`, email],
    );
    await pool.query(
      `INSERT INTO user_profiles (user_id, display_name, account_status) VALUES ($1, $2, 'active')`,
      [id, `Sentetik ${label}`],
    );
    return {
      userId: id,
      email,
      name: `Sentetik ${label}`,
      displayName: `Sentetik ${label}`,
      accountStatus: 'active',
      sessionId: `sess-${id}`,
      globalRoles: [],
      eventMemberships: [],
    };
  }

  async function addRole(user, eventId, roleCode) {
    const slug = eventId === eventA ? slugA : slugB;
    await pool.query(
      `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
       VALUES ($1::bigint, $2, $3, $4)`,
      [eventId, user.userId, roleCode, users[0]],
    );
    user.eventMemberships.push({
      id: `${eventId}-${user.userId}-${roleCode}`,
      eventId,
      eventSlug: slug,
      eventName: slug,
      roleCode,
      status: 'active',
    });
  }

  async function expectStatus(fn, expected, msg) {
    let err;
    try {
      await fn();
    } catch (caught) {
      err = caught;
    }
    assert.ok(err, msg || `expected ${expected}`);
    assert.equal(services.toJsonErrorResponse(err).status, expected, `${msg}: ${err.message}`);
    return err;
  }

  function makeUploadRequest(bytes, filename = 'fotoğraf-örnek.png', mime = 'image/png', signal) {
    return new Request(`http://127.0.0.1/api/events/${slugA}/social/media`, {
      method: 'POST',
      headers: {
        'content-type': mime,
        'x-file-name': encodeURIComponent(filename),
      },
      body: bytes,
      signal,
    });
  }

  const org = await addUser('org');
  await addRole(org, eventA, 'organizer');
  const orgB = await addUser('orgb');
  await addRole(orgB, eventB, 'organizer');
  const memberA = await addUser('mema');
  await addRole(memberA, eventA, 'participant');
  const memberB = await addUser('memb');
  await addRole(memberB, eventA, 'participant');
  const jury = await addUser('jury');
  await addRole(jury, eventA, 'jury');

  const filesBefore = await readdir(process.env.SOCIAL_STORAGE_DIR).catch(() => []);

  t.after(async () => {
    try {
      await pool.query(`DELETE FROM event_action_rate_limits WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM social_content_reports WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM social_post_comments WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM social_post_likes WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM social_post_user_tags WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM event_sponsors WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM social_media_files WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM social_posts WHERE event_id IN ($1::bigint, $2::bigint)`, [eventA, eventB]);
      await pool.query(`DELETE FROM event_memberships WHERE user_id = ANY($1::text[])`, [users]);
      await pool.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])`, [users]);
      // Hide synthetic events so they never affect visitor/archive tests (history tables stay immutable).
      await pool.query(
        `UPDATE events SET status = 'draft', settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb)
         WHERE id IN ($1::bigint, $2::bigint)`,
        [eventA, eventB],
      );
    } finally {
      await pool.end();
      await services.closePool();
    }
  });

  // 1. Metadata stripping + JPEG orientation preservation
  const dirtyJpeg = makeSyntheticJpegWithExif({ orientation: 6, gpsMarker: 'GPS_SECRET_41' });
  const cleanedJpeg = services.meta.validateAndStripImageMetadata(dirtyJpeg);
  assert.equal(cleanedJpeg.orientation, 6);
  assert.equal(cleanedJpeg.width, 10, 'rotated orientation 6 swaps width/height');
  assert.equal(cleanedJpeg.height, 20);
  assert.equal(cleanedJpeg.bytes.includes('GPS_SECRET_41'), false, 'GPS metadata must be stripped');
  assert.equal(cleanedJpeg.bytes.includes('SynthCam'), false, 'camera device metadata must be stripped');
  assert.equal(cleanedJpeg.bytes.includes('CAMERA_COMMENT'), false, 'COM comment must be stripped');
  // Re-parse cleaned JPEG to verify minimal Orientation=6 tag is still present
  const reparsed = services.meta.validateAndStripImageMetadata(cleanedJpeg.bytes);
  assert.equal(reparsed.orientation, 6, 'cleaned JPEG retains upright orientation tag');

  const dirtyPng = makeSyntheticPng({ textChunk: 'Comment\0DeviceSecret123' });
  const cleanedPng = services.meta.validateAndStripImageMetadata(dirtyPng);
  assert.equal(cleanedPng.bytes.includes('DeviceSecret123'), false, 'PNG tEXt metadata must be stripped');
  assert.equal(cleanedPng.bytes.includes('FAKE_GPS'), false, 'PNG eXIf metadata must be stripped');

  // 2. AC-19 scanner fail-closed by default
  delete process.env.SOCIAL_SCANNER_ADAPTER;
  await expectStatus(
    () => services.social.uploadSocialMediaFile(memberA, slugA, makeUploadRequest(dirtyPng), 'post_photo'),
    403,
    'scanner must fail-closed when unconfigured',
  );

  // Enable synthetic_dev scanner for non-production tests
  process.env.SOCIAL_SCANNER_ADAPTER = 'synthetic_dev';

  // Reject wrong signature
  await expectStatus(
    () => services.social.uploadSocialMediaFile(
      memberA,
      slugA,
      makeUploadRequest(Buffer.from('not-an-image'), 'fake.png', 'image/png'),
      'post_photo',
    ),
    400,
    'wrong file signature must be rejected',
  );

  // Reject > 5 MB
  const tooBig = Buffer.concat([makeSyntheticPng(), Buffer.alloc(5 * 1024 * 1024 + 16)]);
  await expectStatus(
    () => services.social.uploadSocialMediaFile(memberA, slugA, makeUploadRequest(tooBig), 'post_photo'),
    413,
    'files larger than 5 MB must return 413',
  );

  // Reject / error markers caught BEFORE metadata stripping
  const rejectPng = makeSyntheticPng({ textChunk: 'Info\0SYNTHETIC-SOCIAL-SCAN-REJECT' });
  await expectStatus(
    () => services.social.uploadSocialMediaFile(memberA, slugA, makeUploadRequest(rejectPng), 'post_photo'),
    400,
    'synthetic reject marker must block upload',
  );
  const errorPng = makeSyntheticPng({ textChunk: 'Info\0SYNTHETIC-SOCIAL-SCAN-ERROR' });
  await expectStatus(
    () => services.social.uploadSocialMediaFile(memberA, slugA, makeUploadRequest(errorPng), 'post_photo'),
    403,
    'synthetic error marker must fail-closed',
  );

  // Aborted upload leaves zero leftover files
  const controller = new AbortController();
  controller.abort();
  await expectStatus(
    () => services.social.uploadSocialMediaFile(
      memberA,
      slugA,
      makeUploadRequest(dirtyPng, 'iptal.png', 'image/png', controller.signal),
      'post_photo',
    ),
    409,
    'aborted upload returns 409',
  );
  const filesAfterRejects = await readdir(process.env.SOCIAL_STORAGE_DIR);
  assert.equal(filesAfterRejects.length, filesBefore.length, 'rejected/aborted uploads must leave no files on disk');

  // 3. Valid upload + Turkish filename + clean metadata on disk
  const uploaded = await services.social.uploadSocialMediaFile(
    memberA,
    slugA,
    makeUploadRequest(dirtyPng, 'etkinlik_günü_şğı.png', 'image/png'),
    'post_photo',
  );
  assert.equal(uploaded.originalName, 'etkinlik_günü_şğı.png');

  // Default visibility is event_members
  const memberWallPre = await services.social.getSocialWall(memberA, slugA);
  const memberBRef = memberWallPre.taggableMembers.find((m) => m.name === memberB.name)?.ref;
  assert.ok(memberBRef, 'memberB taggable ref should be present');

  const post = await services.social.createSocialPost(memberA, slugA, {
    caption: 'İlk sentetik paylaşım',
    album: 'Açılış',
    videoUrl: 'https://example.invalid/video',
    photoFileIds: [uploaded.id],
    taggedMemberRefs: [memberBRef],
  });

  // Reject non-https video URL
  await expectStatus(
    () => services.social.createSocialPost(memberA, slugA, {
      caption: 'Kötü video', videoUrl: 'http://example.invalid/video',
    }),
    400,
    'http video URL must be rejected',
  );

  // Visitor cannot see event_members post or its photo
  const visitorWall = await services.social.getSocialWall(null, slugA);
  assert.equal(visitorWall.posts.some((p) => p.id === post.id), false, 'visitor cannot see event_members post');
  await expectStatus(
    () => services.social.getAuthorizedSocialMediaFile(null, slugA, uploaded.id),
    404,
    'visitor gets 404 for event_members photo',
  );
  // Another event's organizer cannot see event_members photo either
  await expectStatus(
    () => services.social.getAuthorizedSocialMediaFile(orgB, slugA, uploaded.id),
    404,
    'other event organizer gets 404 for event_members photo',
  );
  // Cross-event slug mismatch gets 404
  await expectStatus(
    () => services.social.getAuthorizedSocialMediaFile(memberA, slugB, uploaded.id),
    404,
    'cross-event photo lookup gets 404',
  );

  // Active member CAN read photo, and served bytes have metadata stripped
  const served = await services.social.getAuthorizedSocialMediaFile(memberB, slugA, uploaded.id);
  const diskBytes = readFileSync(served.diskPath);
  assert.equal(diskBytes.includes('DeviceSecret123'), false);
  assert.equal(diskBytes.includes('FAKE_GPS'), false);

  // Member JSON contains no raw email or internal user IDs
  const memberWall = await services.social.getSocialWall(memberB, slugA);
  const serialized = JSON.stringify(memberWall);
  assert.equal(serialized.includes(memberA.email), false, 'no email leaked in social wall');
  assert.equal(serialized.includes(memberA.userId), false, 'no raw userId leaked in social wall');

  // 4. Tagged member can remove own tag
  const removed = await services.social.removeOwnTagFromPost(memberB, slugA, post.id);
  assert.equal(removed.removed, true);

  // 5. Concurrent double like produces exactly 1 like
  await Promise.all([
    services.social.setPostLike(memberB, slugA, post.id, true),
    services.social.setPostLike(memberB, slugA, post.id, true),
    services.social.setPostLike(memberB, slugA, post.id, true),
  ]);
  const likeCountRes = await pool.query(
    `SELECT count(*)::int AS n FROM social_post_likes WHERE event_id = $1::bigint AND post_id = $2::bigint`,
    [eventA, post.id],
  );
  assert.equal(likeCountRes.rows[0].n, 1, 'concurrent likes must stay unique per person');

  // 6. Comments, report, and moderation hide -> closes both post AND file immediately
  const comment = await services.social.addSocialComment(memberB, slugA, post.id, { body: 'Harika görünüyor!' });
  await expectStatus(() => services.social.deleteOwnSocialComment(memberA, slugA, comment.id), 403,
    'other member cannot delete someone else comment');
  const report = await services.social.reportSocialContent(jury, slugA, {
    targetType: 'post', targetId: post.id, reason: 'Sentetik inceleme talebi',
  });
  await services.social.moderateSocialTarget(org, slugA, 'post', post.id, 'hide', 'Sentetik moderasyon');
  await services.social.resolveSocialReport(org, slugA, report.id, {
    decision: 'reviewed', note: 'Gizlendi',
  });
  assert.equal((await services.social.getSocialWall(memberB, slugA)).posts.some((p) => p.id === post.id), false,
    'hidden post disappears from member wall');
  await expectStatus(
    () => services.social.getAuthorizedSocialMediaFile(memberB, slugA, uploaded.id),
    404,
    'hidden post photo immediately returns 404',
  );

  // Moderation history is SQL-immutable
  const modDel = await pool.query(`DELETE FROM social_moderation_history WHERE event_id = $1::bigint`, [eventA]).then(() => null, (e) => e);
  assert.ok(modDel, 'moderation history must be SQL-immutable');

  // 7. Owner deletes own post -> removes photo from disk too
  await services.social.deleteOwnSocialPost(memberA, slugA, post.id);
  const filesAfterDelete = await readdir(process.env.SOCIAL_STORAGE_DIR);
  assert.equal(filesAfterDelete.length, filesBefore.length, 'deleting post must remove its photo file from disk');

  const store = () => readdir(process.env.SOCIAL_STORAGE_DIR);
  const upload = (who, slug, bytes, purpose = 'post_photo', name = 'a.png') =>
    services.social.uploadSocialMediaFile(who, slug, makeUploadRequest(bytes, name), purpose);
  const resetLimits = () => pool.query(`DELETE FROM event_action_rate_limits WHERE event_id = $1::bigint`, [eventA]);
  const diskPathOf = async (id) => join(process.env.SOCIAL_STORAGE_DIR, (await pool.query(
    `SELECT storage_relative_path AS p FROM social_media_files WHERE id = $1::uuid`, [id])).rows[0].p);

  await t.test('only the first image of a multi-picture JPEG survives', async () => {
    const first = await solidImage().jpeg().withExif({ IFD0: { Make: 'SynthPhoneOne' } }).toBuffer();
    const second = await solidImage(16, 16).jpeg().withExif({ IFD0: { Make: 'SynthPhoneTwo' } }).toBuffer();
    for (const tail of [first, second, Buffer.from('TRAILING-SYNTH-GPS')]) {
      const out = services.meta.validateAndStripImageMetadata(Buffer.concat([first, tail])).bytes;
      assert.equal(out.includes('SynthPhone'), false);
      assert.equal(out.includes('TRAILING-SYNTH'), false);
      assert.equal(out.indexOf(Buffer.from([0xff, 0xd9])), out.length - 2, 'file ends at the first end marker');
      await assertSamePicture(out, first, 'first picture');
    }
  });

  await t.test('progressive scans, between-scan segments, thumbnails and CMYK colours', async () => {
    const progressive = await solidImage(64, 64).jpeg({ progressive: true }).withExif({ IFD0: { Make: 'SynthProg' } }).toBuffer();
    const noisy = insertBeforeScan(progressive, 1, Buffer.concat([
      segment(0xfe, Buffer.from('BETWEEN-SCAN-COMMENT')),
      segment(0xe1, Buffer.from('http://ns.adobe.com/xap/1.0/\0BETWEEN-SCAN-XMP')),
    ]));
    const clean = services.meta.validateAndStripImageMetadata(Buffer.concat([noisy, progressive])).bytes;
    assert.equal(clean.includes('BETWEEN-SCAN'), false);
    assert.equal(clean.includes('SynthProg'), false);
    assert.equal((await sharp(clean).metadata()).isProgressive, true);
    await assertSamePicture(clean, progressive, 'progressive');

    const plain = await solidImage().jpeg().toBuffer();
    const jfif = segment(0xe0, Buffer.concat([
      Buffer.from('JFIF\0'), Buffer.from([1, 2, 0, 0, 1, 0, 1, 2, 1]), Buffer.from('THUMBX'),
    ]));
    const jfxx = segment(0xe0, Buffer.from('JFXX\0\x10SECRET-THUMBNAIL'));
    const thumbed = Buffer.concat([plain.subarray(0, 2), jfif, jfxx, plain.subarray(2)]);
    const noThumb = services.meta.validateAndStripImageMetadata(thumbed).bytes;
    assert.equal(noThumb.includes('THUMBX'), false);
    assert.equal(noThumb.includes('SECRET-THUMBNAIL'), false);
    await assertSamePicture(noThumb, plain, 'jfif');

    const cmyk = await solidImage().toColourspace('cmyk').jpeg().toBuffer();
    await assertSamePicture(services.meta.validateAndStripImageMetadata(cmyk).bytes, cmyk, 'cmyk');

    const webp = await solidImage().webp().toBuffer();
    const webpOut = services.meta.validateAndStripImageMetadata(Buffer.concat([webp, webp])).bytes;
    assert.equal(webpOut.length, webp.length);
    await assertSamePicture(webpOut, webp, 'webp');
  });

  await t.test('out-of-range dimensions are rejected with 400 and leave no file', async () => {
    await resetLimits();
    const before = await store();
    for (const bytes of [makeSizedPng(13000, 2), makeSizedPng(2, 12001), makeSizedPng(0, 2)]) {
      await expectStatus(() => upload(memberA, slugA, bytes), 400, 'bad dimensions');
    }
    assert.deepEqual(await store(), before);
  });

  await t.test('unshared photos are capped, rate limited and expire after 24 hours', async () => {
    await resetLimits();
    const png = makeSyntheticPng();
    const used = await upload(memberB, slugA, png);
    await services.social.createSocialPost(memberB, slugA, { caption: 'kullanılan', photoFileIds: [used.id] });
    const drafts = [];
    for (let i = 0; i < 12; i += 1) drafts.push(await upload(memberB, slugA, png));
    const atCap = await store();
    await expectStatus(() => upload(memberB, slugA, png), 409, 'thirteenth unshared photo');
    assert.deepEqual(await store(), atCap);
    // Concurrent uploads cannot slip past the cap either.
    await services.social.deleteDraftSocialMedia(memberB, slugA, drafts[0].id);
    const race = await Promise.allSettled([upload(memberB, slugA, png), upload(memberB, slugA, png), upload(memberB, slugA, png)]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await store()).length, atCap.length);

    const usedPath = await diskPathOf(used.id);
    const stalePath = await diskPathOf(drafts[1].id);
    await pool.query(`UPDATE social_media_files SET created_at = created_at - interval '25 hours' WHERE event_id = $1::bigint`, [eventA]);
    await upload(memberB, slugA, png);
    assert.equal(existsSync(stalePath), false, 'stale draft removed on next upload');
    assert.equal(existsSync(usedPath), true, 'attached photo is never removed');

    await resetLimits();
    let limited;
    for (let i = 0; i < 40 && !limited; i += 1) {
      try {
        const file = await upload(memberB, slugA, png);
        await services.social.deleteDraftSocialMedia(memberB, slugA, file.id);
      } catch (error) { limited = error; }
    }
    assert.equal(services.toJsonErrorResponse(limited).status, 429);
  });

  await t.test('unused sponsor logos are deleted, used ones are kept', async () => {
    await resetLimits();
    const png = makeSyntheticPng();
    const logo1 = await upload(org, slugA, png, 'sponsor_logo');
    const logo2 = await upload(org, slugA, png, 'sponsor_logo');
    const [path1, path2] = [await diskPathOf(logo1.id), await diskPathOf(logo2.id)];
    const base = { name: 'Logo sponsoru', supportType: 'cash', cashAmountCents: 100, showOnPublicPage: true };
    const sponsor = await services.budget.saveSponsor(org, slugA, { ...base, logoFileId: logo1.id });
    const shared = await services.budget.saveSponsor(org, slugA, { ...base, logoFileId: logo1.id });
    await services.budget.saveSponsor(org, slugA, { ...base, id: sponsor.id, revision: 1, logoFileId: logo2.id });
    assert.equal(existsSync(path1), true, 'still used by another sponsor');
    await services.budget.deleteSponsor(org, slugA, shared.id);
    assert.equal(existsSync(path1), false, 'no sponsor uses it any more');
    await pool.query(`UPDATE social_media_files SET created_at = created_at - interval '25 hours' WHERE event_id = $1::bigint`, [eventA]);
    await upload(org, slugA, png, 'sponsor_logo');
    assert.equal(existsSync(path2), true, 'used logo survives the age sweep');
    await services.budget.saveSponsor(org, slugA, { ...base, id: sponsor.id, revision: 2, logoFileId: null });
    assert.equal(existsSync(path2), false, 'replaced logo removed');
  });

  await t.test('members keep access when the event is not public; visitors do not', async () => {
    await resetLimits();
    const logo = await upload(org, slugA, makeSyntheticPng(), 'sponsor_logo');
    await services.budget.saveSponsor(org, slugA, {
      name: 'Gizli etkinlik sponsoru', supportType: 'cash', cashAmountCents: 100, showOnPublicPage: true, logoFileId: logo.id,
    });
    await pool.query(
      `UPDATE events SET settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb) WHERE id = $1::bigint`,
      [eventA]);
    const photo = await upload(memberA, slugA, makeSyntheticPng());
    const posted = await services.social.createSocialPost(memberA, slugA, {
      caption: 'Kapalı etkinlik', visibility: 'public', photoFileIds: [photo.id],
    });
    assert.ok((await services.social.getSocialWall(memberB, slugA)).posts.some((p) => p.id === posted.id));
    await services.social.getAuthorizedSocialMediaFile(memberB, slugA, photo.id);
    for (const stranger of [null, orgB]) {
      await expectStatus(() => services.social.getSocialWall(stranger, slugA), 404, 'wall');
      await expectStatus(() => services.social.getAuthorizedSocialMediaFile(stranger, slugA, photo.id), 404, 'photo');
      await expectStatus(() => services.social.getAuthorizedSponsorLogoFile(stranger, slugA, logo.id), 404, 'logo');
    }
  });
});
