import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { adminPinLogin, manageAdminPin, pinLogin, verifyPinSession } from '../worker/pin.mjs';
import worker from '../worker/index.mjs';

function setup() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE records (kind TEXT, group_id TEXT, id TEXT, value TEXT, revision INTEGER DEFAULT 1, PRIMARY KEY(kind, group_id, id));
    CREATE TABLE mutation_guard (id INTEGER PRIMARY KEY, valid INTEGER CHECK(valid = 1));
    INSERT INTO mutation_guard VALUES (1, 1);
    CREATE TABLE pin_attempts (bucket TEXT PRIMARY KEY, window INTEGER, attempts INTEGER);`);
  function prepare(query, args = []) {
    return { bind: (...values) => prepare(query, values),
      first: async () => sql.prepare(query).get(...args) ?? null,
      all: async () => ({ results: sql.prepare(query).all(...args) }),
      run: async () => sql.prepare(query).run(...args),
      execute: () => sql.prepare(query).run(...args) };
  }
  const env = { POS_PIN_SECRET: 'test-key-'.repeat(8), DB: { prepare, async batch(stmts) {
    sql.exec('BEGIN');
    try { for (const stmt of stmts) stmt.execute(); sql.exec('COMMIT'); }
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  } } };
  const setUser = (id, value) => sql.prepare("INSERT INTO records(kind,group_id,id,value) VALUES ('user','',?,?) ON CONFLICT(kind,group_id,id) DO UPDATE SET value=excluded.value,revision=revision+1").run(id, JSON.stringify(value));
  setUser('administrator-test', { role: 'admin', name: 'Test', active: true, stores: [] });
  setUser('cashier-test', { role: 'cashier', name: 'Test', active: true, stores: [] });
  return { sql, env, setUser };
}
const uid = 'administrator-test';
const request = ip => new Request('https://example.invalid/api/adminPinLogin', { headers: { 'CF-Connecting-IP': ip } });
test('admin PIN is bound to the enrolled device, revoked and role-checked', async () => {
  const { sql, env, setUser } = setup();
  try {
    await assert.rejects(manageAdminPin(env, 'cashier-test', { action: 'enroll' }), { code: 'permission-denied' });
    const enrolled = await manageAdminPin(env, uid, { action: 'enroll' });
    assert.match(enrolled.pin, /^\d{8}$/);
    assert.match(enrolled.deviceKey, /^[a-f0-9]{64}$/);
    const stored = JSON.stringify(sql.prepare("SELECT value FROM records WHERE kind LIKE 'admin-pin%'").all());
    assert.ok(!stored.includes(enrolled.deviceKey));
    const incorrect = String((Number(enrolled.pin) + 1) % 100000000).padStart(8, '0');
    await assert.rejects(adminPinLogin(env, request('1'), { ...enrolled, pin: incorrect }), { code: 'unauthenticated' });
    const otherDevice = enrolled.deviceKey === 'a'.repeat(64) ? 'b'.repeat(64) : 'a'.repeat(64);
    await assert.rejects(adminPinLogin(env, request('1'), { ...enrolled, deviceKey: otherDevice }), { code: 'unauthenticated' });
    await assert.rejects(pinLogin(env, request('1'), enrolled.pin), { code: 'unauthenticated' });
    const { token } = await adminPinLogin(env, request('1'), enrolled);
    assert.equal(await verifyPinSession(env, token.slice(4)), uid);
    for (const [path, data] of [['adminConsole', { action: 'user' }], ['adminConsole', { action: 'employee' }], ['adminPin', { action: 'enroll' }]]) {
      const res = await worker.fetch(new Request('https://example.invalid/api/' + path, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(data) }), env);
      assert.equal(res.status, 403);
    }
    const newDevice = await manageAdminPin(env, uid, { action: 'enroll' });
    await assert.rejects(verifyPinSession(env, token.slice(4)), { code: 'unauthenticated' });
    await assert.rejects(adminPinLogin(env, request('1'), enrolled), { code: 'unauthenticated' });
    const login = await adminPinLogin(env, request('1'), newDevice);
    setUser(uid, { active: false, role: 'admin', adminPinVersion: 1 });
    await assert.rejects(verifyPinSession(env, login.token.slice(4)), { code: 'unauthenticated' });
    setUser(uid, { active: true, role: 'admin', adminPinVersion: 2 });
    await assert.rejects(adminPinLogin(env, request('1'), newDevice), { code: 'unauthenticated' });
    const replacement = await manageAdminPin(env, uid, { action: 'enroll' });
    const replacementLogin = await adminPinLogin(env, request('1'), replacement);
    await manageAdminPin(env, uid, { action: 'revoke' });
    await assert.rejects(verifyPinSession(env, replacementLogin.token.slice(4)), { code: 'unauthenticated' });
    await assert.rejects(adminPinLogin(env, request('1'), replacement), { code: 'unauthenticated' });
  } finally { sql.close(); }
});
test('admin PIN attempts are rate-limited even when changing IP addresses', async () => {
  const { sql, env } = setup();
  try {
    const enrolled = await manageAdminPin(env, uid, { action: 'enroll' });
    const incorrect = String((Number(enrolled.pin) + 1) % 100000000).padStart(8, '0');
    for (let i = 0; i < 12; i++) {
      await assert.rejects(adminPinLogin(env, request(String(i)), { ...enrolled, pin: incorrect }), { code: 'unauthenticated' });
    }
    await assert.rejects(adminPinLogin(env, request('new-ip'), enrolled), { code: 'resource-exhausted' });
  } finally { sql.close(); }
});
