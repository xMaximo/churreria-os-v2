import { addTotals, correctedSale, correctionFields, dateId, identifier, paymentDelta, requireValue, TERMINAL_METHODS, whole } from '../shared/domain.mjs';
import { dateKey, profile, shiftKey } from './ledger.mjs';
import { atomic, get } from './storage.mjs';

export async function salesHistory(db, uid, input) {
  const storeId = identifier(input.storeId);
  await profile(key => get(db, key), uid, storeId);
  const period = input.period;
  requireValue(['day', 'week', 'month', 'all'].includes(period), 'Período inválido.');
  const date = dateId(input.date);
  let start = date, end = date;
  if (period === 'week') start = new Date(Date.parse(date + 'T00:00:00Z') - 6 * 86400000).toISOString().slice(0, 10);
  if (period === 'month') { start = date.slice(0, 7) + '-01'; end = date.slice(0, 7) + '-31'; }
  const params = [storeId];
  const clauses = [];
  if (period !== 'all') {
    clauses.push("json_extract(s.value, '$.date') BETWEEN ? AND ?");
    params.push(start, end);
  }
  if (input.cursor) {
    clauses.push("(json_extract(e.value,'$.capturedAt'), s.id, e.id) < (?, ?, ?)");
    params.push(whole(input.cursor.time, 1, Number.MAX_SAFE_INTEGER), identifier(input.cursor.shift), identifier(input.cursor.sale));
  }
  const { results } = await db.prepare(`SELECT s.id AS shiftId, json_extract(s.value,'$.date') AS date,
    json_extract(s.value,'$.operator') AS operator, json_extract(s.value,'$.slot') AS slot, json_extract(s.value,'$.status') AS status,
    json_extract(s.value,'$.terminalName') AS terminalName, json_extract(s.value,'$.storeName') AS storeName, e.value AS sale
    FROM records s JOIN records e ON e.kind='event' AND e.group_id=s.group_id || '/' || s.id
    WHERE s.kind='shift' AND s.group_id=? AND json_extract(e.value,'$.kind')='sale'
    ${clauses.map(condition => ' AND ' + condition).join('')}
    ORDER BY json_extract(e.value,'$.capturedAt') DESC, s.id DESC, e.id DESC LIMIT 51`).bind(...params).all();
  const sales = results.slice(0, 50).map(({ sale, ...shift }) => {
    const { id, seq, capturedAt, recordedAt, items, amount, payments, voidedBy, paymentRevision, corrections } = JSON.parse(sale);
    return { shift, event: { kind: 'sale', id, seq, capturedAt, recordedAt, items, amount, payments, voidedBy, paymentRevision, corrections } };
  });
  const last = sales.at(-1);
  return { sales, cursor: results.length > 50 ? { time: last.event.capturedAt, shift: last.shift.shiftId, sale: last.event.id } : null };
}

export async function correctClosedPayment(db, uid, input) {
  const storeId = identifier(input.storeId);
  const shiftRow = shiftKey(storeId, input.shiftId);
  const change = correctionFields(input);
  const saleRow = ['event', storeId + '/' + shiftRow[2], change.saleId];
  const auditRow = ['audit', '', identifier(input.id)];
  return atomic(db, async tx => {
    const user = await profile(tx.get, uid, storeId);
    requireValue(user.role === 'admin', 'Solo administración puede corregir turnos cerrados.', 'permission-denied');
    const [shift, sale, prior] = await tx.getAll(shiftRow, saleRow, auditRow);
    const request = JSON.stringify([uid, storeId, input.shiftId, change]);
    if (prior) {
      requireValue(prior.request === request, 'La corrección ya existe con otros datos.');
      return { ok: true };
    }
    requireValue(shift?.status === 'closed', 'Para un turno abierto, corregí desde su caja.');
    const delta = paymentDelta(sale, change);
    const dayRow = dateKey(storeId, shift.date);
    const day = await tx.get(dayRow);
    const now = Date.now();
    const closing = { ...shift.closing, expected: shift.closing.expected + delta.cash, difference: shift.closing.difference - delta.cash };
    if (closing.terminal) closing.terminalExpected = Object.fromEntries(TERMINAL_METHODS.map(m => [m, shift.totals[m] + delta[m]]));
    tx.set(saleRow, correctedSale(sale, { ...change, capturedAt: now }, user.name));
    tx.set(shiftRow, { ...shift, totals: addTotals(shift.totals, delta), closing });
    tx.set(dayRow, { ...day, totals: addTotals(day.totals, delta), expectedCash: day.expectedCash + delta.cash,
      difference: day.difference - delta.cash, updatedAt: now, revision: day.revision + 1, publishedAt: day.publishedAt ? now : null });
    tx.set(auditRow, { uid, at: now, action: 'Corrección de pago', request,
      data: { storeId, shiftId: shift.id, saleId: sale.id, reason: change.reason, before: sale.payments, after: change.payments } });
    return { ok: true };
  });
}
