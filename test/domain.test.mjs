import test from 'node:test';
import assert from 'node:assert/strict';
import { blankTotals, businessDate, dateId, normalizeEvent, postEvent, priceLines, starterCatalog } from '../shared/domain.mjs';
import { parseMoney } from '../src/view.mjs';
import { reportCsv } from '../src/admin-view.mjs';

const base = { id: 'test-sale', seq: 1, capturedAt: 1720000000000 };
const lines = [{ productId: 'promo-2', quantity: 1, flavors: ['baunilha', 'tradicional'] }];
test('cierre a ciegas compara los cuatro medios por separado y exige ceros explícitos', () => {
  const input = { ...base, kind: 'close', blind: true, countedCash: 1350 };
  const shift = { terminalCountRequired: true, openingCash: 1000, totals: { ...blankTotals(), cash: 350, debit: 500, pix: 500 } };
  assert.throws(() => postEvent(shift, normalizeEvent(input)), /POSnet/);
  assert.throws(() => normalizeEvent({ ...input, terminal: { credit: 0, debit: 500 } }), /rango/);
  const { closing } = postEvent(shift, normalizeEvent({ ...input, terminal: { credit: 0, debit: 400, pix: 600 } }));
  assert.equal(closing.difference, 0);
  assert.deepEqual(closing.terminalExpected, { credit: 0, debit: 500, pix: 500 });
  assert.deepEqual(closing.terminal, { credit: 0, debit: 400, pix: 600 });
});
test('preços, sabores e quantidade vêm do catálogo cerrado', () => {
  assert.deepEqual([priceLines(lines, starterCatalog).amount, priceLines(lines, starterCatalog).stockUsed], [1500, 2]);
  assert.throws(() => priceLines([{ ...lines[0], flavors: ['baunilha'] }], starterCatalog), /sabores/);
  assert.throws(() => priceLines([{ ...lines[0], quantity: 1.1 }], starterCatalog), /rango/);
  assert.throws(() => normalizeEvent({ ...base, kind: 'sale', lines, payments: { cash: 1499 } }, starterCatalog), /suma/);
});
test('pagamento misto, retiro de efectivo, anulación e diferença preservam centavos', () => {
  let shift = { openingCash: 3000, stock: 10, totals: blankTotals() };
  const sale = normalizeEvent({ ...base, kind: 'sale', lines, payments: { cash: 550, pix: 950 } }, starterCatalog);
  shift = { ...shift, ...postEvent(shift, sale) };
  assert.equal(shift.stock, 8);
  assert.equal(shift.totals.cash, 550);
  assert.throws(() => postEvent(shift, { kind: 'cash-out', amount: 3551 }), /retiro supera/);
  shift = { ...shift, ...postEvent(shift, { kind: 'cash-out', amount: 1000 }) };
  shift = { ...shift, ...postEvent(shift, { kind: 'void', restock: true }, sale) };
  assert.equal(shift.stock, 10);
  assert.equal(shift.totals.pix, 0);
  assert.equal(shift.totals.voided, 1500);
  assert.throws(() => postEvent(shift, { kind: 'close', countedCash: 1999 }), /motivo/);
  assert.equal(postEvent(shift, { kind: 'close', countedCash: 1999, reason: 'conferido' }).closing.difference, -1);
});
test('datas usam São Paulo e valores de entrada são convertidos sem ponto flutuante', () => {
  assert.equal(businessDate(Date.parse('2026-12-01T02:59:59Z')), '2026-11-30');
  assert.equal(businessDate(Date.parse('2026-12-01T03:00:00Z')), '2026-12-01');
  assert.throws(() => dateId('2026-02-31'), /Fecha/);
  assert.equal(parseMoney('9,90'), 990);
  assert.equal(parseMoney('12.1'), 1210);
  assert.throws(() => parseMoney('1.000,12'), /importe/);
});
test('CSV protege nomes de local contra fórmulas de planilha', () => {
  const csv = reportCsv('2026-11-29', [{ name: '=HYPERLINK("https://example.com")',
    day: { totals: blankTotals(), opened: 1, closed: 1, difference: -3, revision: 2, publishedAt: 1 } }]);
  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example.com""\)"/);
  assert.match(csv, /"-0,03"/);
});
