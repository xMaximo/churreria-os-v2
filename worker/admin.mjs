import { dateId, identifier, label, requireValue, validateProduct, whole } from '../shared/domain.mjs';
import { dateKey, emptyDay, profile, profileKey, record, shiftKey, shopKey, terminalKey } from './ledger.mjs';
import { atomic, get, list, rows } from './storage.mjs';
import { summarizeSales } from '../shared/sales-summary.mjs';
import { writeExpense, expenseReport } from './expenses.mjs';

async function dailySales(db, storeId, date, shiftId = null) {
  const { results } = await db.prepare(`SELECT item.value AS line, product.value AS product, SUM(json_extract(item.value,'$.quantity')) AS quantity
    FROM records AS shift JOIN records AS sale
      ON sale.kind = 'event' AND sale.group_id = shift.group_id || '/' || shift.id
    JOIN json_each(sale.value,'$.items') AS item
    LEFT JOIN json_each(shift.value,'$.catalog') AS product
      ON json_extract(product.value,'$.id') = json_extract(item.value,'$.productId')
    WHERE shift.kind = 'shift' AND shift.group_id = ? AND json_extract(shift.value,'$.date') = ?
      AND json_extract(sale.value,'$.kind') = 'sale' AND json_extract(sale.value,'$.voidedBy') IS NULL
      AND (? IS NULL OR shift.id = ?)
    GROUP BY json_remove(item.value,'$.quantity'), product.value`).bind(storeId, date, shiftId, shiftId).all();
  return summarizeSales(results.map(({ line, product, quantity }) => ({ ...JSON.parse(product), ...JSON.parse(line), quantity })));
}

export function userId(value) {
  requireValue(typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value), 'UID de Firebase inválido.');
  return value;
}
async function admin(read, uid) {
  requireValue((await profile(read, uid)).role === 'admin', 'Acceso exclusivo de administración.', 'permission-denied');
}
function audit(tx, uid, action, data) {
  tx.append(['audit', '', crypto.randomUUID()], { uid, action, data, at: Date.now() });
}

