import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { context, openShift } from '../worker/ledger.mjs';
import { manage } from '../worker/admin.mjs';
import { pinLogin, saveEmployee, verifyPinSession } from '../worker/pin.mjs';

test('PIN vincula um operador à sua unidade e grava somente o perfil no Firestore', async t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  const DB = {
    prepare(sql) {
      const statement = database.prepare(sql);
      const bind = values => ({
        first: async () => statement.get(...values),
        all: async () => ({ results: statement.all(...values) }),
        run: async () => statement.run(...values)
      });
      return { ...bind([]), bind: (...values) => bind(values) };
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        for (const statement of statements) await statement.run();
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    }
  };
  for (const file of ['0001_register.sql', '0002_pin_attempts.sql']) {
    const sql = await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8');
    database.exec(sql);
  }
  await DB.prepare("INSERT INTO records (kind, group_id, id, value) VALUES ('user', '', 'admin', ?)")
    .bind(JSON.stringify({ name: 'Admin', role: 'admin', active: true, stores: [] })).run();
  const env = { DB, POS_PIN_SECRET: 'a'.repeat(44), FIREBASE_PROJECT_ID: 'demo-test' };
  const request = new Request('https://example.test/api/pinLogin');
  const uid = 'employee-' + crypto.randomUUID();
  const employee = { uid, firstName: 'Ana', lastName: 'Silva', storeId: 'ingleses', active: true, pin: '50293174' };
  const originalFetch = globalThis.fetch;
  let synced;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (typeof url !== 'string' || !url.startsWith('https://firestore.googleapis.com/')) return originalFetch(url, options);
    assert.ok(url.endsWith('/employees/' + uid));
    synced = JSON.parse(options.body).fields;
    return Response.json({});
  });
  await saveEmployee(env, 'admin', 'Bearer admin-token', employee);
  assert.deepEqual(synced, { firstName: { stringValue: 'Ana' }, lastName: { stringValue: 'Silva' },
    storeId: { stringValue: 'ingleses' }, active: { booleanValue: true } });
  const session = await pinLogin(env, request, employee.pin);
  assert.equal(await verifyPinSession(env, session.token.slice(4)), uid);
  const installationId = crypto.randomUUID();
  assert.deepEqual((await context(DB, uid, { installationId })).stores.map(store => store.id), ['ingleses']);
  await assert.rejects(openShift(DB, uid, { installationId, shiftId: crypto.randomUUID(),
    storeId: 'cachoeira', terminalId: 'caixa-01', openingCash: 0 }), { code: 'permission-denied' });
  await assert.rejects(manage(DB, uid, { action: 'overview', date: '2026-11-29' }), { code: 'permission-denied' });
  const admin = await manage(DB, 'admin', { action: 'overview', date: '2026-11-29' });
  assert.equal(admin.users.find(user => user.uid === uid).pinDigest, undefined);
  await saveEmployee(env, 'admin', 'Bearer admin-token', { ...employee, active: false, pin: '' });
  await assert.rejects(verifyPinSession(env, session.token.slice(4)), { code: 'unauthenticated' });
  for (let attempt = 0; attempt < 11; attempt++) {
    await assert.rejects(pinLogin(env, request, '12345678'), { code: 'unauthenticated' });
  }
  await assert.rejects(pinLogin(env, request, '12345678'), { code: 'resource-exhausted' });
});
