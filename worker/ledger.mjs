import {
  addTotals, blankTotals, correctedSale, shiftSchedule, identifier, normalizeEvent, postEvent, priceLines, requireValue, whole
} from '../shared/domain.mjs';
import { atomic, get, list } from './storage.mjs';

export const shopKey = id => ['store', '', identifier(id)];
export const profileKey = id => ['user', '', id];
export const dateKey = (store, date) => ['day', store, date];
export const shiftKey = (store, id) => ['shift', store, identifier(id)];
export const terminalKey = (store, id) => ['terminal', store, identifier(id)];
function deviceKey(id) { return ['installation', '', identifier(id)]; }
function eventKey(store, shift, id) { return ['event', `${store}/${shift}`, identifier(id)]; }
function registerView(shift) {
  const { stock, openingStock, ...visible } = shift;
  return visible;
}

export async function profile(read, uid, storeId) {
  const user = await read(profileKey(uid));
  requireValue(user?.active && ['admin', 'cashier'].includes(user.role), 'Cuenta sin acceso al sistema.', 'permission-denied');
  requireValue(!storeId || user.role === 'admin' || user.stores.includes(storeId), 'Sin acceso a este local.', 'permission-denied');
  return user;
}

export function emptyDay(date) {
  return { date, totals: blankTotals(), opened: 0, closed: 0, openingCash: 0, countedCash: 0, expectedCash: 0, difference: 0, revision: 0, publishedAt: null };
}
function changedDay(day, changes, now) {
  return { ...day, ...changes, revision: day.revision + 1, updatedAt: now, publishedAt: day.publishedAt === null ? null : now };
}

export async function context(db, uid, { installationId, localShiftId, localStoreId }) {
  const user = await profile(key => get(db, key), uid);
  const [installation, shops] = await Promise.all([
    get(db, deviceKey(installationId)), list(db, 'store')
  ]);
  const allowed = shops.filter(({ id, value }) => value.active && (user.role === 'admin' || user.stores.includes(id)));
  const stores = await Promise.all(allowed.map(async ({ id, value }) => ({
    id, name: value.name, flexible: !!value.flexible,
    terminals: (await list(db, 'terminal', id))
      .filter(({ value }) => value.active && (!value.installationId || value.installationId === installationId))
      .map(({ id, value }) => ({ id, name: value.name }))
  })));
  let active = null;
  let occupied = false;
  if (installation?.active) {
    const { storeId, shiftId } = installation.active;
    const shift = await get(db, shiftKey(storeId, shiftId));
    if (shift?.uid === uid && allowed.some(store => store.id === storeId)) active = registerView(shift);
    else occupied = true;
  }
  const previous = localShiftId && allowed.some(store => store.id === localStoreId)
    ? await get(db, shiftKey(localStoreId, localShiftId)) : null;
  const closed = previous?.status === 'closed' && previous.installationId === installationId ? registerView(previous) : null;
  return { user: { name: user.name, role: user.role }, stores, active, occupied, closed };
}

