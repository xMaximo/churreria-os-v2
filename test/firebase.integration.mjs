import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const requireFunctions = createRequire(new URL('../functions/package.json', import.meta.url));
const { initializeApp } = requireFunctions('firebase-admin/app');
const { getFirestore } = requireFunctions('firebase-admin/firestore');
import { publishReports } from '../functions/admin.mjs';

const project = 'demo-churreria-os';
const functions = `http://127.0.0.1:5001/${project}/southamerica-east1`;
async function login(email) {
  const result = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo-Churros-2026!', returnSecureToken: true })
  });
  assert.equal(result.status, 200);
  return (await result.json()).idToken;
}
async function call(name, data, token) {
  const response = await fetch(`${functions}/${name}`, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {})
  }, body: JSON.stringify({ data }) });
  return { status: response.status, ...(await response.json()) };
}
test('transações do Firebase isolam unidades, deduplicam concorrência e publicam o fechamento', { timeout: 110000 }, async () => {
  initializeApp({ projectId: project });
  const [admin, cashier] = await Promise.all([login('admin@churreria.test'), login('caixa@churreria.test')]);
  const ids = { installationId: 'integration-terminal', storeId: 'unidade-01', terminalId: 'caixa-01', shiftId: 'integration-shift', openingCash: 2100 };
  assert.equal((await call('sessionContext', ids)).status, 401);
  assert.equal((await call('adminConsole', { action: 'overview', date: '2026-11-29' }, cashier)).status, 403);
  assert.equal((await call('startShift', { ...ids, storeId: 'unidade-02' }, cashier)).status, 403);
  const visible = await call('sessionContext', ids, cashier);
  assert.deepEqual(visible.result.stores.map(store => store.id), [ids.storeId]);
  const [first, second] = await Promise.all([call('startShift', ids, cashier), call('startShift', ids, cashier)]);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.deepEqual(first.result, second.result);
  assert.equal((await call('startShift', { ...ids, shiftId: 'duplicate-shift' }, cashier)).status, 400);
  assert.equal((await call('startShift', { ...ids, installationId: 'other-device', shiftId: 'other-shift' }, admin)).status, 400);
  const activeTerminalEdit = { action: 'terminal', storeId: ids.storeId, terminalId: ids.terminalId,
    name: 'Caixa 01', active: false, unbind: true };
  assert.equal((await call('adminConsole', activeTerminalEdit, cashier)).status, 403);
  assert.equal((await call('adminConsole', activeTerminalEdit, admin)).status, 400);
  const post = event => call('postOperation', { ...ids, event: { capturedAt: 1720000000000, ...event } }, cashier);
  const sale = { id: 'sale-1', seq: 1, kind: 'sale', lines: [{ productId: 'promo-2', quantity: 1, flavors: ['tradicional', 'nutella'] }],
    payments: { cash: 600, pix: 900 } };
  const close = { id: 'close-1', seq: 2, kind: 'close', countedCash: 2699, reason: 'Diferença conferida' };
  assert.equal((await post(close)).status, 400);
  assert.equal((await post({ ...sale, payments: { cash: 1 } })).status, 400);
  const denied = await fetch(`http://127.0.0.1:8086/v1/projects/${project}/databases/(default)/documents/stores/unidade-01`, {
    headers: { Authorization: `Bearer ${cashier}` }
  });
  assert.equal(denied.status, 403);
  const receipts = await Promise.all([post(sale), post(sale), post(sale)]);
  assert.equal(receipts[0].status, 200, JSON.stringify(receipts));
  assert.deepEqual(receipts[0].result, receipts[1].result);
  assert.deepEqual(receipts[0].result, receipts[2].result);
  assert.equal((await post({ ...sale, payments: { cash: 500, pix: 1000 } })).status, 409);
  assert.equal((await post({ ...sale, id: 'other-sale' })).status, 400);
  assert.equal((await call('postOperation', { ...ids, event: sale }, admin)).status, 403);
  const date = first.result.date;
  await publishReports(date);
  const before = (await getFirestore().doc(`stores/${ids.storeId}/days/${date}`).get()).data();
  assert.equal(before.opened, 1);
  assert.equal(before.closed, 0);
  assert.ok(before.publishedAt);
  assert.equal((await post({ ...close, reason: '' })).status, 400);
  const closed = await post(close);
  assert.equal(closed.status, 200, JSON.stringify(closed));
  assert.deepEqual((await post(close)).result, closed.result);
  const shift = (await getFirestore().doc(`stores/${ids.storeId}/shifts/${ids.shiftId}`).get()).data();
  assert.equal(shift.status, 'closed');
  assert.equal(shift.stock, 118);
  assert.equal(shift.closing.expected, 2700);
  assert.equal(shift.closing.difference, -1);
  const summary = await call('adminConsole', { action: 'overview', date }, admin);
  assert.equal(summary.status, 200, JSON.stringify(summary));
  assert.equal(summary.result.stores.length, 7);
  const day = summary.result.stores.find(store => store.id === ids.storeId).day;
  assert.equal(day.totals.gross, 1500);
  assert.equal(day.closed, 1);
  assert.equal(day.revision, before.revision + 1);
  assert.ok(day.publishedAt >= before.publishedAt);
  const events = await call('adminConsole', { action: 'events', ...ids }, admin);
  assert.deepEqual(events.result.map(event => event.id), [sale.id, close.id]);
  const previousCatalog = summary.result.stores.find(store => store.id === ids.storeId);
  const catalogChange = { action: 'catalog', storeId: ids.storeId, revision: previousCatalog.catalogRevision,
    catalog: previousCatalog.catalog.map(item => item.id === 'promo-2' ? { ...item, price: 1700 } : item) };
  assert.equal((await call('adminConsole', catalogChange, admin)).status, 200);
  assert.equal((await call('adminConsole', catalogChange, admin)).status, 400);
  assert.equal(events.result[0].items[0].unitPrice, 1500);
  const unbound = await call('adminConsole', { ...activeTerminalEdit, active: true }, admin);
  assert.equal(unbound.status, 200, JSON.stringify(unbound));
  const audit = await call('adminConsole', { action: 'audit' }, admin);
  assert.deepEqual(new Set(audit.result.map(entry => entry.action)), new Set(['catalog', 'terminal']));
});
