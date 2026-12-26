import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

const root = fileURLToPath(new URL("../", import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(
  connectionString,
  "DATABASE_URL must point at the temporary integration database",
);
const parsedUrl = new URL(connectionString);
assert.equal(parsedUrl.hostname, "127.0.0.1");
assert.equal(parsedUrl.pathname, "/gamejam_g03_integration");
assert.ok(
  process.env.PRIVATE_DOCUMENT_STORAGE_DIR,
  "PRIVATE_DOCUMENT_STORAGE_DIR must be set outside the repository",
);
assert.ok(
  process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32,
  "BETTER_AUTH_SECRET must be synthetic and at least 32 characters",
);
process.env.NODE_ENV = "test";

function loadServices() {
  const require = createRequire(import.meta.url),
    Module = require("node:module"),
    swc = require("next/dist/build/swc");
  const closePool = () =>
    require(join(root, "src/lib/db/pool.ts")).getDatabasePool().end();
  const resolve = Module._resolveFilename,
    previous = Module._extensions[".ts"];
  try {
    Module._resolveFilename = function (specifier, ...args) {
      return resolve.call(
        this,
        specifier.startsWith("@/")
          ? join(root, "src", specifier.slice(2))
          : specifier,
        ...args,
      );
    };
    Module._extensions[".ts"] = (module, filename) => {
      const { code } = swc.transformSync(readFileSync(filename, "utf8"), {
        jsc: { parser: { syntax: "typescript" }, target: "es2022" },
        module: { type: "commonjs" },
      });
      module._compile(code, filename);
    };
    return {
      formation: require(join(root, "src/lib/teams/formation-service.ts")),
      inputs: require(join(root, "src/lib/teams/input-service.ts")),
      workspace: require(join(root, "src/lib/teams/workspace-service.ts")),
      jam: require(join(root, "src/lib/jam/jam-service.ts")),
      support: require(join(root, "src/lib/jam/support-service.ts")),
      account: require(join(root, "src/lib/auth/account-service.ts")),
      toJsonErrorResponse: require(join(root, "src/lib/errors/http-error.ts"))
        .toJsonErrorResponse,
      closePool,
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions[".ts"] = previous;
    else delete Module._extensions[".ts"];
  }
}

test("W04 teams and jam: balanced preview, safe access, inputs, support and history", async (t) => {
  const services = loadServices(),
    pool = new Pool({ connectionString, max: 12 }),
    run = `teamjam-${Date.now().toString(36)}`;
  const slug = "yerel-game-jam-yayinlandi";
  let eventId = "",
    name = "";
  const users = [],
    emails = [];
  async function addUser(label) {
    const id = `${label}-${run}`,
      email = `${label}.${run}@synthetic.test`;
    users.push(id);
    emails.push(email);
    await pool.query(
      `INSERT INTO "user"("id","name","email","emailVerified") VALUES($1,$2,$3,true)`,
      [id, `Synthetic ${label}`, email],
    );
    await pool.query(
      `INSERT INTO user_profiles(user_id,display_name,account_status) VALUES($1,$2,'active')`,
      [id, `Synthetic ${label}`],
    );
    return {
      userId: id,
      email,
      name: `Synthetic ${label}`,
      displayName: `Synthetic ${label}`,
      accountStatus: "active",
      sessionId: `session-${id}`,
      globalRoles: [],
      eventMemberships: [],
    };
  }
  async function addRole(user, role) {
    await pool.query(
      `INSERT INTO event_memberships(event_id,user_id,role_code,assigned_by) VALUES($1::bigint,$2,$3,$4)`,
      [eventId, user.userId, role, users[0]],
    );
    user.eventMemberships.push({
      id: `${eventId}-${user.userId}-${role}`,
      eventId,
      eventSlug: slug,
      eventName: name,
      roleCode: role,
      status: "active",
    });
  }
  function principal(user) {
    return user;
  }
  async function statusOf(work, expected, message) {
    let error;
    try {
      await work();
    } catch (caught) {
      error = caught;
    }
    assert.ok(error, message ?? `expected ${expected}`);
    const response = services.toJsonErrorResponse(error);
    assert.equal(
      response.status,
      expected,
      `${message ?? "unexpected error"} (${error?.message})`,
    );
    return error;
  }

  const seeded = await pool.query(
    `SELECT id::text,name FROM events WHERE slug=$1 LIMIT 1`,
    [slug],
  );
  assert.ok(seeded.rows[0]);
  eventId = seeded.rows[0].id;
  name = seeded.rows[0].name;
  const organizer = await addUser("organizer");
  await addRole(organizer, "organizer");
  const participants = await Promise.all(
    ["p1", "p2", "p3", "p4"].map((label) => addUser(label)),
  );
  for (const participant of participants)
    await addRole(participant, "participant");
  const application = await pool.query(
    `INSERT INTO event_applications(event_id,applicant_user_id,full_name,student_number,phone,university_email,
    email_mailbox_channel,faculty,department,class_year,gpa,category,application_status)
    VALUES($1::bigint,$2,'Synthetic participant','SYNTHETIC-01','0000000000',$3,'baun_student_mail','Synthetic faculty',
      'Synthetic department',2,3.50,'Programlama','accepted') RETURNING id::text`,
    [eventId, participants[0].userId, `p1.${run}@baun.edu.tr`],
  );
  await pool.query(
    `INSERT INTO participation_invitations(id,application_id,event_id,token_hash,expires_at,status,resolved_at)
    VALUES($1::uuid,$2::bigint,$3::bigint,$4,clock_timestamp()+interval '1 day','confirmed',clock_timestamp())`,
    [
      `20000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`,
      application.rows[0].id,
      eventId,
      "b".repeat(64),
    ],
  );
  const instructor = await addUser("instructor");
  await addRole(instructor, "instructor");
  const jury = await addUser("jury");
  await addRole(jury, "jury");
  const outsider = await addUser("outsider");

  t.after(async () => {
    await pool.query(
      `DELETE FROM event_support_ticket_history WHERE ticket_id IN (SELECT id FROM event_support_tickets WHERE event_id=$1::bigint AND opened_by=ANY($2::text[]))`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_support_tickets WHERE event_id=$1::bigint AND opened_by=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_jam_extension_history WHERE event_id=$1::bigint AND actor_user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_change_history WHERE event_id=$1::bigint AND actor_user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_devlogs WHERE event_id=$1::bigint AND author_user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_tasks WHERE event_id=$1::bigint AND created_by=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_repositories WHERE event_id=$1::bigint AND updated_by=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_input_responses WHERE event_id=$1::bigint AND user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_memberships WHERE event_id=$1::bigint AND user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_teams WHERE event_id=$1::bigint AND created_by=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM team_previews WHERE event_id=$1::bigint AND created_by=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_role_overrides WHERE event_id=$1::bigint AND user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM event_team_settings WHERE event_id=$1::bigint`,
      [eventId],
    );
    await pool.query(
      `DELETE FROM event_creative_input_settings WHERE event_id=$1::bigint`,
      [eventId],
    );
    await pool.query(
      `DELETE FROM event_jam_settings WHERE event_id=$1::bigint`,
      [eventId],
    );
    await pool.query(
      `DELETE FROM event_applications WHERE event_id=$1::bigint AND applicant_user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DELETE FROM synthetic_local_mailbox_messages WHERE recipient_email=ANY($1::text[])`,
      [emails],
    );
    await pool.query(
      `DELETE FROM email_outbox WHERE recipient_email=ANY($1::text[])`,
      [emails],
    );
    await pool.query(
      `DELETE FROM audit_logs WHERE actor_user_id=ANY($1::text[])`,
      [users],
    );
    await pool.query(
      `DELETE FROM event_memberships WHERE event_id=$1::bigint AND user_id=ANY($2::text[])`,
      [eventId, users],
    );
    await pool.query(
      `DROP TRIGGER IF EXISTS synthetic_fail_team_notice ON email_outbox`,
    );
    await pool.query(`DROP FUNCTION IF EXISTS synthetic_fail_team_notice()`);
    await pool.query(`DELETE FROM "user" WHERE id=ANY($1::text[])`, [users]);
    await pool.end();
    await services.closePool();
  });

  const org = principal(organizer),
    [p1, p2, p3, p4] = participants.map(principal);
  await addRole(p1, "instructor");
  const baseSettings = {
    teamCount: 2,
    minMembers: 2,
    maxMembers: 2,
    minProgrammers: 1,
    minDesigners: 1,
    roleCategories: { Programlama: "programmer" },
  };
  await services.formation.updateTeamSettings(org, slug, baseSettings);

  const mapped = (
    await services.formation.getTeamManagement(org, slug)
  ).participants.find((person) => person.userId === p1.userId);
  assert.equal(mapped.category, "Programlama");
  assert.equal(mapped.roleType, "programmer");
  assert.equal(mapped.roleSource, "application");
  assert.deepEqual((await services.formation.getTeamManagement(org, slug)).categories, ["Programlama"]);
  assert.equal("email" in mapped, false, "team management does not return participant email addresses");
  await statusOf(
    () =>
      services.formation.setParticipantRole(org, slug, p1.userId, "designer"),
    409,
    "application category controls participant role",
  );
  await services.formation.setParticipantRole(
    org,
    slug,
    p2.userId,
    "programmer",
  );
  await services.formation.setParticipantRole(org, slug, p3.userId, "designer");
  await statusOf(
    () => services.formation.previewTeams(org, slug),
    409,
    "unknown role must stop preview",
  );
  assert.equal(
    (
      await pool.query(
        `SELECT count(*)::int AS n FROM event_teams WHERE event_id=$1::bigint`,
        [eventId],
      )
    ).rows[0].n,
    0,
  );
  await services.formation.setParticipantRole(
    org,
    slug,
    p4.userId,
    "programmer",
  );
  await statusOf(
    () => services.formation.previewTeams(org, slug),
    409,
    "programmer shortage must stop preview",
  );
  await services.formation.setParticipantRole(org, slug, p4.userId, "designer");
  const tooManyTeams = { ...baseSettings, teamCount: 3 };
  await services.formation.updateTeamSettings(org, slug, tooManyTeams);
  await statusOf(
    () => services.formation.previewTeams(org, slug),
    409,
    "too many teams must stop preview",
  );
  assert.equal(
    (
      await pool.query(
        `SELECT count(*)::int AS n FROM event_teams WHERE event_id=$1::bigint`,
        [eventId],
      )
    ).rows[0].n,
    0,
  );
  await services.formation.updateTeamSettings(org, slug, baseSettings);

  const inputSettings = {
    inputs: [
      { kind: "concept", count: 2 },
      { kind: "color", count: 2 },
      { kind: "sentence", count: 1 },
    ],
    deadline: "2999-01-01T10:00",
  };
  await services.inputs.updateCreativeInputSettings(org, slug, inputSettings);
  await services.inputs.submitCreativeInputs(p1, slug, {
    values: ["A", "B", "Mavi", "Sarı", "Bir cümle"],
  });
  const changedSettings = { ...inputSettings, inputs: [
    { kind: "concept", count: 3 },
    { kind: "color", count: 2 },
    { kind: "sentence", count: 1 },
  ] };
  await services.inputs.updateCreativeInputSettings(org, slug, changedSettings);
  const studentInput = await services.inputs.getCreativeInputs(p1, slug);
  assert.deepEqual(studentInput.own.entries, [
    { kind: "concept", values: ["A", "B"] },
    { kind: "color", values: ["Mavi", "Sarı"] },
    { kind: "sentence", values: ["Bir cümle"] },
  ]);
  assert.deepEqual(studentInput.own.missingInputs, [{ kind: "concept", count: 1 }]);
  const adminInput = await services.inputs.getCreativeInputs(org, slug);
  assert.deepEqual(adminInput.missing.find((person) => person.userId === p1.userId)?.missingInputs,
    [{ kind: "concept", count: 1 }], "organizer sees the same type-specific missing answer");
  await services.inputs.submitCreativeInputs(p1, slug, {
    values: [
      { kind: "concept", values: ["A", "B", "C"] },
      { kind: "color", values: ["Mavi", "Sarı"] },
      { kind: "sentence", values: ["Bir cümle"] },
    ],
  });
  assert.deepEqual((await services.inputs.getCreativeInputs(p1, slug)).own.missingInputs, []);
  const savedResponse = await pool.query(
    `SELECT values FROM event_team_input_responses WHERE event_id=$1::bigint AND user_id=$2`,
    [eventId, p1.userId],
  );
  assert.deepEqual(
    savedResponse.rows[0].values,
    [
      { kind: "concept", values: ["A", "B", "C"] },
      { kind: "color", values: ["Mavi", "Sarı"] },
      { kind: "sentence", values: ["Bir cümle"] },
    ],
    "settings changes preserve values under their original input kinds",
  );
  await services.inputs.updateCreativeInputSettings(org, slug, inputSettings);
  await services.inputs.updateCreativeInputSettings(org, slug, {
    ...inputSettings,
    deadline: "2000-01-01T10:00",
  });
  await statusOf(
    () =>
      services.inputs.submitCreativeInputs(p2, slug, {
        values: ["A", "B", "Mavi", "Sarı", "Bir cümle"],
      }),
    409,
    "server deadline must reject a late response",
  );
  await services.inputs.updateCreativeInputSettings(org, slug, inputSettings);
  await statusOf(
    () =>
      services.inputs.submitCreativeInputs(p2, slug, {
        values: ["bad\0value", "B", "Mavi", "Sarı", "Bir cümle"],
      }),
    400,
    "NUL text must be a 400",
  );
  await services.inputs.submitCreativeInputs(p2, slug, {
    values: ["C", "D", "Yeşil", "Mor", "Başka bir cümle"],
  });
  const deadlineRace = await Promise.allSettled([
    services.inputs.updateCreativeInputSettings(org, slug, {
      ...inputSettings,
      deadline: "2000-01-01T10:00",
    }),
    services.inputs.submitCreativeInputs(p3, slug, {
      values: ["E", "F", "Turuncu", "Gri", "Üçüncü cümle"],
    }),
  ]);
  assert.ok(
    deadlineRace.every(
      (result) =>
        result.status === "fulfilled" ||
        services.toJsonErrorResponse(result.reason).status === 409,
    ),
    "input/deadline race returns success or 409 without a server error",
  );
  await services.inputs.updateCreativeInputSettings(org, slug, inputSettings);

  const hiddenTheme = "SYNTHETIC_PRIVATE_THEME_7F4A";
  const jamBase = {
    theme: hiddenTheme,
    description: "Synthetic hidden description",
    rules: "Synthetic public rules",
    opensAt: null,
    startsAt: "2999-01-01T10:00",
    endsAt: null,
  };
  await services.jam.updateJamSettings(org, slug, jamBase);
  const noTeamWorkspace = await services.workspace.getTeamWorkspace(p1, slug);
  assert.equal(noTeamWorkspace.noTeam, true, "a participant without a team can open their input page");
  assert.equal(noTeamWorkspace.team, null);
  const noTeamJam = await services.jam.getJamDashboard(p1, slug);
  assert.equal(noTeamJam.settings.themeVisible, false, "a teamless participant/instructor sees no unrevealed theme");
  assert.equal("theme" in noTeamJam.settings, false);
  await services.jam.updateJamSettings(org, slug, { ...jamBase, opensAt: "2999-01-01T10:00" });
  await statusOf(() => services.jam.updateJamSettings(org, slug, { ...jamBase, endsAt: "2999-01-01T09:00" }), 400,
    "an end time before a scheduled start is invalid");
  await services.jam.updateJamSettings(org, slug, { ...jamBase, opensAt: "2999-01-01T10:00", endsAt: "2999-01-02T10:00" });
  await services.jam.updateJamSettings(org, slug, jamBase);
  const preview = await services.formation.previewTeams(org, slug);
  assert.equal(preview.assignments.length, 2);
  assert.ok(preview.assignments.every((team) => team.members.length === 2));
  assert.ok(
    preview.assignments.every(
      (team) =>
        team.members.filter((member) => member.roleType === "programmer")
          .length === 1,
    ),
  );
  assert.ok(
    preview.assignments.every(
      (team) =>
        team.members.filter((member) => member.roleType === "designer")
          .length === 1,
    ),
  );
  await services.formation.finalizeTeams(org, slug, preview.previewId);
  await statusOf(
    () => services.formation.finalizeTeams(org, slug, preview.previewId),
    409,
    "a preview can be finalized once",
  );
  const redistribution = await services.formation.previewTeams(org, slug);
  await statusOf(
    () => services.formation.finalizeTeams(org, slug, redistribution.previewId),
    400,
    "a second distribution requires a recorded reason",
  );
  await services.formation.finalizeTeams(org, slug, redistribution.previewId, "Synthetic first rebalance");
  const firstTeams = (await services.formation.getTeamManagement(org, slug))
    .teams;
  assert.equal(firstTeams.length, 2);
  assert.ok(firstTeams.every((team) => !("email" in team.members[0])), "team member responses omit email addresses");
  const distributionHistory = (await services.formation.getTeamManagement(org, slug)).distributions;
  assert.equal(new Set(distributionHistory.map((item) => item.generation)).size, 2);
  assert.ok(distributionHistory.some((item) => item.reason === "Synthetic first rebalance"));
  await services.workspace.updateTeamProfile(org, slug, firstTeams[0].teamId, {
    name: "Synthetic team profile",
    description: "Visible to teammates",
    emblemShape: "diamond",
    emblemColor: "#2277aa",
  });
  assert.equal(
    (await services.formation.getTeamManagement(org, slug)).teams.find(
      (team) => team.teamId === firstTeams[0].teamId,
    ).name,
    "Synthetic team profile",
  );
  const teammate = participants.find(
    (person) => person.userId === firstTeams[0].members[0].userId,
  );
  await services.workspace.updateTeamProfile(
    teammate,
    slug,
    firstTeams[0].teamId,
    {
      name: "Synthetic teammate edit",
      description: "Updated by member",
      emblemShape: "circle",
      emblemColor: "#2277aa",
    },
  );
  const dbDuplicate = await pool
    .query(
      `INSERT INTO event_team_memberships(event_id,team_id,user_id,role_type)
    VALUES($1::bigint,$2::bigint,$3,$4)`,
      [
        eventId,
        firstTeams[1].teamId,
        firstTeams[0].members[0].userId,
        firstTeams[0].members[0].roleType,
      ],
    )
    .then(
      () => null,
      (error) => error,
    );
  assert.equal(
    dbDuplicate?.code,
    "23505",
    "database unique index blocks a second active team for one participant",
  );
  const activeCount = await pool.query(
    `SELECT count(*)::int AS n,count(DISTINCT user_id)::int AS users FROM event_team_memberships WHERE event_id=$1::bigint AND active`,
    [eventId],
  );
  assert.equal(activeCount.rows[0].n, 4);
  assert.equal(activeCount.rows[0].users, 4);
  const unread = await services.jam.getJamDashboard(p1, slug);
  assert.equal(unread.settings.themeVisible, false);
  assert.equal("theme" in unread.settings, false);
  assert.equal(JSON.stringify(unread).includes(hiddenTheme), false);
  const outboxBeforeReveal = await pool.query(
    `SELECT body_text FROM email_outbox WHERE event_id=$1::bigint`,
    [eventId],
  );
  assert.ok(
    outboxBeforeReveal.rows.every(
      (row) => !row.body_text.includes(hiddenTheme),
    ),
    "theme text must not enter notifications",
  );
  const memberA = firstTeams[0].members[0],
    memberB = firstTeams[1].members[0],
    oldTeamA = String(firstTeams[0].teamId),
    oldTeamB = String(firstTeams[1].teamId);
  await statusOf(
    () => services.workspace.writeTeamTask(p1, slug, { title: "Too early" }),
    409,
    "team writing before start must return 409",
  );
  const openingRace = await Promise.allSettled([
    services.jam.updateJamSettings(org, slug, {
      ...jamBase,
      opensAt: "2000-01-01T10:00",
      startsAt: "2000-01-01T10:00",
    }),
    services.jam.updateJamSettings(org, slug, {
      ...jamBase,
      opensAt: "2999-01-02T10:00",
      startsAt: "2000-01-01T10:00",
    }),
    services.jam.getJamDashboard(p1, slug),
  ]);
  assert.ok(openingRace.slice(0, 2).every((result) => result.status === "fulfilled" || services.toJsonErrorResponse(result.reason).status === 409),
    "opening time updates racing the reveal return success or conflict, never 5xx");
  if (openingRace[2].status === "fulfilled" && openingRace[2].value.settings.themeVisible)
    assert.ok(Date.parse(openingRace[2].value.settings.opensAt) <= Date.now(), "a racing reveal is visible only after its opening time");
  const startedWithoutEnd = await services.jam.getJamDashboard(p1, slug);
  assert.equal(startedWithoutEnd.settings.endsAt, null);
  await services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    theme: "Synthetic revised theme",
    description: "Revised after the jam started",
    rules: "Revised synthetic rules",
    opensAt: "2000-01-01T10:00",
    startsAt: "2000-01-01T10:00",
  });
  await statusOf(() => services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    opensAt: "2000-01-01T10:00",
    startsAt: "2000-01-01T10:01",
  }), 409, "a started jam cannot move its start time");
  await statusOf(() => services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    opensAt: "2000-01-01T10:00",
    startsAt: null,
  }), 409, "a started jam cannot clear its start time");
  await services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    opensAt: "2000-01-01T10:00",
    startsAt: "2000-01-01T10:00",
    endsAt: "2999-01-02T10:00",
  });
  await statusOf(() => services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    opensAt: "2000-01-01T10:00",
    startsAt: "2000-01-01T10:00",
    endsAt: "2999-01-03T10:00",
  }), 409, "a started jam with an end time requires a reasoned extension");
  await statusOf(() => services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    opensAt: "2000-01-01T10:00",
    startsAt: "2000-01-01T10:00",
    endsAt: "2999-01-01T10:00",
  }), 409, "a started jam cannot shorten its end time");
  const visible = await services.jam.getJamDashboard(p1, slug);
  assert.equal(visible.settings.themeVisible, true);
  assert.equal(visible.settings.theme, hiddenTheme);
  await statusOf(
    () =>
      services.jam.updateJamSettings(org, slug, {
        ...jamBase,
        opensAt: "2999-01-02T10:00",
        startsAt: "2000-01-01T10:00",
        endsAt: "2999-01-02T10:00",
      }),
    409,
    "an open theme cannot be hidden again",
  );
  await statusOf(() => services.jam.updateJamSettings(org, slug, {
    ...jamBase,
    opensAt: null,
    startsAt: "2000-01-01T10:00",
    endsAt: "2999-01-02T10:00",
  }), 409, "an open theme cannot have its opening time cleared");
  const otherTeamUser = participants.find(
    (person) => person.userId === memberB.userId,
  );
  const selectedTeamUser = participants.find(
    (person) => person.userId === memberA.userId,
  );
  await services.workspace.writeTeamTask(selectedTeamUser, slug, {
    title: "Synthetic playable task",
    assigneeUserId: selectedTeamUser.userId,
    status: "todo",
  });
  await services.workspace.addTeamDevlog(
    selectedTeamUser,
    slug,
    "Synthetic progress note",
  );
  await services.workspace.updateTeamRepository(
    selectedTeamUser,
    slug,
    "https://github.com/synthetic-owner/synthetic-game",
  );
  await statusOf(
    () =>
      services.workspace.updateTeamRepository(
        selectedTeamUser,
        slug,
        "https://github.com/synthetic-owner/synthetic-game/",
      ),
    400,
    "GitHub URL must match the verified form",
  );
  await statusOf(() => services.workspace.updateTeamRepository(selectedTeamUser, slug, "https://github.com/../synthetic-game"), 400,
    "GitHub owner cannot consist only of dots");
  await statusOf(() => services.workspace.updateTeamRepository(selectedTeamUser, slug, "https://github.com/synthetic-owner/..."), 400,
    "GitHub repository cannot consist only of dots");
  const otherWorkspace = await services.workspace.getTeamWorkspace(
    otherTeamUser,
    slug,
  );
  assert.equal("email" in otherWorkspace.members[0], false, "workspace team members do not expose email addresses");
  assert.equal(otherWorkspace.tasks.length, 0);
  assert.equal(otherWorkspace.devlogs.length, 0);
  assert.equal(otherWorkspace.repository, null);
  await statusOf(
    () => services.workspace.getTeamWorkspace(jury, slug),
    403,
    "an active jury role cannot read team resources",
  );
  await statusOf(
    () => services.workspace.getTeamWorkspace(outsider, slug),
    404,
    "another event or outsider receives not found",
  );
  assert.equal(
    (await services.jam.getJamDashboard(instructor, slug)).settings.theme,
    hiddenTheme,
    "active instructor sees opened theme",
  );
  await statusOf(
    () => services.workspace.getTeamWorkspace(instructor, slug),
    403,
    "instructors do not inherit task/devlog access",
  );

  const ticket = await services.support.createSupportRequest(
    selectedTeamUser,
    slug,
    { subject: "Synthetic help" },
  );
  const staffTickets = await services.support.getSupportTickets(
    instructor,
    slug,
  );
  assert.equal(staffTickets.tickets.length, 1);
  await services.support.manageSupportRequest(instructor, slug, {
    action: "assign",
    ticketId: ticket.id,
    assignedTo: instructor.userId,
  });
  await services.support.manageSupportRequest(instructor, slug, {
    action: "answer",
    ticketId: ticket.id,
    message: "Synthetic answer",
  });
  await services.support.manageSupportRequest(instructor, slug, {
    action: "close",
    ticketId: ticket.id,
  });
  const closed = (await services.support.getSupportTickets(instructor, slug))
    .tickets[0];
  assert.equal(closed.status, "closed");
  assert.equal(closed.history.length, 4);
  await statusOf(
    () => services.workspace.getTeamWorkspace(instructor, slug),
    403,
    "support access does not expose team tasks or Devlog",
  );

  const staleSettings = {
    ...baseSettings,
    minMembers: 1,
    maxMembers: 3,
    minProgrammers: 0,
    minDesigners: 0,
  };
  await services.formation.updateTeamSettings(org, slug, staleSettings);
  const staleBySetting = await services.formation.previewTeams(org, slug);
  await services.formation.updateTeamSettings(org, slug, {
    ...staleSettings,
    maxMembers: 4,
  });
  await statusOf(
    () => services.formation.finalizeTeams(org, slug, staleBySetting.previewId),
    409,
    "changed settings invalidate preview",
  );
  await services.formation.updateTeamSettings(org, slug, staleSettings);
  const staleByMove = await services.formation.previewTeams(org, slug);
  const firstTeam = (await services.formation.getTeamManagement(org, slug))
    .teams[0];
  const moving = firstTeam.members[0],
    target = (await services.formation.getTeamManagement(org, slug)).teams[1];
  await services.formation.changeTeamMember(org, slug, {
    userId: moving.userId,
    targetTeamId: target.teamId,
    reason: "Synthetic balance adjustment",
  });
  await statusOf(
    () => services.formation.finalizeTeams(org, slug, staleByMove.previewId),
    409,
    "changed active team membership invalidates preview",
  );
  await statusOf(
    () =>
      services.workspace.getTeamWorkspace(
        participants.find((person) => person.userId === moving.userId),
        slug,
        firstTeam.teamId,
      ),
    404,
    "moved member loses previous team access",
  );
  assert.equal(
    (
      await pool.query(
        `SELECT count(*)::int AS n FROM event_team_change_history WHERE event_id=$1::bigint AND user_id=$2 AND reason=$3`,
        [eventId, moving.userId, "Synthetic balance adjustment"],
      )
    ).rows[0].n,
    1,
  );
  const shownChange = (await services.formation.getTeamManagement(org, slug)).changes.find((item) => item.reason === "Synthetic balance adjustment");
  assert.ok(shownChange?.actorName && shownChange?.userName && shownChange?.fromTeamName && shownChange?.toTeamName,
    "organizer history includes actor, person, before, after, time, and reason");

  const refill = await services.formation.previewTeams(org, slug);
  await pool.query(`CREATE FUNCTION synthetic_fail_team_notice() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.message_type='teams_finalized' THEN RAISE EXCEPTION 'synthetic outbox fault'; END IF; RETURN NEW; END $$`);
  await pool.query(
    `CREATE TRIGGER synthetic_fail_team_notice BEFORE INSERT ON email_outbox FOR EACH ROW EXECUTE FUNCTION synthetic_fail_team_notice()`,
  );
  const finalized = await Promise.allSettled([
    services.formation.finalizeTeams(org, slug, refill.previewId, "Synthetic concurrent finalization"),
    services.formation.finalizeTeams(org, slug, refill.previewId, "Synthetic concurrent finalization"),
  ]);
  await pool.query(`DROP TRIGGER synthetic_fail_team_notice ON email_outbox`);
  await pool.query(`DROP FUNCTION synthetic_fail_team_notice()`);
  assert.equal(
    finalized.filter((result) => result.status === "fulfilled").length,
    1,
    "concurrent finalization commits once",
  );
  assert.equal(
    finalized.filter((result) => result.status === "rejected").length,
    1,
    "second finalization is a conflict",
  );
  const currentTeams = (await services.formation.getTeamManagement(org, slug))
    .teams;
  assert.equal(currentTeams.length, 2);
  await services.formation.updateTeamSettings(org, slug, { ...staleSettings, minMembers: 2 });
  await statusOf(() => services.formation.changeTeamMember(org, slug, {
    userId: currentTeams[0].members[0].userId,
    targetTeamId: currentTeams[1].teamId,
    reason: "Synthetic source rule check",
  }), 409, "a transfer that makes the source team deficient is rejected");
  await services.formation.updateTeamSettings(org, slug, staleSettings);
  const refreshedTeams = (await services.formation.getTeamManagement(org, slug)).teams;
  const groupA = refreshedTeams[0],
    groupB = refreshedTeams[1];
  const simultaneous = await Promise.allSettled([
    services.formation.changeTeamMember(org, slug, {
      userId: groupA.members[0].userId,
      targetTeamId: groupB.teamId,
      reason: "Synthetic concurrent move A",
    }),
    services.formation.changeTeamMember(org, slug, {
      userId: groupA.members[1].userId,
      targetTeamId: groupB.teamId,
      reason: "Synthetic concurrent move B",
    }),
  ]);
  assert.equal(
    simultaneous.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    simultaneous.filter((result) => result.status === "rejected").length,
    1,
  );
  assert.ok(
    simultaneous.every(
      (result) =>
        result.status === "fulfilled" ||
        services.toJsonErrorResponse(result.reason).status === 409,
    ),
  );
  const activeMemberships = await pool.query(
    `SELECT count(*)::int AS n,count(DISTINCT user_id)::int AS users FROM event_team_memberships WHERE event_id=$1::bigint AND active`,
    [eventId],
  );
  assert.equal(activeMemberships.rows[0].n, 4);
  assert.equal(
    activeMemberships.rows[0].users,
    4,
    "database keeps at most one active team per event",
  );

  const beforeRemoval = (await services.formation.getTeamManagement(org, slug))
      .teams,
    removeTeam = beforeRemoval.find((team) => team.members.length === 1);
  assert.ok(removeTeam);
  const removeTarget = removeTeam.members[0],
    removedUser = participants.find(
      (person) => person.userId === removeTarget.userId,
    );
  assert.ok(removedUser);
  await services.formation.changeTeamMember(org, slug, {
    userId: removeTarget.userId,
    targetTeamId: null,
    reason: "Synthetic member removal",
  });
  const afterRemoval = await services.workspace.getTeamWorkspace(removedUser, slug);
  assert.equal(afterRemoval.noTeam, true, "a removed participant can still open their input page");
  assert.equal(afterRemoval.tasks.length, 0, "a removed participant cannot access former team tasks");
  await statusOf(() => services.workspace.getTeamWorkspace(removedUser, slug, removeTeam.teamId), 404,
    "removed participant cannot open the former team workspace");
  const removedHistory = await pool.query(
    `SELECT count(*)::int AS n FROM event_team_memberships WHERE event_id=$1::bigint AND user_id=$2 AND active=false`,
    [eventId, removeTarget.userId],
  );
  assert.ok(
    removedHistory.rows[0].n >= 1,
    "removed membership history remains",
  );
  assert.ok((await services.formation.getTeamManagement(org, slug)).endedMemberships.some((item) => item.userId === removeTarget.userId && item.reason === "Synthetic member removal"),
    "organizer can read ended team membership and its reason");
  assert.ok(removeTeam);

  const revokeTarget = participants.find(
    (person) =>
      person.userId !== removeTarget.userId && person.userId !== moving.userId && person.userId !== p1.userId,
  );
  const revokePreview = await services.formation.previewTeams(org, slug);
  const revokeRace = await Promise.allSettled([
    services.formation.finalizeTeams(org, slug, revokePreview.previewId, "Synthetic pre-revocation distribution"),
    services.account.revokeEventRole(
      org,
      slug,
      revokeTarget.userId,
      "participant",
    ),
  ]);
  assert.equal(
    revokeRace[1].status,
    "fulfilled",
    "participant membership revocation completes",
  );
  if (revokeRace[0].status === "rejected")
    assert.equal(
      services.toJsonErrorResponse(revokeRace[0].reason).status,
      409,
      "stale finalization conflicts after revocation",
    );
  await statusOf(
    () => services.workspace.getTeamWorkspace(revokeTarget, slug),
    404,
    "revoked participant loses workspace on the next request",
  );
  const revoked = await pool.query(
    `SELECT count(*)::int AS all_rows,count(*) FILTER(WHERE active)::int AS active_rows
    FROM event_team_memberships WHERE event_id=$1::bigint AND user_id=$2`,
    [eventId, revokeTarget.userId],
  );
  assert.ok(revoked.rows[0].all_rows >= 1);
  assert.equal(
    revoked.rows[0].active_rows,
    0,
    "revocation ends team membership in the same transaction",
  );
  assert.ok(
    (
      await pool.query(
        `SELECT count(*)::int AS n FROM event_team_change_history WHERE event_id=$1::bigint`,
        [eventId],
      )
    ).rows[0].n >= 2,
  );

  const extension = await services.jam.extendJam(org, slug, {
    endsAt: "3000-01-03T10:00",
    reason: "Synthetic schedule adjustment",
  });
  assert.equal(extension.extended, true);
  const extensionHistory = await pool.query(
    `SELECT previous_end::text,next_end::text,reason FROM event_jam_extension_history WHERE event_id=$1::bigint`,
    [eventId],
  );
  assert.equal(extensionHistory.rows.length, 1);
  assert.equal(
    extensionHistory.rows[0].reason,
    "Synthetic schedule adjustment",
  );
  assert.equal((await services.jam.getJamMonitor(org, slug)).history[0].reason, "Synthetic schedule adjustment");
  await statusOf(
    () =>
      services.jam.extendJam(org, slug, {
        endsAt: "2999-01-02T10:00",
        reason: "Synthetic earlier deadline",
      }),
    409,
    "extension cannot move the end backwards",
  );
  const notices = await pool.query(
    `SELECT body_text FROM email_outbox WHERE event_id=$1::bigint`,
    [eventId],
  );
  assert.ok(
    notices.rows.every((row) => !row.body_text.includes(hiddenTheme)),
    "all outbox messages omit the theme",
  );

  await services.formation.updateTeamSettings(org, slug, { ...staleSettings, minMembers: 2 });
  const targetTeam = (await services.formation.getTeamManagement(org, slug)).teams[0];
  for (const member of targetTeam.members) {
    await services.formation.changeTeamMember(org, slug, {
      userId: member.userId,
      targetTeamId: null,
      reason: "Synthetic team repair preparation",
    });
  }
  const emptyTeam = (await services.formation.getTeamManagement(org, slug)).teams.find((team) => team.members.length === 0);
  assert.ok(emptyTeam, "a team can remain below the minimum after member departures");
  const added = await addUser("p5");
  await services.account.assignEventRole(
    org,
    slug,
    added.userId,
    "participant",
  );
  added.eventMemberships.push({
    id: `${eventId}-${added.userId}-participant`,
    eventId,
    eventSlug: slug,
    eventName: name,
    roleCode: "participant",
    status: "active",
  });
  await services.formation.setParticipantRole(
    org,
    slug,
    added.userId,
    "programmer",
  );
  await services.formation.changeTeamMember(org, slug, {
    userId: added.userId,
    targetTeamId: emptyTeam.teamId,
    reason: "Synthetic new participant",
  });
  assert.equal(
    (await services.workspace.getTeamWorkspace(added, slug)).team.teamId,
    emptyTeam.teamId,
    "organizer can add a new active participant with a reason",
  );
  const addedSecond = await addUser("p6");
  await services.account.assignEventRole(org, slug, addedSecond.userId, "participant");
  addedSecond.eventMemberships.push({
    id: `${eventId}-${addedSecond.userId}-participant`,
    eventId,
    eventSlug: slug,
    eventName: name,
    roleCode: "participant",
    status: "active",
  });
  await services.formation.setParticipantRole(org, slug, addedSecond.userId, "designer");
  await services.formation.changeTeamMember(org, slug, {
    userId: addedSecond.userId,
    targetTeamId: emptyTeam.teamId,
    reason: "Synthetic second replacement member",
  });
  assert.equal(
    (await services.workspace.getTeamWorkspace(addedSecond, slug)).team.teamId,
    emptyTeam.teamId,
    "a second individual addition repairs the underfilled team",
  );
  const lastSlotUsers = await Promise.all([addUser("p7"), addUser("p8")]);
  for (const [index, user] of lastSlotUsers.entries()) {
    await services.account.assignEventRole(org, slug, user.userId, "participant");
    user.eventMemberships.push({
      id: `${eventId}-${user.userId}-participant`, eventId, eventSlug: slug, eventName: name, roleCode: "participant", status: "active",
    });
    await services.formation.setParticipantRole(org, slug, user.userId, index ? "designer" : "programmer");
  }
  const lastSlotRace = await Promise.allSettled(lastSlotUsers.map((user, index) => services.formation.changeTeamMember(org, slug, {
    userId: user.userId,
    targetTeamId: emptyTeam.teamId,
    reason: `Synthetic last-place race ${index + 1}`,
  })));
  assert.equal(lastSlotRace.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(lastSlotRace.filter((result) => result.status === "rejected").length, 1);
  assert.ok(lastSlotRace.every((result) => result.status === "fulfilled" || services.toJsonErrorResponse(result.reason).status === 409),
    "simultaneous additions to the last place produce a conflict instead of a server error");
  const lastSlotMemberships = await pool.query(`SELECT count(*)::int AS n FROM event_team_memberships WHERE event_id=$1::bigint AND team_id=$2::bigint AND active`, [eventId, emptyTeam.teamId]);
  assert.equal(lastSlotMemberships.rows[0].n, 3);

  await services.formation.updateTeamSettings(org, slug, { ...staleSettings, minMembers: 1, maxMembers: 4 });
  const otherTeam = (await services.formation.getTeamManagement(org, slug)).teams.find((team) => team.teamId !== emptyTeam.teamId);
  const samePersonRace = await Promise.allSettled([
    services.formation.changeTeamMember(org, slug, { userId: added.userId, targetTeamId: otherTeam.teamId, reason: "Synthetic concurrent placement A" }),
    services.formation.changeTeamMember(org, slug, { userId: added.userId, targetTeamId: emptyTeam.teamId, reason: "Synthetic concurrent placement B" }),
  ]);
  assert.ok(samePersonRace.every((result) => result.status === "fulfilled" || services.toJsonErrorResponse(result.reason).status === 409),
    "concurrent placements for one participant return success or conflict without a server error");
  const finalPlacement = await pool.query(`SELECT count(*)::int AS n FROM event_team_memberships WHERE event_id=$1::bigint AND user_id=$2 AND active`, [eventId, added.userId]);
  assert.equal(finalPlacement.rows[0].n, 1, "a concurrent placement leaves exactly one active membership");
});
