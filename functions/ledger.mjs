import { createHash } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import {
  addTotals, blankTotals, businessDate, identifier, normalizeEvent, postEvent, requireValue, whole
} from './domain.mjs';

export const storeRef = id => getFirestore().collection('stores').doc(identifier(id));
export const profileRef = uid => getFirestore().collection('users').doc(uid);
export const installationRef = id => getFirestore().collection('installations').doc(identifier(id));
export const dateRef = (store, date) => store.collection('days').doc(date);

export async function profile(reader, uid, storeId) {
  const user = (await reader.getAll(profileRef(uid)))[0].data();
  requireValue(user?.active && ['admin', 'cashier'].includes(user.role), 'Conta sem acesso ao sistema.', 'permission-denied');
  requireValue(!storeId || user.role === 'admin' || user.stores.includes(storeId), 'Sem acesso a esta unidade.', 'permission-denied');
  return user;
}

export function emptyDay(date) {
  return { date, totals: blankTotals(), opened: 0, closed: 0, openingCash: 0, countedCash: 0, expectedCash: 0, difference: 0, revision: 0, publishedAt: null };
}

function changedDay(day, changes, now) {
  return { ...day, ...changes, revision: day.revision + 1, updatedAt: now, publishedAt: day.publishedAt === null ? null : now };
}

export async function context(uid, { installationId }) {
  const db = getFirestore();
  const user = await profile(db, uid);
  const installation = (await db.getAll(installationRef(installationId)))[0].data();
  let shops = user.role === 'admin'
    ? (await db.collection('stores').get()).docs
    : await Promise.all(user.stores.map(id => storeRef(id).get()));
  shops = shops.filter(shop => shop.exists && shop.data().active);
  const stores = await Promise.all(shops.map(async snap => {
    const terminals = await snap.ref.collection('terminals').get();
    return {
      id: snap.id, name: snap.data().name,
      terminals: terminals.docs.filter(t => t.data().active && (!t.data().installationId || t.data().installationId === installationId))
        .map(t => ({ id: t.id, name: t.data().name, stock: t.data().stock }))
    };
  }));
  let active = null;
  let occupied = false;
  if (installation?.active) {
    const { storeId, shiftId } = installation.active;
    const shift = (await storeRef(storeId).collection('shifts').doc(shiftId).get()).data();
    if (shift?.uid === uid) active = shift;
    else occupied = true;
  }
  return { user: { name: user.name, role: user.role }, stores, active, occupied };
}

export async function openShift(uid, input) {
  const db = getFirestore();
  const store = storeRef(input.storeId);
  const terminalId = identifier(input.terminalId);
  const shiftId = identifier(input.shiftId);
  const openingCash = whole(input.openingCash);
  const installationId = identifier(input.installationId);
  const terminalRef = store.collection('terminals').doc(terminalId);
  const shiftRef = store.collection('shifts').doc(shiftId);
  const deviceRef = installationRef(installationId);
  const now = Date.now();
  const date = businessDate(now);
  const dailyRef = dateRef(store, date);
  return db.runTransaction(async tx => {
    const user = await profile(tx, uid, store.id);
    const [shop, terminal, existing, device, daily] =
      (await tx.getAll(store, terminalRef, shiftRef, deviceRef, dailyRef)).map(snap => snap.data());
    if (existing) {
      requireValue(existing.uid === uid && existing.installationId === installationId &&
        existing.terminalId === terminalId && existing.openingCash === openingCash,
      'A abertura já existe com outros dados.', 'already-exists');
      return existing;
    }
    requireValue(shop?.active && terminal?.active, 'Unidade ou caixa indisponível.', 'failed-precondition');
    requireValue(!device?.active && !terminal.activeShiftId, 'Já existe um turno nesse caixa ou aparelho.', 'failed-precondition');
    requireValue(!terminal.installationId || terminal.installationId === installationId,
      'Caixa vinculado a outro aparelho.', 'failed-precondition');
    requireValue(Array.isArray(shop.catalog) && shop.catalog.length > 0, 'Cadastre o catálogo antes de abrir o turno.', 'failed-precondition');
    const shift = {
      id: shiftId, storeId: store.id, storeName: shop.name, terminalId, terminalName: terminal.name,
      date, uid, operator: user.name, installationId, status: 'open', openedAt: now,
      openingCash, catalog: shop.catalog, stock: terminal.stock, openingStock: terminal.stock,
      totals: blankTotals(), nextSeq: 1, closing: null
    };
    const day = daily ?? emptyDay(date);
    tx.create(shiftRef, shift);
    tx.update(profileRef(uid), { activeShiftCount: (user.activeShiftCount ?? 0) + 1 });
    tx.update(terminalRef, { activeShiftId: shiftId, installationId, operatorUid: uid });
    tx.set(deviceRef, { active: { storeId: store.id, shiftId } }, { merge: true });
    tx.set(dailyRef, changedDay(day, { opened: day.opened + 1, openingCash: day.openingCash + openingCash }, now));
    return shift;
  });
}