export async function manage(db, uid, data) {
  await admin(key => get(db, key), uid);
  if (data.action === 'expense-report') return expenseReport(db, data);
  if (['save-expense','void-expense'].includes(data.action)) return writeExpense(db, uid, data);
  if (data.action === 'overview') {
    const date = dateId(data.date);
    const [shops, users] = await Promise.all([list(db, 'store'), list(db, 'user')]);
    const stores = await Promise.all(shops.map(async ({ id, value }) => {
      const [day, terminals, sales] = await Promise.all([get(db, dateKey(id, date)), list(db, 'terminal', id), dailySales(db, id, date)]);
      const shifts = await Promise.all(Object.values(day?.slots ?? {}).map(shiftId => get(db, shiftKey(id, shiftId))));
      const schedule = shifts.filter(Boolean).map(s => ({
        slot: s.flexible ? 'libre' : s.slot, operator: s.operator, status: s.status === 'closed' ? 'Cerrado' : !s.flexible && s.cutoff <= Date.now() ? 'Arqueo pendiente' : 'Abierto',
        discrepancy: !!s.receivedFrom && s.openingCash !== s.receivedFrom.countedCash
      }));
      return {
        schedule, id, name: value.name, active: value.active, catalog: value.catalog, catalogRevision: value.catalogRevision ?? 0,
        flexible: !!value.flexible, rawStock: value.rawStock ?? 0, sales, day: day ?? emptyDay(date), terminals: terminals.map(row => ({ id: row.id, ...row.value }))
      };
    }));
    return { stores, users: users.map(({ id, value: { pinDigest, syncRevision, syncUntil, ...user } }) =>
      ({ uid: id, ...user, pinAccount: Boolean(pinDigest) })) };
  }
  if (data.action === 'handover-close') {
    const shift = await get(db, shiftKey(data.storeId, data.shiftId));
    requireValue(shift, 'Turno inexistente.');
    return record(db, uid, { storeId: shift.storeId, shiftId: shift.id, installationId: shift.installationId,
      event: { kind: 'close', id: data.id, seq: data.seq, capturedAt: data.at, countedCash: data.countedCash, terminal: data.terminal, reason: label(data.reason) } }, true);
  }
  if (data.action === 'closure-days') {
    const storeId = identifier(data.storeId);
    const before = data.before ? dateId(data.before) : '9999-12-31';
    const { results } = await db.prepare(`SELECT json_extract(value,'$.date') AS date, COUNT(*) AS shifts,
      SUM(CASE WHEN json_extract(value,'$.status')='closed' THEN 1 ELSE 0 END) AS closed,
      SUM(json_extract(value,'$.totals.gross')-json_extract(value,'$.totals.voided')) AS sales
      FROM records WHERE kind='shift' AND group_id=? AND json_extract(value,'$.date') < ?
      GROUP BY json_extract(value,'$.date') ORDER BY date DESC LIMIT 32`).bind(storeId, before).all();
    return { rows: results.slice(0,31), more: results.length > 31 };
  }
  if (data.action === 'shifts') {
    const storeId = identifier(data.storeId);
    const date = dateId(data.date);
    const result = await rows(db, "SELECT id, value FROM records WHERE kind = 'shift' AND group_id = ? AND json_extract(value, '$.date') = ?", storeId, date);
    return Promise.all(result.map(row => row.value).sort((a, b) => a.openedAt - b.openedAt)
      .map(async shift => ({ ...shift, sales: await dailySales(db, storeId, date, shift.id) })));
  }
  if (data.action === 'events') {
    const group = `${identifier(data.storeId)}/${identifier(data.shiftId)}`;
    const from = whole(data.from ?? 0, 0, 1_000_000);
    const result = await rows(db, `SELECT id, value FROM records WHERE kind = 'event' AND group_id = ?
      AND CAST(json_extract(value, '$.seq') AS INTEGER) > ? ORDER BY CAST(json_extract(value, '$.seq') AS INTEGER) LIMIT 150`, group, from);
    return result.map(({ value: { fingerprint, ...event } }) => event);
  }
  if (data.action === 'audit') {
    const result = await rows(db, "SELECT id, value FROM records WHERE kind = 'audit' ORDER BY CAST(json_extract(value, '$.at') AS INTEGER) DESC LIMIT 100");
    return result.map(row => row.value);
  }
  if (data.action === 'user') {
    const targetUid = userId(data.uid);
    requireValue(!targetUid.startsWith('employee-'), 'Editá esta cuenta desde la opción de PIN.');
    const name = label(data.name, 70);
    const email = label(data.email, 254).toLowerCase();
    requireValue(/^[^\s@]+@[^\s@]+$/.test(email), 'Correo electrónico inválido.');
    const role = data.role;
    requireValue(['cashier', 'admin'].includes(role), 'Perfil inválido.');
    requireValue(Array.isArray(data.stores) && data.stores.length <= 6, 'Locales inválidos.');
    const stores = [...new Set(data.stores.map(identifier))];
    const active = data.active === true;
    requireValue(role === 'admin' || !active || stores.length > 0, 'Seleccioná al menos un local.');
    requireValue(targetUid !== uid || (role === 'admin' && active), 'Tu acceso administrativo debe permanecer activo.');
    const target = profileKey(targetUid);
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const previous = await tx.get(target);
      const count = previous?.activeShiftCount ?? 0;
      requireValue(!count || (active && role === previous.role && previous.stores.every(store => stores.includes(store))),
        'El empleado tiene un turno abierto. Completá la sincronización antes de reducir su acceso.', 'failed-precondition');
      const shops = await tx.getAll(...stores.map(shopKey));
      requireValue(shops.every(Boolean), 'Local inválido.');
      tx.set(target, { name, email, role, stores, active, activeShiftCount: count,
        adminPinVersion: (previous?.adminPinVersion ?? 0) + (previous && (previous.role !== role || previous.active !== active) ? 1 : 0) });
      audit(tx, uid, 'user', { targetUid, role, stores, active });
      return { ok: true };
    });
  }
  const shop = shopKey(data.storeId);
  const storeId = shop[2];
  if (data.action === 'set-schedule') {
    requireValue(typeof data.flexible === 'boolean', 'Horario inválido.');
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const store = await tx.get(shop);
      requireValue(store?.active, 'Puesto no disponible.');
      if (!!store.flexible === data.flexible) return { ok: true };
      tx.set(shop, { ...store, flexible: data.flexible });
      if (store.activeShiftId) {
        const key = shiftKey(storeId, store.activeShiftId);
        const shift = await tx.get(key);
        if (shift?.status === 'open') tx.set(key, { ...shift, flexible: data.flexible });
      }
      audit(tx, uid, 'Horario de turnos', { storeId, flexible: data.flexible });
      return { ok: true };
    });
  }
  if (data.action === 'adjust-stock') {
    const receipt = ['stock-adjustment', storeId, identifier(data.receiptId)];
    const amount = whole(data.amount, 0, 1000000);
    const reason = label(data.reason);
    requireValue(['count','remove'].includes(data.mode), 'Tipo de ajuste inválido.');
    requireValue(data.mode !== 'remove' || amount > 0, 'Ingresá las unidades a retirar.');
    const expected = whole(data.expected, 0, Number.MAX_SAFE_INTEGER);
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const [store, saved] = await tx.getAll(shop, receipt);
      requireValue(store?.active, 'Puesto no disponible.');
      if (saved) {
        requireValue(saved.uid === uid && saved.mode === data.mode && saved.amount === amount && saved.reason === reason && saved.expected === expected, 'Ajuste ya registrado con otros datos.');
        return { ok: true };
      }
      const before = store.rawStock ?? 0;
      requireValue(data.mode !== 'count' || before === expected, 'El stock cambió. Actualizá Administración y volvé a contar.');
      const balance = data.mode === 'count' ? amount : before - amount;
      requireValue(balance >= 0, 'La baja supera el stock disponible.');
      tx.set(shop, { ...store, rawStock: balance });
      const adjustment = { uid, storeId, before, balance, amount, mode: data.mode, expected, reason, at: Date.now() };
      tx.set(receipt, adjustment);
      audit(tx, uid, 'Ajuste de stock', adjustment);
      return { ok: true };
    });
  }
  if (data.action === 'receive-stock') {
    const quantity = whole(data.quantity, 1, 100_000);
    const receipt = ['stock-receipt', storeId, identifier(data.receiptId)];
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const [store, previous] = await tx.getAll(shop, receipt);
      requireValue(store?.active, 'Local no disponible.');
      if (previous) {
        requireValue(previous.uid === uid && previous.quantity === quantity, 'Esta entrada ya fue registrada con otros datos.');
        return { ok: true };
      }
      const balance = whole((store.rawStock ?? 0) + quantity, 0, Number.MAX_SAFE_INTEGER);
      tx.set(shop, { ...store, rawStock: balance });
      tx.set(receipt, { uid, quantity, balance, at: Date.now() });
      audit(tx, uid, 'receive-stock', { storeId, quantity, balance });
      return { ok: true };
    });
  }
  if (data.action === 'store') {
    const name = label(data.name, 70);
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const saved = await tx.get(shop);
      requireValue(saved, 'Local inexistente.', 'not-found');
      tx.set(shop, { ...saved, name });
      audit(tx, uid, 'store', { storeId, name });
      return { ok: true };
    });
  }
  if (data.action === 'catalog') {
    requireValue(Array.isArray(data.catalog) && data.catalog.length <= 120, 'Catálogo inválido.');
    const catalog = data.catalog.map(validateProduct);
    requireValue(new Set(catalog.map(p => p.id)).size === catalog.length, 'Hay productos repetidos.');
    requireValue(!catalog.some(p => p.options) || catalog.some(p => p.category === 'churros' && !p.options),
      'Agregá un sabor para las promociones.');
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const saved = await tx.get(shop);
      requireValue(saved, 'Local inexistente.', 'not-found');
      const revision = saved.catalogRevision ?? 0;
      requireValue(data.revision === revision, 'El catálogo cambió. Actualizá los datos antes de editar.', 'failed-precondition');
      tx.set(shop, { ...saved, catalog, catalogRevision: revision + 1 });
      audit(tx, uid, 'catalog', { storeId, products: catalog.length });
      return { ok: true };
    });
  }
  if (data.action === 'terminal') {
    const target = terminalKey(storeId, data.terminalId);
    const name = label(data.name, 70);
    const active = data.active === true;
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const [saved, terminal] = await tx.getAll(shop, target);
      requireValue(saved, 'Local inexistente.', 'not-found');
      requireValue(!terminal?.activeShiftId || (active && data.unbind !== true),
        'Cerrá el turno antes de desactivar o desvincular la caja.', 'failed-precondition');
      tx.set(target, { name, active, stock: terminal?.stock ?? 0, activeShiftId: terminal?.activeShiftId ?? null,
        operatorUid: terminal?.operatorUid ?? null, installationId: data.unbind === true ? null : (terminal?.installationId ?? null) });
      audit(tx, uid, 'terminal', { storeId, terminalId: target[2], active, unbound: data.unbind === true });
      return { ok: true };
    });
  }
  requireValue(false, 'Operación administrativa desconocida.');
}

export async function publishReports(db, date) {
  const stores = await list(db, 'store');
  await Promise.all(stores.map(({ id }) => atomic(db, async tx => {
    const key = dateKey(id, date);
    const day = (await tx.get(key)) ?? emptyDay(date);
    if (day.publishedAt === null) {
      const now = Date.now();
      tx.set(key, { ...day, publishedAt: now, updatedAt: now });
    }
  })));
}
