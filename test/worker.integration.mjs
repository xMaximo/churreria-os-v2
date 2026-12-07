import test from 'node:test';
import assert from 'node:assert/strict';
import { businessDate } from '../shared/domain.mjs';

const api = 'http://127.0.0.1:8787';
async function login(email) {
  const result = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulator', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo-Churros-2026!', returnSecureToken: true })
  });
  assert.equal(result.status, 200);
  return (await result.json()).idToken;
}
async function call(name, data, token) {
  const response = await fetch(`${api}/api/${name}`, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {})
  }, body: JSON.stringify(data) });
  return { status: response.status, ...(await response.json()) };
}
test('D1 isola Cachoeira e Ingleses, deduplica concorrência e publica os fechamentos', { timeout: 90000 }, async () => {
  const [admin, cashier, unassigned] = await Promise.all([
    login('admin@churreria.test'), login('caixa@churreria.test'), login('sem-perfil@churreria.test')
  ]);
  const ids = { installationId: 'integration-terminal', storeId: 'cachoeira', terminalId: 'caixa-01', shiftId: 'integration-shift', openingCash: 2100 };
  assert.equal((await call('sessionContext', ids)).status, 401);
  assert.equal((await call('sessionContext', ids, 'invalid-token')).status, 401);
  assert.equal((await call('sessionContext', ids, unassigned)).status, 403);
  assert.equal((await call('adminConsole', { action: 'overview', date: businessDate() }, cashier)).status, 403);
  assert.equal((await call('startShift', { ...ids, storeId: 'ingleses' }, cashier)).status, 403);
  assert.equal((await call('startShift', { ...ids, storeId: 'unidade-03' }, admin)).status, 400);
  const visible = await call('sessionContext', ids, cashier);
  assert.deepEqual(visible.result.stores.map(store => store.name), ['Cachoeira']);
  const visibleAdmin = await call('sessionContext', ids, admin);
  assert.deepEqual(visibleAdmin.result.stores.map(store => store.name), ['Cachoeira', 'Carro de choripán', 'Carrito de playa Milli', 'Carrito de playa Maxi', 'Ponta das Canas', 'Ingleses']);
  const [first, second] = await Promise.all([call('startShift', ids, cashier), call('startShift', ids, cashier)]);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(second.status, 200, JSON.stringify(second));
  assert.deepEqual(first.result, second.result);
  assert.equal((await call('startShift', { ...ids, shiftId: 'duplicate-shift' }, cashier)).status, 400);
  assert.equal((await call('startShift', { ...ids, installationId: 'other-device', shiftId: 'other-shift' }, admin)).status, 400);

  const terminalEdit = { action: 'terminal', storeId: ids.storeId, terminalId: ids.terminalId, name: 'Caja 01', active: false, unbind: true };
  assert.equal((await call('adminConsole', terminalEdit, cashier)).status, 403);
  assert.equal((await call('adminConsole', terminalEdit, admin)).status, 400);
  const revoke = { action: 'user', uid: process.env.DEMO_CASHIER_UID, name: 'Operador de teste',
    email: 'caixa@churreria.test', role: 'cashier', active: false, stores: [] };
  assert.equal((await call('adminConsole', revoke, admin)).status, 400);

  const post = event => call('postOperation', { ...ids, event: { capturedAt: Date.now(), ...event } }, cashier);
  const capturedAt = Date.now();
  const sale = { id: 'sale-1', seq: 1, capturedAt, kind: 'sale', lines: [{ productId: 'promo-2', quantity: 1, flavors: ['tradicional', 'nutella'] }],
    payments: { cash: 600, pix: 900 } };
  const close = { id: 'close-1', seq: 2, capturedAt, kind: 'close', countedCash: 2699, terminal: { credit: 0, debit: 0, pix: 0 }, reason: 'Diferencia conferida' };
  assert.equal((await post(close)).status, 400);
  assert.equal((await post({ ...sale, payments: { cash: 1 } })).status, 400);
  const receipts = await Promise.all([post(sale), post(sale), post(sale)]);
  assert.equal(receipts[0].status, 200, JSON.stringify(receipts));
  assert.deepEqual(receipts[0].result, receipts[1].result);
  assert.deepEqual(receipts[0].result, receipts[2].result);
  assert.equal((await post({ ...sale, payments: { cash: 500, pix: 1000 } })).status, 409);
  assert.equal((await post({ ...sale, id: 'other-sale' })).status, 400);
  assert.equal((await call('postOperation', { ...ids, event: sale }, admin)).status, 403);

  const date = first.result.date;
  const scheduled = await fetch(api + '/cdn-cgi/local/explorer/api/local/scheduled?worker=churreria-os-v2', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cron: '20 6 * * *', scheduled_time: Date.now() + 86_400_000 })
  });
  const scheduleResult = await scheduled.json();
  assert.equal(scheduleResult.result?.outcome, 'ok', JSON.stringify(scheduleResult));
  const overview = () => call('adminConsole', { action: 'overview', date }, admin);
  const before = (await overview()).result.stores.find(store => store.id === ids.storeId).day;
  assert.ok(before.publishedAt);
  assert.ok(before.opened >= 1);
  assert.equal((await post({ ...close, reason: '' })).status, 400);
  const closed = await post(close);
  assert.equal(closed.status, 200, JSON.stringify(closed));
  assert.deepEqual((await post(close)).result, closed.result);
  const shifts = await call('adminConsole', { action: 'shifts', storeId: ids.storeId, date }, admin);
  const shift = shifts.result.find(shift => shift.id === ids.shiftId);
  assert.equal(shift.status, 'closed');
  assert.equal(shift.stock, 118);
  assert.equal(shift.closing.expected, 2700);
  assert.equal(shift.closing.difference, -1);

  const summary = await overview();
  assert.deepEqual(summary.result.stores.map(store => store.name), ['Cachoeira', 'Carro de choripán', 'Carrito de playa Milli', 'Carrito de playa Maxi', 'Ponta das Canas', 'Ingleses']);
  const after = summary.result.stores.find(store => store.id === ids.storeId).day;
  assert.ok(after.totals.gross >= 1500);
  assert.ok(after.closed >= before.closed + 1);
  assert.ok(after.revision >= before.revision + 1);
  assert.ok(after.publishedAt >= before.publishedAt);
  assert.equal((await overview()).result.stores.every(store => store.day.publishedAt), true);
  const events = await call('adminConsole', { action: 'events', ...ids }, admin);
  assert.deepEqual(events.result.map(event => event.id), [sale.id, close.id]);
  assert.equal(events.result[0].items[0].unitPrice, 1500);
  const saved = summary.result.stores.find(store => store.id === ids.storeId);
  const catalog = { action: 'catalog', storeId: 'cachoeira', revision: saved.catalogRevision, catalog: saved.catalog };
  assert.equal((await call('adminConsole', catalog, admin)).status, 200);
  assert.equal((await call('adminConsole', catalog, admin)).status, 400);
  assert.equal((await call('adminConsole', { ...terminalEdit, active: true }, admin)).status, 200);
  assert.equal((await call('adminConsole', revoke, admin)).status, 200);
  assert.equal((await call('sessionContext', ids, cashier)).status, 403);

  const grant = { action: 'user', uid: process.env.DEMO_UNKNOWN_UID, name: 'Operador Ingleses',
    email: 'sem-perfil@churreria.test', role: 'cashier', active: true, stores: ['ingleses'] };
  assert.equal((await call('adminConsole', { ...grant, stores: ['unidade-03'] }, admin)).status, 400);
  assert.equal((await call('adminConsole', grant, admin)).status, 200);
  assert.deepEqual((await call('sessionContext', ids, unassigned)).result.stores.map(store => store.name), ['Ingleses']);
  const audit = await call('adminConsole', { action: 'audit' }, admin);
  assert.deepEqual(new Set(audit.result.map(entry => entry.action)), new Set(['catalog', 'terminal', 'user']));
});