export async function openShift(db, uid, input) {
  const storeId = identifier(input.storeId);
  const terminalId = identifier(input.terminalId);
  const shiftId = identifier(input.shiftId);
  const openingCash = whole(input.openingCash);
  const installationId = identifier(input.installationId);
  const storeRow = shopKey(storeId);
  const terminalRow = terminalKey(storeId, terminalId);
  const shiftRow = shiftKey(storeId, shiftId);
  const deviceRow = deviceKey(installationId);
  const now = Date.now();
  const { date, slot: scheduledSlot, handover, cutoff } = shiftSchedule(now);
  const dayRow = dateKey(storeId, date);
  return atomic(db, async tx => {
    const user = await profile(tx.get, uid, storeId);
    const [shop, terminal, existing, device, daily] = await tx.getAll(storeRow, terminalRow, shiftRow, deviceRow, dayRow);
    if (existing) {
      requireValue(existing.uid === uid && existing.installationId === installationId &&
        existing.terminalId === terminalId && existing.openingCash === openingCash,
      'La apertura ya existe con otros datos.', 'already-exists');
      return registerView(existing);
    }
    requireValue(!user.pinDigest || terminalId === 'caixa-01', 'Sin acceso a esta caja.', 'permission-denied');
    requireValue(shop?.active && terminal?.active, 'Local o caja no disponible.', 'failed-precondition');
    requireValue(!device?.active && !terminal.activeShiftId, 'Ya hay un turno en esa caja o dispositivo.', 'failed-precondition');
    requireValue(!terminal.installationId || terminal.installationId === installationId,
      'Caja vinculada a otro dispositivo.', 'failed-precondition');
    requireValue(Array.isArray(shop.catalog) && shop.catalog.length > 0, 'Cargá el catálogo antes de abrir el turno.', 'failed-precondition');
    const flexible = !!shop.flexible;
    const slot = scheduledSlot ?? (flexible ? 'libre' : null);
    requireValue(slot, 'La caja abre a las 08:00. La jornada anterior terminó a las 03:00.');
    const day = daily ?? emptyDay(date);
    const lastInSlot = day.slots?.[slot];
    if (lastInSlot) {
      const previous = await tx.get(shiftKey(storeId, lastInSlot));
      requireValue(previous?.status === 'closed', 'El turno anterior todavía tiene un cierre pendiente.');
    }
    // Existing installations may have opened a shift before store-wide locks existed.
    const terminals = await list(db, 'terminal', storeId);
    for (const row of terminals) {
      const other = await tx.get(terminalKey(storeId, row.id));
      requireValue(!other?.activeShiftId, 'Hay un turno pendiente de entrega en este foodtruck.');
    }
    requireValue(!shop.activeShiftId, 'El turno anterior todavía está abierto.');
    const prior = shop.lastDelivery?.date === date ? shop.lastDelivery : null;
    const shift = { terminalCountRequired: true, flexible, slot, handover, cutoff, receivedFrom: prior,
      id: shiftId, storeId, storeName: shop.name, terminalId, terminalName: terminal.name,
      date, uid, operator: user.name, installationId, status: 'open', openedAt: now,
      openingCash, catalog: shop.catalog, stock: shop.rawStock ?? 0, openingStock: shop.rawStock ?? 0,
      totals: blankTotals(), nextSeq: 1, closing: null
    };
    tx.set(storeRow, { ...shop, activeShiftId: shiftId });
    tx.set(shiftRow, shift);
    tx.set(profileKey(uid), { ...user, activeShiftCount: (user.activeShiftCount ?? 0) + 1 });
    tx.set(terminalRow, { ...terminal, activeShiftId: shiftId, installationId, operatorUid: uid });
    tx.set(deviceRow, { active: { storeId, shiftId } });
    tx.set(dayRow, changedDay(day, { slots: { ...day.slots, [slot]: shiftId }, opened: day.opened + 1, openingCash: day.openingCash + openingCash }, now));
    return registerView(shift);
  });
}

export async function finishTrading(db, now) {
  const stores = await list(db, 'store');
  for (const { id, value } of stores) {
    if (!value.activeShiftId) continue;
    const key = shiftKey(id, value.activeShiftId);
    await atomic(db, async tx => {
      const shift = await tx.get(key);
      if (shift?.status === 'open' && !shift.flexible && shift.cutoff <= now)
        tx.set(key, { ...shift, status: 'awaiting-count', tradingEndedAt: shift.cutoff });
    });
  }
}
export async function checkSale(db, uid, input) {
  const storeId = identifier(input.storeId);
  await profile(key => get(db, key), uid, storeId);
  const [shift, store] = await Promise.all([get(db, shiftKey(storeId, input.shiftId)), get(db, shopKey(storeId))]);
  requireValue(shift?.uid === uid && shift.status !== 'closed' && shift.installationId === input.installationId,
    'Turno no disponible en este dispositivo.', 'permission-denied');
  requireValue(shift.flexible || !shift.cutoff || Date.now() < shift.cutoff, 'La jornada terminó a las 03:00. Completá el arqueo.');
  if (input.kind === 'waste') {
    requireValue(storeId !== 'choripan-playa' && whole(input.quantity, 1, 100000) <= (store.rawStock ?? 0), 'La merma supera el stock disponible.');
    return { ok: true };
  }
  const priced = priceLines(input.lines, shift.catalog);
  requireValue(!priced.items.some(i => i.name.trim().toLowerCase() === 'merma'), 'Actualizá la caja y usá el botón Merma.');
  requireValue(priced.stockUsed <= (store.rawStock ?? 0),
    storeId === 'choripan-playa' ? 'Faltan choripanes para este pedido.' : 'Faltan churros crudos para este pedido. Consultá a administración.');
  return { ok: true };
}

