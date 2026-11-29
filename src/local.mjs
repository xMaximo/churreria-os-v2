import { normalizeEvent, postEvent, requireValue, whole } from '../functions/domain.mjs';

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
    tx.onabort = () => reject(tx.error ?? new Error('O armazenamento local interrompeu a operação.'));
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
    requireValue(!current.shift, 'Este aparelho já tem um turno aberto.');
    if (current.intent) {
      requireValue(current.intent.uid === uid, 'A abertura pendente pertence a outra conta.');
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
export function resumeShift(uid, shift) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    if (current.shift?.id === shift.id) return;
    if (current.lastClose?.id === shift.id && shift.status === 'closed') return;
    requireValue(shift.uid === uid && shift.installationId === current.installationId, 'Turno vinculado a outro aparelho.');
    requireValue(!current.shift && (!current.intent || current.intent.shiftId === shift.id), 'Há um turno local diferente.');
    requireValue(shift.nextSeq === 1 && shift.status === 'open', 'Há operações no servidor. Procure a administração para conciliar este turno.');
    current.shift = { ...shift, acknowledged: 0, pendingClose: false, error: null };
    current.draft = null;
    current.intent = null;
    current.revision++;
    await value(meta.put(current, KEY));
  });
}
function ownShift(current, uid) {
  requireValue(current.shift && current.shift.uid === uid, 'Abra o turno para continuar.');
  return current.shift;
}
function writableShift(current, uid) {
  const shift = ownShift(current, uid);
  requireValue(!shift.pendingClose, 'O fechamento já está na fila.');
  requireValue(!shift.error, 'Resolva a pendência de sincronização antes de continuar.');
  return shift;
}
export function updateDraft(uid, revision, lines) {
  return write(async meta => {
    const current = await value(meta.get(KEY));
    writableShift(current, uid);
    requireValue(revision === current.revision, 'O pedido mudou em outra aba. Confira e tente novamente.');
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
    if (payload.expectedSeq !== undefined) {
      requireValue(payload.expectedSeq === shift.nextSeq, 'O turno mudou em outra aba. Confira os valores e abra a operação novamente.');
    }
    if (kind === 'sale') {
      requireValue(current.draft?.id === payload.draftId && current.revision === payload.revision, 'Pedido já registrado ou alterado. Confira o carrinho.');
    } else if (kind === 'close') {
      requireValue(!current.draft, 'Finalize ou limpe o pedido para fechar o turno.');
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
    const original = kind === 'void' ? await value(events.index('byId').get([shift.id, normalized.saleId])) : null;
    const { stock, totals, closing } = postEvent(shift, normalized, original?.display);
    const display = { ...normalized, closing, stockBefore: shift.stock, stockAfter: stock };
    await value(events.add({ shiftId: shift.id, seq: raw.seq, id: raw.id, raw, display, recordedAt: null }));
    if (original) {
      original.display.voidedBy = raw.id;
      await value(events.put(original));
    }
    Object.assign(shift, { stock, totals, nextSeq: shift.nextSeq + 1 });
    if (closing) Object.assign(shift, { pendingClose: true, closing });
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
    requireValue(entry, 'A sequência local está incompleta. Procure a administração.');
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
      Number.isFinite(receipt.recordedAt), 'Confirmação do servidor incompatível.');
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
