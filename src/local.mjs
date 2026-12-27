import { correctedSale, normalizeEvent, postEvent, requireValue, whole } from '../shared/domain.mjs';

const KEY = 'register';
let opening;
function database() {
  if (!opening) opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('churreria-os', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('meta');
      const events = request.result.createObjectStore('events', { keyPath: ['shiftId', 'seq'] });
      events.createIndex('byId', ['shiftId', 'id'], { unique: true });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => { opening = undefined; throw error; });
  return opening;
}
function value(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function readWrite(mode, operation) {
  const db = await database();
  let tx;
  try { tx = db.transaction(['meta', 'events'], mode, { durability: 'strict' }); }
  catch { tx = db.transaction(['meta', 'events'], mode); }
  const finished = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('El almacenamiento local interrumpió la operación.'));
  });
  finished.catch(() => {});
  try {
    const result = await operation(tx.objectStore('meta'), tx.objectStore('events'));
    await finished;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* transaction already finished */ }
    throw error;
  }
}
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
  ? new BroadcastChannel('churreria-register') : null;
const listeners = new Set();
channel?.addEventListener('message', () => listeners.forEach(fn => fn()));
export function observeLocal(fn) { listeners.add(fn); return () => listeners.delete(fn); }
async function write(operation) {
  const result = await readWrite('readwrite', operation);
  channel?.postMessage('changed');
  listeners.forEach(fn => fn());
  return result;
}
const blank = () => ({ installationId: crypto.randomUUID(), revision: 0, intent: null, shift: null, draft: null, lastClose: null });
export function state() {
  return readWrite('readonly', meta => value(meta.get(KEY)));
}
export function storageReady() {
  return write(async meta => {
    const existing = await value(meta.get(KEY));
    if (existing) return existing;
    const initial = blank();
    await value(meta.add(initial, KEY));
    return initial;
  });
}
export function startIntent(uid, storeId, terminalId, openingCash) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    requireValue(!current.shift, 'Este dispositivo ya tiene un turno abierto.');
    if (current.intent) {
      requireValue(current.intent.uid === uid, 'La apertura pendiente pertenece a otra cuenta.');
      return current.intent;
    }
    current.intent = { uid, storeId, terminalId, openingCash: whole(openingCash),
      installationId: current.installationId, shiftId: crypto.randomUUID() };
    await value(meta.put(current, KEY));
    return current.intent;
  });
}
export function clearIntent(shiftId) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    if (current.intent?.shiftId !== shiftId) return;
    current.intent = null;
    await value(meta.put(current, KEY));
  });
}
export function archivedRegisters() {
  return readWrite('readonly', meta => value(meta.getAll(IDBKeyRange.bound('reconcile/', 'reconcile0', false, true))));
}
export function acceptRemoteClose(closed) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    const shift = current.shift;
    if (shift?.id !== closed.id) return;
    // Preserve the old register and its outstanding events for reconciliation.
    if (shift.nextSeq > shift.acknowledged + 1 || current.draft)
      await value(meta.put({ shift, draft: current.draft, closed }, 'reconcile/' + shift.id));
    current.shift = null;
    current.draft = null;
    current.lastClose = closed;
    current.revision++;
    await value(meta.put(current, KEY));
  });
}
export function syncSchedule(uid, id, flexible) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    if (current.shift?.uid !== uid || current.shift.id !== id || !!current.shift.flexible === flexible) return;
    current.shift.flexible = flexible;
    await value(meta.put(current, KEY));
  });
}
export function resumeShift(uid, shift) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    if (current.shift?.id === shift.id) return;
    if (current.lastClose?.id === shift.id && shift.status === 'closed') return;
    requireValue(shift.uid === uid && shift.installationId === current.installationId, 'Turno vinculado a otro dispositivo.');
    requireValue(!current.shift && (!current.intent || current.intent.shiftId === shift.id), 'Hay otro turno en este dispositivo.');
    requireValue(shift.nextSeq === 1 && shift.status !== 'closed', 'Hay operaciones en el servidor. Contactá a administración para conciliar este turno.');
    current.shift = { ...shift, acknowledged: 0, pendingClose: false, error: null };
    current.draft = null;
    current.intent = null;
    current.revision++;
    await value(meta.put(current, KEY));
  });
}
function ownShift(current, uid) {
  requireValue(current.shift && current.shift.uid === uid, 'Abrí el turno para continuar.');
  return current.shift;
}
function writableShift(current, uid) {
  const shift = ownShift(current, uid);
  requireValue(!shift.pendingClose, 'El cierre ya está en la cola de envío.');
  requireValue(!shift.error, 'Resolvé la sincronización pendiente antes de continuar.');
  return shift;
}
export function updateDraft(uid, revision, lines) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    const shift = writableShift(current, uid);
    if (lines.length) {
      requireValue(shift.flexible || !shift.cutoff || Date.now() < shift.cutoff, 'Jornada finalizada. Pasá a Caja para el arqueo.');
      requireValue(shift.flexible || !['mañana','libre'].includes(shift.slot) || Date.now() < shift.handover || current.draft, 'Son las 16:00. Entregá la caja al turno tarde.');
    }
    requireValue(revision === current.revision, 'El pedido cambió en otra pestaña. Revisalo y volvé a intentar.');
    current.draft = lines.length ? { id: current.draft?.id ?? crypto.randomUUID(), lines } : null;
    current.revision++;
    await value(meta.put(current, KEY));
  });
}
export function queue(uid, payload) {
  return write(async (meta, events) => {
    const current = await value(meta.get(KEY));
    const shift = writableShift(current, uid);
    const { kind } = payload;
    requireValue(kind === 'close' || shift.flexible || !shift.cutoff || Date.now() < shift.cutoff, 'La jornada terminó a las 03:00. Completá el arqueo.');
    if (payload.expectedSeq !== undefined) {
      requireValue(payload.expectedSeq === shift.nextSeq, 'El turno cambió en otra pestaña. Revisá los importes y volvé a abrir la operación.');
    }
    if (kind === 'sale') {
      requireValue(current.draft?.id === payload.draftId && current.revision === payload.revision, 'El pedido ya se registró o se modificó. Revisá el carrito.');
    } else if (kind === 'close') {
      requireValue(!current.draft, 'Completá o vaciá el pedido antes de cerrar el turno.');
    }
    const raw = {
      ...payload, id: kind === 'sale' ? current.draft.id : crypto.randomUUID(),
      seq: shift.nextSeq, capturedAt: Date.now()
    };
    if (kind === 'sale') raw.lines = current.draft.lines;
    delete raw.draftId;
    delete raw.revision;
    delete raw.expectedSeq;
    const normalized = normalizeEvent(raw, shift.catalog);
    const original = ['void', 'payment-change'].includes(kind) ? await value(events.index('byId').get([shift.id, normalized.saleId])) : null;
    const { totals, closing } = postEvent({ ...shift, stock: null }, normalized, original?.display);
    const display = { ...normalized, closing };
    await value(events.add({ shiftId: shift.id, seq: raw.seq, id: raw.id, raw, display, recordedAt: null }));
    if (original) {
      if (kind === 'void') original.display.voidedBy = raw.id;
      else original.display = correctedSale(original.display, normalized, shift.operator);
      await value(events.put(original));
    }
    delete shift.stock;
    delete shift.openingStock;
    Object.assign(shift, { totals, nextSeq: shift.nextSeq + 1 });
    if (closing) Object.assign(shift, { pendingClose: true, closing, closingCapturedAt: raw.capturedAt });
    if (kind === 'sale') {
      current.draft = null;
      current.revision++;
    }
    await value(meta.put(current, KEY));
    return display;
  });
}
export function nextPending(uid) {
  return readWrite('readonly', async (meta, events) => {
    const current = await value(meta.get(KEY));
    const shift = current?.shift;
    if (!shift || shift.uid !== uid || shift.acknowledged + 1 >= shift.nextSeq) return null;
    const entry = await value(events.get([shift.id, shift.acknowledged + 1]));
    requireValue(entry, 'La secuencia local está incompleta. Contactá a administración.');
    return { shift, entry };
  });
}
export function acknowledge(uid, shiftId, receipt) {
  return write(async (meta, events) => {
    const current = await value(meta.get(KEY));
    const shift = current.shift;
    if (shift?.uid !== uid || shift.id !== shiftId || receipt.seq <= shift.acknowledged) return;
    const entry = await value(events.get([shift.id, receipt.seq]));
    requireValue(entry?.id === receipt.id && receipt.seq === shift.acknowledged + 1 &&
      Number.isFinite(receipt.recordedAt), 'La confirmación del servidor es incompatible.');
    entry.recordedAt = receipt.recordedAt;
    await value(events.put(entry));
    Object.assign(shift, { acknowledged: receipt.seq, error: null });
    if (entry.raw.kind === 'close') {
      current.lastClose = { ...shift, status: 'closed', closedAt: receipt.recordedAt };
      current.shift = null;
    }
    await value(meta.put(current, KEY));
  });
}
export function syncError(uid, shiftId, seq, error) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    if (current.shift?.uid !== uid || current.shift.id !== shiftId || current.shift.acknowledged >= seq) return;
    current.shift.error = error;
    await value(meta.put(current, KEY));
  });
}
export function history(shiftId, before = 1_000_001, limit = 100) {
  return readWrite('readonly', (_, events) => {
    const range = IDBKeyRange.bound([shiftId, 0], [shiftId, before], false, true);
    return new Promise((resolve, reject) => {
      const rows = [];
      const request = events.openCursor(range, 'prev');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || rows.length >= limit) return resolve(rows);
        rows.push(cursor.value);
        cursor.continue();
      };
    });
  });
}