async function originalReceipt(read, storeId, currentId, origin, amount) {
  requireValue(origin.shiftId !== currentId, 'Para una venta de este turno usá Anular en el historial.');
  const key = eventKey(storeId, origin.shiftId, origin.saleId);
  const sale = await read(key);
  requireValue(sale?.kind === 'sale' && !sale.voidedBy && amount <= sale.amount - (sale.cashRefunded ?? 0), 'Venta de origen inválida o importe superior al saldo disponible.');
  return { key, sale };
}
export async function checkRefund(db, uid, input) {
  await profile(key => get(db, key), uid, input.storeId);
  await originalReceipt(key => get(db, key), identifier(input.storeId), identifier(input.shiftId), input.origin, whole(input.amount, 1));
  return { ok: true };
}
async function fingerprint(event) {
  const bytes = new TextEncoder().encode(JSON.stringify(event));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function record(db, uid, input, intervention = false) {
  const storeId = identifier(input.storeId);
  const shiftRow = shiftKey(storeId, input.shiftId);
  const deviceRow = deviceKey(input.installationId);
  return atomic(db, async tx => {
    const [user, shift] = await Promise.all([profile(tx.get, uid, storeId), tx.get(shiftRow)]);
    requireValue(shift && (intervention ? user.role === 'admin' && input.event.kind === 'close' : shift.uid === uid) && shift.installationId === deviceRow[2], 'Turno no disponible en este dispositivo.', 'permission-denied');
    const event = normalizeEvent(input.event, shift.catalog);
    const signature = await fingerprint(event);
    const operation = eventKey(storeId, shift.id, event.id);
    const existing = await tx.get(operation);
    if (existing) {
      requireValue(existing.fingerprint === signature, 'Identificador ya usado con otros datos.', 'already-exists');
      return { id: event.id, seq: event.seq, recordedAt: existing.recordedAt };
    }
    requireValue(event.kind !== 'sale' || !event.items.some(i => i.name.trim().toLowerCase() === 'merma'), 'Usá Merma para registrar esas unidades sin cobro.');
    requireValue(shift.status !== 'closed', 'El servidor ya cerró este turno.', 'failed-precondition');
    requireValue(shift.flexible || !shift.cutoff || event.kind === 'close' || event.capturedAt < shift.cutoff, 'La jornada terminó a las 03:00. Completá el arqueo.');
    requireValue(user.role === 'admin' || (event.kind !== 'stock' && !event.restock),
      'Solo administración puede modificar el inventario.', 'permission-denied');
    requireValue(shift.nextSeq === event.seq, 'Es necesario conciliar la secuencia del dispositivo.', 'failed-precondition');
    const dayRow = dateKey(storeId, shift.date);
    const terminalRow = terminalKey(storeId, shift.terminalId);
    const saleRow = ['void', 'payment-change'].includes(event.kind) ? eventKey(storeId, shift.id, event.saleId) : null;
    const [daily, terminal, device, sale] = await tx.getAll(dayRow, terminalRow, deviceRow, ...(saleRow ? [saleRow] : []));
    requireValue(terminal?.activeShiftId === shift.id && device?.active?.shiftId === shift.id && device.active.storeId === storeId,
      'Es necesario conciliar la vinculación del turno.', 'failed-precondition');
    const day = daily ?? emptyDay(shift.date);
    const now = Date.now();
    const shop = shopKey(storeId);
    const store = await tx.get(shop);
    const before = store.rawStock ?? 0;
    const { stock, totals, delta, closing } = postEvent({ ...shift, stock: before }, event, sale);
    if (stock !== before) tx.set(shop, { ...store, rawStock: stock });
    const audit = { ...event, fingerprint: signature, recordedAt: now, uid, stockBefore: before, stockAfter: stock };
    if (event.origin) {
      const { key, sale: original } = await originalReceipt(tx.get, storeId, shift.id, event.origin, event.amount);
      tx.set(key, { ...original, cashRefunded: (original.cashRefunded ?? 0) + event.amount });
    }
    if (intervention) tx.append(['audit', '', event.id], { uid, at: now, action: 'Cierre por relevo',
      data: { storeId, shiftId: shift.id, reason: event.reason, operator: shift.operator } });
    if (closing) audit.closing = closing;
    tx.set(operation, audit);
    if (saleRow) tx.set(saleRow, event.kind === 'void' ? { ...sale, voidedBy: event.id } : correctedSale(sale, event, user.name));
    const shiftUpdate = { stock, totals, nextSeq: shift.nextSeq + 1, lastRecordedAt: now };
    const dayUpdate = { totals: addTotals(day.totals, delta) };
    if (closing) {
      Object.assign(shiftUpdate, { status: 'closed', closing, closedAt: shift.flexible ? now : Math.min(now, shift.cutoff ?? now), countedAt: now,
        closedBy: uid, intervention: intervention ? { name: user.name, reason: event.reason } : null });
      tx.set(shop, { ...store, activeShiftId: null, lastDelivery: { shiftId: shift.id, date: shift.date, operator: shift.operator, countedCash: closing.countedCash } });
      Object.assign(dayUpdate, {
        closed: day.closed + 1, countedCash: day.countedCash + closing.countedCash,
        expectedCash: day.expectedCash + closing.expected, difference: day.difference + closing.difference
      });
      tx.set(terminalRow, { ...terminal, activeShiftId: null, installationId: null, operatorUid: null, stock });
      tx.set(deviceRow, { active: null });
      const owner = await tx.get(profileKey(shift.uid));
      tx.set(profileKey(shift.uid), { ...owner, activeShiftCount: Math.max(0, (owner.activeShiftCount ?? 1) - 1) });
    }
    tx.set(shiftRow, { ...shift, ...shiftUpdate });
    tx.set(dayRow, changedDay(day, dayUpdate, now));
    return { id: event.id, seq: event.seq, recordedAt: now };
  });
}
