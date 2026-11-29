import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as local from '../src/local.mjs';
import { blankTotals, starterCatalog } from '../functions/domain.mjs';

test('fila durável, exclusão mútua, estorno e fechamento ordenado', async () => {
  const uid = 'cashier';
  const { installationId } = await local.storageReady();
  const options = await Promise.all([local.startIntent(uid, 'unit', 'counter', 3000), local.startIntent(uid, 'unit', 'other', 0)]);
  assert.deepEqual(options[0], options[1]);
  await local.resumeShift(uid, { id: options[0].shiftId, uid, installationId, status: 'open', stock: 10,
    nextSeq: 1, catalog: starterCatalog, openingCash: 3000, totals: blankTotals() });
  let current = await local.state();
  await local.updateDraft(uid, current.revision, [{ productId: 'tradicional', quantity: 1, flavors: [] }]);
  current = await local.state();
  const payload = { kind: 'sale', draftId: current.draft.id, revision: current.revision, payments: { cash: 700 } };
  const results = await Promise.allSettled([local.queue(uid, payload), local.queue(uid, payload)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  const sale = results.find(r => r.status === 'fulfilled').value;
  assert.equal(sale.id, current.draft.id);
  assert.equal((await local.state()).draft, null);
  await local.queue(uid, { kind: 'void', saleId: sale.id, reason: 'teste', restock: true });
  await assert.rejects(() => local.queue(uid, { kind: 'void', saleId: sale.id, reason: 'teste' }), /estorno/);
  await local.queue(uid, { kind: 'close', countedCash: 3000, reason: '' });
  await assert.rejects(() => local.queue(uid, { kind: 'stock', count: 10, reason: 'teste' }), /fechamento/);
  assert.equal(await local.nextPending('other'), null);
  const first = await local.nextPending(uid);
  await assert.rejects(() => local.acknowledge(uid, first.shift.id, { id: first.entry.id, seq: 2, recordedAt: 1 }), /incompatível/);
  for (const expected of ['sale', 'void', 'close']) {
    const { shift, entry } = await local.nextPending(uid);
    assert.equal(entry.raw.kind, expected);
    const receipt = { id: entry.id, seq: entry.seq, recordedAt: 1 };
    await local.acknowledge(uid, shift.id, receipt);
    await local.acknowledge(uid, shift.id, receipt);
  }
  const closed = await local.state();
  assert.equal(closed.shift, null);
  assert.equal(closed.lastClose.status, 'closed');
  assert.equal(closed.lastClose.stock, 10);
  assert.equal((await local.history(closed.lastClose.id)).length, 3);
});