export async function record(uid, input) {
  const db = getFirestore();
  const store = storeRef(input.storeId);
  const shiftRef = store.collection('shifts').doc(identifier(input.shiftId));
  const device = installationRef(input.installationId);
  return db.runTransaction(async tx => {
    const user = await profile(tx, uid, store.id);
    const shift = (await tx.get(shiftRef)).data();
    requireValue(shift?.uid === uid && shift.installationId === device.id, 'Turno indisponível neste aparelho.', 'permission-denied');
    const event = normalizeEvent(input.event, shift.catalog);
    const fingerprint = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    const events = shiftRef.collection('events');
    const operationRef = events.doc(event.id);
    const existing = (await tx.get(operationRef)).data();
    if (existing) {
      requireValue(existing.fingerprint === fingerprint, 'Identificador já usado com outros dados.', 'already-exists');
      return { id: event.id, seq: event.seq, recordedAt: existing.recordedAt };
    }
    requireValue(shift.status === 'open', 'O servidor já encerrou este turno.', 'failed-precondition');
    requireValue(shift.nextSeq === event.seq, 'A sequência do aparelho precisa de conciliação.', 'failed-precondition');
    const dailyRef = dateRef(store, shift.date);
    const terminalRef = store.collection('terminals').doc(shift.terminalId);
    const saleRef = event.kind === 'void' ? events.doc(event.saleId) : null;
    const [daySnap, terminalSnap, deviceSnap] = await tx.getAll(dailyRef, terminalRef, device);
    const sale = saleRef ? (await tx.get(saleRef)).data() : null;
    requireValue(terminalSnap.data()?.activeShiftId === shift.id && deviceSnap.data()?.active?.shiftId === shift.id,
      'O vínculo do turno precisa de conciliação.', 'failed-precondition');
    const day = daySnap.data() ?? emptyDay(shift.date);
    const now = Date.now();
    const { stock, totals, delta, closing } = postEvent(shift, event, sale);
    const audit = { ...event, fingerprint, recordedAt: now, uid, stockBefore: shift.stock, stockAfter: stock };
    if (closing) audit.closing = closing;
    tx.create(operationRef, audit);
    if (saleRef) tx.update(saleRef, { voidedBy: event.id });
    const shiftUpdate = { stock, totals, nextSeq: shift.nextSeq + 1, lastRecordedAt: now };
    const dayUpdate = { totals: addTotals(day.totals, delta) };
    if (closing) {
      Object.assign(shiftUpdate, { status: 'closed', closing, closedAt: now });
      Object.assign(dayUpdate, {
        closed: day.closed + 1, countedCash: day.countedCash + closing.countedCash,
        expectedCash: day.expectedCash + closing.expected, difference: day.difference + closing.difference
      });
      tx.update(terminalRef, { activeShiftId: null, operatorUid: null, stock });
      tx.set(device, { active: null }, { merge: true });
      tx.update(profileRef(uid), { activeShiftCount: Math.max(0, (user.activeShiftCount ?? 1) - 1) });
    }
    tx.update(shiftRef, shiftUpdate);
    tx.set(dailyRef, changedDay(day, dayUpdate, now));
    return { id: event.id, seq: event.seq, recordedAt: now };
  });
}
