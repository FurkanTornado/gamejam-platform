import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const root = fileURLToPath(new URL('../', import.meta.url));
const connectionString = process.env.DATABASE_URL;
assert.ok(connectionString, 'DATABASE_URL must point at the temporary integration database');
assert.ok(process.env.BETTER_AUTH_SECRET && process.env.BETTER_AUTH_SECRET.length >= 32);
process.env.NODE_ENV = 'test';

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
      budget: require(join(root, 'src/lib/budget/budget-service.ts')),
      budgetRepo: require(join(root, 'src/lib/budget/budget-repository.ts')),
      payouts: require(join(root, 'src/lib/payouts/payout-service.ts')),
      toJsonErrorResponse: require(join(root, 'src/lib/errors/http-error.ts')).toJsonErrorResponse,
      closePool: () => require(join(root, 'src/lib/db/pool.ts')).getDatabasePool().end(),
    };
  } finally {
    Module._resolveFilename = resolve;
    if (previous) Module._extensions['.ts'] = previous;
    else delete Module._extensions['.ts'];
  }
}

test('W06 budget and sponsors: exact totals, payout reconciliation, concurrent inventory limit, public privacy, CSV formula safety', async (t) => {
  const services = loadServices();
  const pool = new Pool({ connectionString, max: 12 });
  const run = `bgt-${Date.now().toString(36)}`;
  const users = [];
  const slugA = `bgt-ev-a-${run}`;
  const slugB = `bgt-ev-b-${run}`;

  const evA = (await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2026, 'Synthetic budget event A', '2026-10-20', 'published')
     RETURNING id::text AS id`,
    [slugA, `Bütçe A ${run}`],
  )).rows[0].id;
  const evB = (await pool.query(
    `INSERT INTO events (slug, name, event_year, description, event_date, status)
     VALUES ($1, $2, 2026, 'Synthetic budget event B', '2026-10-21', 'published')
     RETURNING id::text AS id`,
    [slugB, `Bütçe B ${run}`],
  )).rows[0].id;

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

  async function addRole(user, eventId, eventSlug, roleCode) {
    await pool.query(
      `INSERT INTO event_memberships (event_id, user_id, role_code, assigned_by)
       VALUES ($1::bigint, $2, $3, $4)`,
      [eventId, user.userId, roleCode, users[0]],
    );
    user.eventMemberships.push({
      id: `${eventId}-${user.userId}-${roleCode}`,
      eventId,
      eventSlug,
      eventName: eventSlug,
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

  const org = await addUser('org');
  await addRole(org, evA, slugA, 'organizer');
  const orgB = await addUser('orgb');
  await addRole(orgB, evB, slugB, 'organizer');
  const instructor = await addUser('inst');
  await addRole(instructor, evA, slugA, 'instructor');
  const participant = await addUser('part');
  await addRole(participant, evA, slugA, 'participant');

  t.after(async () => {
    try {
      await pool.query(`DELETE FROM audit_logs WHERE actor_user_id = ANY($1::text[])`, [users]);
      // Hide synthetic events so they never affect visitor/archive tests (history tables stay immutable).
      await pool.query(
        `UPDATE events SET status = 'draft', settings = jsonb_set(settings, '{visibility,public}', 'false'::jsonb)
         WHERE id IN ($1::bigint, $2::bigint)`,
        [evA, evB],
      );
    } finally {
      await pool.end();
      await services.closePool();
    }
  });

  // 1. Authorization: only event A organizer sees budget/sponsor amounts
  await expectStatus(() => services.budget.getBudgetDashboard(participant, slugA), 403, 'participant forbidden');
  await expectStatus(() => services.budget.getBudgetDashboard(instructor, slugA), 403, 'instructor forbidden');
  await expectStatus(() => services.budget.getBudgetDashboard(orgB, slugA), 403, 'event B organizer forbidden');

  // 2. Sponsors (cash + in-kind + public projection secrecy)
  const spCash = await services.budget.saveSponsor(org, slugA, {
    name: 'Sentetik Altın Sponsor',
    category: 'Altın',
    websiteUrl: 'https://sponsor.example.invalid',
    supportType: 'cash',
    cashAmountCents: 150050, // 1.500,50 TL
    showOnPublicPage: true,
  });
  await services.budget.saveSponsor(org, slugA, {
    name: 'Sentetik Ayni Sponsor',
    category: 'Mekan',
    supportType: 'in_kind',
    inKindDescription: 'Salon ve ses sistemi',
    inKindValueCents: 500000, // must NOT enter cash totals
    showOnPublicPage: true,
  });
  // Optimistic locking conflict on sponsor
  await expectStatus(() => services.budget.saveSponsor(org, slugA, {
    id: spCash.id, revision: 99, name: 'Eski sürüm', supportType: 'cash', cashAmountCents: 100,
  }), 409, 'stale sponsor revision must return 409');

  const publicSponsors = await services.budgetRepo.listPublicSponsorsForEventSlug(slugA);
  assert.equal(publicSponsors.length, 2);
  const publicJson = JSON.stringify(publicSponsors);
  assert.equal(publicJson.includes('150050'), false, 'public sponsor response must NOT leak cash amount');
  assert.equal(publicJson.includes('500000'), false, 'public sponsor response must NOT leak in-kind value');
  assert.equal(publicJson.includes('Salon ve ses sistemi'), false, 'public sponsor response must NOT leak in-kind description');
  assert.equal(publicJson.includes('cash'), false, 'public sponsor response must NOT leak support type');

  // 3. Budget items & categories (+ formula injection string in note for CSV test)
  const catExpense = await services.budget.saveBudgetCategory(org, slugA, { name: 'Baskı', kind: 'expense' });
  const catIncome = await services.budget.saveBudgetCategory(org, slugA, { name: 'Bilet', kind: 'income' });
  await services.budget.saveBudgetItem(org, slugA, {
    direction: 'income',
    categoryId: catIncome.id,
    title: 'Ek katkı',
    plannedAmountCents: 50000,
    actualAmountCents: 40000,
    itemDate: '2026-10-10',
    note: 'Katkı notu',
  });
  await services.budget.saveBudgetItem(org, slugA, {
    direction: 'expense',
    categoryId: catExpense.id,
    title: '=SUM(A1:A2) Afiş',
    plannedAmountCents: 30000,
    actualAmountCents: 25000,
    itemDate: '2026-10-11',
    note: '+cmd|calc',
  });

  // 4. Catering (20 people * 12500 kuruş = 250000 kuruş, counted once)
  await services.budget.saveCateringItem(org, slugA, {
    title: 'Öğle yemeği',
    personCount: 20,
    unitAmountCents: 12500,
    itemDate: '2026-10-20',
  });

  // 5. Real W03 instructor payout reconciliation (read directly, never duplicated!)
  const training = (await pool.query(
    `INSERT INTO training_sessions (event_id, title, starts_at, location, planned_minutes, created_by)
     VALUES ($1::bigint, 'Sentetik Eğitim', clock_timestamp() + interval '1 day', 'Salon A', 120, $2)
     RETURNING id::text AS id`,
    [evA, org.userId],
  )).rows[0].id;
  await pool.query(
    `INSERT INTO training_staff (event_id, training_id, user_id, role_code)
     VALUES ($1::bigint, $2::bigint, $3, 'instructor')`,
    [evA, training, instructor.userId],
  );
  const payout = (await pool.query(
    `INSERT INTO instructor_payouts (event_id, training_id, staff_user_id, role_code, planned_minutes, status)
     VALUES ($1::bigint, $2::bigint, $3, 'instructor', 120, 'pending')
     RETURNING id::text AS id`,
    [evA, training, instructor.userId],
  )).rows[0].id;
  await services.payouts.setTrainingRate(org, slugA, { roleCode: 'instructor', hourlyRateCents: 30000 });
  await services.payouts.approvePayout(org, slugA, payout, { actualMinutes: 90, explanation: 'Onaylı' });
  const payoutView = await services.payouts.getPayoutDashboard(org, slugA);
  // 90 min * 30000 kuruş/hr = 45000 kuruş
  assert.equal(payoutView.approvedCostCents, 45000);

  // 6. Hand-calculated totals check:
  // Cash income: 150050 (sponsor) + 40000 (manual) = 190050
  // Expense: 25000 (manual) + 250000 (catering) + 45000 (payout) = 320000
  // Balance: 190050 - 320000 = -129950
  const dashboard = await services.budget.getBudgetDashboard(org, slugA);
  assert.equal(dashboard.summary.sponsorCashIncomeCents, 150050);
  assert.equal(dashboard.summary.sponsorInKindValueCents, 500000);
  assert.equal(dashboard.summary.cateringCostCents, 250000);
  assert.equal(dashboard.summary.payoutApprovedCents, 45000);
  assert.equal(dashboard.summary.payoutRecognizedCents, payoutView.approvedCostCents,
    'budget must match instructor_payouts approved cost exactly');
  assert.equal(dashboard.summary.totalIncomeActualCents, 190050);
  assert.equal(dashboard.summary.totalExpenseActualCents, 320000);
  assert.equal(dashboard.summary.balanceActualCents, -129950);

  // 7. CSV formula safety check
  const csv = await services.budget.exportBudgetCsv(org, slugA);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV includes UTF-8 BOM');
  assert.ok(csv.includes('"\'=SUM(A1:A2) Afiş — +cmd|calc (2026-10-11)"'), 'leading = formula must be neutralized');

  // 8. Concurrent inventory over-allocation prevention (capacity = 2; two simultaneous requests for 2 units!)
  const item = await services.budget.saveInventoryItem(org, slugA, {
    name: 'Projeksiyon',
    category: 'Görsel',
    totalQuantity: 2,
  });
  const race = await Promise.allSettled([
    services.budget.allocateInventory(org, slugA, {
      inventoryItemId: item.id,
      targetType: 'area',
      areaName: 'Salon A',
      quantity: 2,
      startsAt: '2026-10-20T10:00',
      endsAt: '2026-10-20T14:00',
    }),
    services.budget.allocateInventory(org, slugA, {
      inventoryItemId: item.id,
      targetType: 'area',
      areaName: 'Salon B',
      quantity: 2,
      startsAt: '2026-10-20T12:00',
      endsAt: '2026-10-20T16:00',
    }),
  ]);
  const fulfilled = race.filter((r) => r.status === 'fulfilled');
  const rejected = race.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'exactly one concurrent allocation may succeed');
  assert.equal(rejected.length, 1, 'second overlapping allocation must be rejected');
  assert.equal(services.toJsonErrorResponse(rejected[0].reason).status, 409);

  // Return first allocation -> now second succeeds!
  await services.budget.returnInventoryAllocation(org, slugA, fulfilled[0].value.id);
  const afterReturn = await services.budget.allocateInventory(org, slugA, {
    inventoryItemId: item.id,
    targetType: 'area',
    areaName: 'Salon B',
    quantity: 2,
    startsAt: '2026-10-20T12:00',
    endsAt: '2026-10-20T16:00',
  });
  assert.ok(afterReturn.id);

  // 9. Audit history is SQL-immutable
  const histDel = await pool.query(`DELETE FROM event_budget_audit_history WHERE event_id = $1::bigint`, [evA]).then(() => null, (e) => e);
  assert.ok(histDel, 'budget audit history must be SQL-immutable');

  await t.test('category direction cannot change while it has entries', async () => {
    await expectStatus(() => services.budget.saveBudgetCategory(org, slugA, {
      id: catExpense.id, revision: 1, name: 'Baskı', kind: 'income',
    }), 409, 'expense category with entries cannot become income');
    await expectStatus(() => services.budget.saveBudgetCategory(org, slugA, {
      id: catIncome.id, revision: 1, name: 'Bilet', kind: 'expense',
    }), 409, 'income category with entries cannot become expense');
    const renamed = await services.budget.saveBudgetCategory(org, slugA, {
      id: catExpense.id, revision: 1, name: 'Baskı işleri', kind: 'expense',
    });
    assert.equal(renamed.revision, 2);
  });

  await t.test('CSV amounts are TL numbers and negative balance stays numeric', async () => {
    const out = await services.budget.exportBudgetCsv(org, slugA);
    assert.ok(out.includes('(TL)'));
    assert.equal(out.includes('kuruş'), false);
    const line = out.split('\r\n').find((l) => l.startsWith('"Kalan bakiye"'));
    assert.equal(line.split(';')[3], '"-1299,50"');
    assert.ok(out.includes('"1500,50"'));
    assert.ok(out.includes('"\'=SUM'), 'user text keeps the formula guard');
  });
});
