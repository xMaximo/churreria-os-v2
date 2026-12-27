import test from 'node:test';
import assert from 'node:assert/strict';
import { blankTotals, normalizeEvent, postEvent } from '../shared/domain.mjs';
import { closeReceipt, closeReceiptFor } from '../src/view.mjs';

const shift = { uid: 'employee-test', id: 'receipt-test-id', status: 'open', storeName: 'Ingleses', terminalName: 'Caja 01',
  operator: 'Empleado <test>', date: '2026-12-26', openingCash: 4000, terminalCountRequired: true,
  totals: { ...blankTotals(), gross: 86000, cash: 21000, pix: 21000, debit: 24000, credit: 20000 } };
const event = normalizeEvent({ kind: 'close', id: 'close-test', seq: 45, capturedAt: 1798394640193, blind: true,
  countedCash: 28000, terminal: { credit: 20000, debit: 23000, pix: 22000 }, reason: '<revisar>' });
const { closing } = postEvent(shift, event);
const queued = { ...shift, closing, pendingClose: true, closingCapturedAt: event.capturedAt };
const confirmed = { ...queued, status: 'closed', closedAt: event.capturedAt + 1000 };
test('comprobante solo después del conteo y para la cuenta correcta', () => {
  assert.equal(closeReceiptFor({ shift }, shift.uid), null);
  assert.equal(closeReceiptFor({ shift: queued }, 'otro'), null);
  assert.equal(closeReceiptFor({ shift: queued }, shift.uid, 'otro-turno'), null);
  assert.deepEqual(closeReceiptFor({ shift: queued }, shift.uid), { shift: queued, synced: false });
  assert.deepEqual(closeReceiptFor({ shift: null, lastClose: confirmed }, shift.uid), { shift: confirmed, synced: true });
});
test('compara declaración y sistema en centavos, con diferencias firmadas y datos escapados', () => {
  const html = closeReceipt(queued, false);
  assert.match(html, /pendiente de sincronización/);
  assert.doesNotMatch(html, /Cierre sincronizado/);
  assert.match(html, /26\/12\/2026/);
  assert.match(html, /Empleado &lt;test&gt;/);
  assert.match(html, /&lt;revisar&gt;/);
  assert.match(html, /Efectivo<\/th><td>280,00<\/td><td>250,00<\/td><td class="different">\+30,00/);
  assert.match(html, /Débito<\/th><td>230,00<\/td><td>240,00<\/td><td class="different">−10,00/);
  assert.match(html, /Pix<\/th><td>220,00<\/td><td>210,00<\/td><td class="different">\+10,00/);
  assert.match(html, /Crédito<\/th><td>200,00<\/td><td>200,00<\/td><td class="matched">0,00/);
  assert.match(closeReceipt(confirmed, true), /Cierre sincronizado/);
  assert.match(closeReceipt({ ...queued, error: 'offline' }, false), /Sincronización bloqueada/);
});
test('los cierres antiguos no inventan conteos de POSnet', () => {
  const legacy = { ...confirmed, closing: { countedCash: 25000, expected: 25000, difference: 0 } };
  const html = closeReceipt(legacy, true);
  assert.match(html, /Arqueo de efectivo registrado/);
  assert.match(html, /Pix<\/th><td>—<\/td><td>—/);
  assert.doesNotMatch(html, /Los cuatro medios cuadran/);
  const equal = { ...confirmed, closing: { ...closing, countedCash: 25000, terminal: { ...closing.terminalExpected } } };
  assert.match(closeReceipt(equal, true), /Los cuatro medios cuadran/);
});
