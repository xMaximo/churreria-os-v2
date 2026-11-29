import { dateId, identifier, label, requireValue, validateProduct, whole } from '../shared/domain.mjs';
import { dateKey, emptyDay, profile, profileKey, shopKey, terminalKey } from './ledger.mjs';
import { atomic, get, list, rows } from './storage.mjs';

export function userId(value) {
  requireValue(typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value), 'UID do Firebase inválido.');
  return value;
}
async function admin(read, uid) {
  requireValue((await profile(read, uid)).role === 'admin', 'Acesso exclusivo da administração.', 'permission-denied');
}
function audit(tx, uid, action, data) {
  tx.append(['audit', '', crypto.randomUUID()], { uid, action, data, at: Date.now() });
}

export async function manage(db, uid, data) {
  await admin(key => get(db, key), uid);
  if (data.action === 'overview') {
    const date = dateId(data.date);
    const [shops, users] = await Promise.all([list(db, 'store'), list(db, 'user')]);
    const stores = await Promise.all(shops.map(async ({ id, value }) => {
      const [day, terminals] = await Promise.all([get(db, dateKey(id, date)), list(db, 'terminal', id)]);
      return {
        id, name: value.name, active: value.active, catalog: value.catalog, catalogRevision: value.catalogRevision ?? 0,
        day: day ?? emptyDay(date), terminals: terminals.map(row => ({ id: row.id, ...row.value }))
      };
    }));
    return { stores, users: users.map(({ id, value: { pinDigest, syncRevision, syncUntil, ...user } }) =>
      ({ uid: id, ...user, pinAccount: Boolean(pinDigest) })) };
  }
  if (data.action === 'shifts') {
    const storeId = identifier(data.storeId);
    const date = dateId(data.date);
    const result = await rows(db, "SELECT id, value FROM records WHERE kind = 'shift' AND group_id = ? AND json_extract(value, '$.date') = ?", storeId, date);
    return result.map(row => row.value).sort((a, b) => b.openedAt - a.openedAt);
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
    requireValue(!targetUid.startsWith('employee-'), 'Edite esta conta pela opção de PIN.');
    const name = label(data.name, 70);
    const email = label(data.email, 254).toLowerCase();
    requireValue(/^[^\s@]+@[^\s@]+$/.test(email), 'E-mail inválido.');
    const role = data.role;
    requireValue(['cashier', 'admin'].includes(role), 'Perfil inválido.');
    requireValue(Array.isArray(data.stores) && data.stores.length <= 2, 'Unidades inválidas.');
    const stores = [...new Set(data.stores.map(identifier))];
    const active = data.active === true;
    requireValue(role === 'admin' || !active || stores.length > 0, 'Selecione pelo menos uma unidade.');
    requireValue(targetUid !== uid || (role === 'admin' && active), 'Seu próprio acesso administrativo precisa permanecer ativo.');
    const target = profileKey(targetUid);
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const previous = await tx.get(target);
      const count = previous?.activeShiftCount ?? 0;
      requireValue(!count || (active && role === previous.role && previous.stores.every(store => stores.includes(store))),
        'A pessoa possui turno aberto. Conclua a sincronização antes de reduzir o acesso.', 'failed-precondition');
      const shops = await tx.getAll(...stores.map(shopKey));
      requireValue(shops.every(Boolean), 'Unidade inválida.');
      tx.set(target, { name, email, role, stores, active, activeShiftCount: count });
      audit(tx, uid, 'user', { targetUid, role, stores, active });
      return { ok: true };
    });
  }
  const shop = shopKey(data.storeId);
  const storeId = shop[2];
  if (data.action === 'store') {
    const name = label(data.name, 70);
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const saved = await tx.get(shop);
      requireValue(saved, 'Unidade inexistente.', 'not-found');
      tx.set(shop, { ...saved, name });
      audit(tx, uid, 'store', { storeId, name });
      return { ok: true };
    });
  }
  if (data.action === 'catalog') {
    requireValue(Array.isArray(data.catalog) && data.catalog.length <= 120, 'Catálogo inválido.');
    const catalog = data.catalog.map(validateProduct);
    requireValue(new Set(catalog.map(p => p.id)).size === catalog.length, 'Há produtos repetidos.');
    requireValue(!catalog.some(p => p.options) || catalog.some(p => p.category === 'churros' && !p.options),
      'Cadastre um sabor para as promoções.');
    return atomic(db, async tx => {
      await admin(tx.get, uid);
      const saved = await tx.get(shop);
      requireValue(saved, 'Unidade inexistente.', 'not-found');
      const revision = saved.catalogRevision ?? 0;
      requireValue(data.revision === revision, 'O catálogo mudou. Atualize os dados antes de editar.', 'failed-precondition');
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
      requireValue(saved, 'Unidade inexistente.', 'not-found');
      requireValue(!terminal?.activeShiftId || (active && data.unbind !== true),
        'Feche o turno antes de desativar ou desvincular o caixa.', 'failed-precondition');
      tx.set(target, { name, active, stock: terminal?.stock ?? 0, activeShiftId: terminal?.activeShiftId ?? null,
        operatorUid: terminal?.operatorUid ?? null, installationId: data.unbind === true ? null : (terminal?.installationId ?? null) });
      audit(tx, uid, 'terminal', { storeId, terminalId: target[2], active, unbound: data.unbind === true });
      return { ok: true };
    });
  }
  requireValue(false, 'Operação de administração desconhecida.');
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
