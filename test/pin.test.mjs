import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { checkSale, context, finishTrading, openShift, record } from '../worker/ledger.mjs';
import { starterCatalog } from '../shared/domain.mjs';
import { manage } from '../worker/admin.mjs';
import { correctClosedPayment, salesHistory } from '../worker/history.mjs';
import { pinLogin, saveEmployee, verifyPinSession } from '../worker/pin.mjs';

test('PIN vincula um operador à sua local e grava somente o perfil no Firestore', async t => {
  let now = Date.parse('2026-11-29T08:00:00-03:00');
  t.mock.method(Date, 'now', () => now);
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
  for (const file of ['0001_register.sql', '0002_pin_attempts.sql', '0004_store_raw_stock.sql']) {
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
  const ids = { storeId: 'ingleses', installationId, terminalId: 'caixa-01', shiftId: crypto.randomUUID(), openingCash: 0 };
  const receipt = { action: 'receive-stock', storeId: ids.storeId, receiptId: crypto.randomUUID(), quantity: 10 };
  await assert.rejects(manage(DB, uid, receipt), { code: 'permission-denied' });
  await manage(DB, 'admin', { action: 'catalog', storeId: ids.storeId, revision: 0, catalog: starterCatalog });
  const opened = await openShift(DB, uid, ids);
  assert.equal(opened.stock, undefined);
  const lines = [{ productId: 'promo-2', quantity: 1, flavors: ['nutella', 'baunilha'] }, { productId: 'chocolate', quantity: 1 }];
  await assert.rejects(checkSale(DB, uid, { ...ids, lines }), /Faltan churros/);
  await manage(DB, 'admin', receipt);
  await manage(DB, 'admin', receipt);
  await checkSale(DB, uid, { ...ids, lines });
  const sale = { ...ids, event: { id: crypto.randomUUID(), kind: 'sale', seq: 1, capturedAt: Date.now(), lines, payments: { pix: 2350 } } };
  await record(DB, uid, sale);
  await record(DB, uid, sale);
  const overview = () => manage(DB, 'admin', { action: 'overview', date: opened.date });
  const balances = (await overview()).stores;
  assert.deepEqual(balances.map(store => store.sales.churros), [0, 3]);
  assert.deepEqual(balances[1].sales.fillings.map(f => [f.name, f.quantity]), [
    ['Churro de chocolate', 1], ['Churro de crema de vainilla', 1], ['Churro Nutella', 1]
  ]);
  assert.equal(balances[1].sales.products.reduce((sum, p) => sum + p.amount, 0), 2350);
  assert.deepEqual(balances.map(store => [store.id, store.rawStock]), [['cachoeira', 0], ['ingleses', 7]]);
  const second = { id: crypto.randomUUID(), seq: 2, capturedAt: Date.now() };
  await assert.rejects(record(DB, uid, { ...ids, event: { ...second, kind: 'stock', count: 90, reason: 'Prueba' } }), { code: 'permission-denied' });
  await record(DB, uid, { ...ids, event: { ...second, kind: 'void', saleId: sale.event.id, reason: 'Prueba', restock: false } });
  assert.deepEqual((await overview()).stores[1].sales, { churros: 0, products: [], fillings: [] });
  const paid = { ...sale.event, seq: 3, id: crypto.randomUUID() };
  await record(DB, uid, { ...ids, event: paid });
  await record(DB, uid, { ...ids, event: { id: crypto.randomUUID(), seq: 4, capturedAt: Date.now(), kind: 'close', terminal: { credit: 0, debit: 0, pix: 2350 }, countedCash: 0 } });
  now += 60_000;
  const phone = { ...ids, installationId: crypto.randomUUID(), shiftId: crypto.randomUUID() };
  assert.ok((await context(DB, uid, phone)).stores[0].terminals.some(t => t.id === ids.terminalId));
  const reopened = await openShift(DB, uid, phone);
  assert.equal(reopened.slot, 'mañana');
  assert.equal(reopened.receivedFrom.shiftId, ids.shiftId);
  assert.equal(reopened.totals.sold, 0);
  await assert.rejects(openShift(DB, uid, { ...ids, shiftId: crypto.randomUUID() }), /turno/);
  await record(DB, uid, { ...phone, event: { id: crypto.randomUUID(), seq: 1, capturedAt: now, kind: 'close', terminal: { credit: 0, debit: 0, pix: 2350 }, countedCash: 0 } });
  now = Date.parse('2026-11-29T16:00:00-03:00');
  const evening = { ...ids, shiftId: crypto.randomUUID(), openingCash: 100 };
  const tarde = await openShift(DB, uid, evening);
  assert.equal(tarde.slot, 'tarde');
  assert.equal(tarde.receivedFrom.countedCash, 0);
  await assert.rejects(openShift(DB, uid, { ...ids, installationId: crypto.randomUUID(), shiftId: crypto.randomUUID() }), /turno/);
  const refund = { id: crypto.randomUUID(), seq: 1, capturedAt: now, kind: 'cash-out', amount: 10,
    reason: 'Devolución parcial', origin: { shiftId: opened.id, saleId: paid.id } };
  await record(DB, uid, { ...evening, event: refund });
  await record(DB, uid, { ...evening, event: refund });
  now = Date.parse('2026-11-30T02:59:59-03:00');
  await checkSale(DB, uid, { ...evening, lines });
  now += 1000;
  await finishTrading(DB, now);
  assert.equal((await context(DB, uid, evening)).active.status, 'awaiting-count');
  await assert.rejects(checkSale(DB, uid, { ...evening, lines }), /03:00/);
  await assert.rejects(record(DB, uid, { ...evening, event: { ...sale.event, id: crypto.randomUUID(), capturedAt: now } }), /03:00/);
  const takeover = { action: 'handover-close', ...evening, seq: 2, at: now + 60000, id: crypto.randomUUID(), reason: 'Relevo con arqueo pendiente', countedCash: 80, terminal: { credit: 0, debit: 0, pix: 0 } };
  now += 60000;
  await assert.rejects(manage(DB, uid, takeover), { code: 'permission-denied' });
  await manage(DB, 'admin', takeover);
  const correction = { ...ids, saleId: paid.id, id: crypto.randomUUID(), payments: { cash: 350, debit: 2000 }, reason: 'Revisión del comprobante' };
  await assert.rejects(correctClosedPayment(DB, uid, correction), { code: 'permission-denied' });
  await correctClosedPayment(DB, 'admin', correction);
  await correctClosedPayment(DB, 'admin', correction);
  const history = (period, date) => salesHistory(DB, uid, { storeId: ids.storeId, period, date });
  for (const period of ['day', 'week', 'month', 'all']) {
    const rows = (await history(period, opened.date)).sales;
    assert.equal(rows.length, 2);
    assert.equal(rows.find(r => r.event.id === paid.id).event.corrections.length, 1);
  }
  assert.equal((await history('week', '2026-12-06')).sales.length, 0);
  assert.equal((await history('week', '2026-12-05')).sales.length, 2);
  assert.equal((await history('month', '2026-12-01')).sales.length, 0);
  await assert.rejects(salesHistory(DB, uid, { storeId: 'cachoeira', period: 'all', date: opened.date }), { code: 'permission-denied' });
  const shifts = await manage(DB, 'admin', { action: 'shifts', storeId: ids.storeId, date: opened.date });
  assert.equal(shifts[0].closing.expected, 350);
  assert.equal(shifts[0].closing.terminal.pix, 2350);
  assert.equal(shifts[0].closing.terminalExpected.debit, 2000);
  assert.equal(shifts[0].closing.terminalExpected.pix, 0);
  assert.equal(shifts[0].closing.difference, -350);
  assert.equal(shifts[0].totals.debit, 2000);
  assert.deepEqual(shifts.map(s => s.slot), ['mañana', 'mañana', 'tarde']);
  const daysRequest = { action: 'closure-days', storeId: ids.storeId };
  await assert.rejects(manage(DB, uid, daysRequest), { code: 'permission-denied' });
  const days = await manage(DB, 'admin', daysRequest);
  assert.deepEqual(days.rows.map(row => ({ ...row })), [{ date: opened.date, shifts: 3, closed: 3, sales: 2350 }]);
  assert.equal((await manage(DB, 'admin', { ...daysRequest, before: opened.date })).rows.length, 0);
  assert.equal(shifts[2].closedAt, tarde.cutoff);
  assert.equal(shifts[2].closing.difference, -10);
  assert.equal(shifts[2].closedBy, 'admin');
  assert.equal(shifts[2].totals.cashOut, 10);
  assert.equal(shifts[0].totals.cashOut, 0);
  const spend = { action: 'save-expense', id: crypto.randomUUID(), unit: 'ingleses', date: opened.date,
    description: 'Harina', category: 'Mercadería e insumos', amount: 750 };
  const range = { action: 'expense-report', from: opened.date, to: opened.date };
  await assert.rejects(manage(DB, uid, spend), { code: 'permission-denied' });
  await assert.rejects(manage(DB, uid, range), { code: 'permission-denied' });
  await manage(DB, 'admin', spend);
  await manage(DB, 'admin', spend);
  const common = { ...spend, unit: 'general', id: crypto.randomUUID(), amount: 200 };
  await manage(DB, 'admin', common);
  const finance = await manage(DB, 'admin', range);
  assert.equal(finance.expenses.length, 2);
  assert.equal(finance.sales.find(r => r.unit === 'ingleses').sales, 2350);
  assert.equal(finance.refunds.find(r => r.unit === 'ingleses').amount, 10);
  assert.equal(finance.expenses.reduce((sum,e) => sum + e.amount,0), 950);
  await manage(DB, 'admin', { action: 'void-expense', id: common.id, reason: 'Carga duplicada' });
  assert.equal((await manage(DB, 'admin', range)).expenses.find(e => e.id === common.id).voided.reason, 'Carga duplicada');
  assert.equal((await manage(DB, 'admin', { ...range, from:'2026-12-01', to:'2027-04-30' })).expenses.length, 0);
  await assert.rejects(openShift(DB, uid, { ...ids, shiftId: crypto.randomUUID() }), /08:00/);
  const toggle = { action: 'set-schedule', storeId: ids.storeId, flexible: true };
  await assert.rejects(manage(DB, uid, toggle), { code: 'permission-denied' });
  await manage(DB, 'admin', toggle);
  const manual = { ...ids, shiftId: crypto.randomUUID() };
  assert.equal((await openShift(DB, uid, manual)).flexible, true);
  now += 86400000;
  await finishTrading(DB, now);
  assert.equal((await context(DB, uid, manual)).active.status, 'open');
  await manage(DB, 'admin', { ...toggle, flexible: false });
  await assert.rejects(checkSale(DB, uid, { ...manual, lines }), /03:00/);
  await manage(DB, 'admin', toggle);
  const adjustment = { action: 'adjust-stock', storeId: ids.storeId, receiptId: crypto.randomUUID(),
    mode: 'remove', amount: 1, expected: 4, reason: 'Merma' };
  await assert.rejects(manage(DB, uid, adjustment), { code: 'permission-denied' });
  await manage(DB, 'admin', adjustment);
  await manage(DB, 'admin', adjustment);
  const stock = (await overview()).stores.find(s => s.id === ids.storeId).rawStock;
  assert.equal(stock, 3);
  const waste = { id: crypto.randomUUID(), seq: 1, capturedAt: now, kind: 'waste', quantity: 2, reason: 'Consumo del personal' };
  const beforeWaste = (await context(DB, uid, manual)).active.totals;
  await record(DB, uid, { ...manual, event: waste });
  await record(DB, uid, { ...manual, event: waste });
  const afterWaste = (await context(DB, uid, manual)).active.totals;
  assert.deepEqual(afterWaste, { ...beforeWaste, waste: 2, stockUsed: beforeWaste.stockUsed + 2 });
  assert.equal((await overview()).stores.find(s => s.id === ids.storeId).rawStock, 1);
  const count = { ...adjustment, mode: 'count', amount: 0, receiptId: crypto.randomUUID() };
  await assert.rejects(manage(DB, 'admin', count), /stock cambió/);
  await manage(DB, 'admin', { ...count, expected: 1 });
  await assert.rejects(manage(DB, 'admin', { ...adjustment, receiptId: crypto.randomUUID() }), /supera/);
  await record(DB, uid, { ...manual, event: { id: crypto.randomUUID(), seq: 2, capturedAt: now, kind: 'close', terminal: { credit: 0, debit: 0, pix: 2350 }, countedCash: 0 } });
  await saveEmployee(env, 'admin', 'Bearer admin-token', { ...employee, active: false, pin: '' });
  await assert.rejects(verifyPinSession(env, session.token.slice(4)), { code: 'unauthenticated' });
  for (let attempt = 0; attempt < 12; attempt++) {
    await assert.rejects(pinLogin(env, request, '12345678'), { code: 'unauthenticated' });
  }
  await assert.rejects(pinLogin(env, request, '12345678'), { code: 'resource-exhausted' });
});
