import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import {
  businessDate, dateId, identifier, label, requireValue, validateProduct, whole
} from './domain.mjs';
import { dateRef, emptyDay, profile, profileRef, storeRef } from './ledger.mjs';

async function admin(reader, uid) {
  requireValue((await profile(reader, uid)).role === 'admin', 'Acesso exclusivo da administração.', 'permission-denied');
}
function storeSettings(shop) {
  return { id: shop.id, name: shop.data().name, active: shop.data().active, catalog: shop.data().catalog, catalogRevision: shop.data().catalogRevision ?? 0 };
}
function audit(tx, db, uid, action, data) {
  tx.create(db.collection('adminAudit').doc(), { uid, action, data, at: Date.now() });
}
export async function manage(uid, data) {
  const db = getFirestore();
  await admin(db, uid);
  if (data.action === 'overview') {
    const date = dateId(data.date);
    const [shops, users] = await Promise.all([db.collection('stores').get(), db.collection('users').get()]);
    const stores = await Promise.all(shops.docs.map(async shop => {
      const [day, terminals] = await Promise.all([dateRef(shop.ref, date).get(), shop.ref.collection('terminals').get()]);
      return { ...storeSettings(shop), day: day.data() ?? emptyDay(date), terminals: terminals.docs.map(doc => ({ id: doc.id, ...doc.data() })) };
    }));
    return { stores, users: users.docs.map(doc => ({ uid: doc.id, ...doc.data() })) };
  }
  if (data.action === 'shifts') {
    const shop = storeRef(data.storeId);
    const date = dateId(data.date);
    const result = await shop.collection('shifts').where('date', '==', date).get();
    return result.docs.map(snap => snap.data()).sort((a, b) => b.openedAt - a.openedAt);
  }
  if (data.action === 'events') {
    const shop = storeRef(data.storeId);
    const shift = shop.collection('shifts').doc(identifier(data.shiftId));
    const from = whole(data.from ?? 0, 0, 1_000_000);
    const events = await shift.collection('events').orderBy('seq').startAfter(from).limit(150).get();
    return events.docs.map(snap => {
      const { fingerprint, ...event } = snap.data();
      return event;
    });
  }
  if (data.action === 'audit') {
    const result = await db.collection('adminAudit').orderBy('at', 'desc').limit(100).get();
    return result.docs.map(snap => snap.data());
  }
  if (data.action === 'user') {
    const account = await getAuth().getUserByEmail(label(data.email, 254).toLowerCase()).catch(error => {
      if (error.code === 'auth/user-not-found') return null;
      throw error;
    });
    requireValue(account, 'Crie a conta no Firebase Authentication antes de conceder acesso.', 'not-found');
    const name = label(data.name, 70);
    const role = data.role;
    requireValue(['cashier', 'admin'].includes(role), 'Perfil inválido.');
    requireValue(Array.isArray(data.stores) && data.stores.length <= 7, 'Unidades inválidas.');
    const stores = [...new Set(data.stores.map(identifier))];
    const active = data.active === true;
    requireValue(role === 'admin' || !active || stores.length > 0, 'Selecione pelo menos uma unidade.');
    requireValue(account.uid !== uid || (role === 'admin' && active), 'Seu próprio acesso administrativo precisa permanecer ativo.');
    const target = profileRef(account.uid);
    return db.runTransaction(async tx => {
      await admin(tx, uid);
      const previous = (await tx.get(target)).data();
      const count = previous?.activeShiftCount ?? 0;
      requireValue(!count || (active && role === previous.role && previous.stores.every(store => stores.includes(store))),
        'A pessoa possui turno aberto. Conclua a sincronização antes de reduzir o acesso.', 'failed-precondition');
      const shops = stores.length ? await tx.getAll(...stores.map(storeRef)) : [];
      requireValue(shops.every(shop => shop.exists), 'Unidade inválida.');
      tx.set(target, { name, email: account.email, role, stores, active, activeShiftCount: count });
      audit(tx, db, uid, 'user', { targetUid: account.uid, role, stores, active });
      return { ok: true };
    });
  }
  const shop = storeRef(data.storeId);
  if (data.action === 'store') {
    const name = label(data.name, 70);
    return db.runTransaction(async tx => {
      await admin(tx, uid);
      const saved = await tx.get(shop);
      requireValue(saved.exists, 'Unidade inexistente.', 'not-found');
      tx.update(shop, { name });
      audit(tx, db, uid, 'store', { storeId: shop.id, name });
      return { ok: true };
    });
  }
  if (data.action === 'catalog') {
    requireValue(Array.isArray(data.catalog) && data.catalog.length <= 120, 'Catálogo inválido.');
    const catalog = data.catalog.map(validateProduct);
    requireValue(new Set(catalog.map(p => p.id)).size === catalog.length, 'Há produtos repetidos.');
    requireValue(!catalog.some(p => p.options) || catalog.some(p => p.category === 'churros' && !p.options),
      'Cadastre um sabor para as promoções.');
    return db.runTransaction(async tx => {
      await admin(tx, uid);
      const saved = await tx.get(shop);
      requireValue(saved.exists, 'Unidade inexistente.', 'not-found');
      const revision = saved.data().catalogRevision ?? 0;
      requireValue(data.revision === revision, 'O catálogo mudou. Atualize os dados antes de editar.', 'failed-precondition');
      tx.update(shop, { catalog, catalogRevision: revision + 1 });
      audit(tx, db, uid, 'catalog', { storeId: shop.id, products: catalog.length });
      return { ok: true };
    });
  }
  if (data.action === 'terminal') {
    const target = shop.collection('terminals').doc(identifier(data.terminalId));
    const name = label(data.name, 70);
    const active = data.active === true;
    return db.runTransaction(async tx => {
      await admin(tx, uid);
      const [storeSnap, terminalSnap] = await tx.getAll(shop, target);
      requireValue(storeSnap.exists, 'Unidade inexistente.', 'not-found');
      const terminal = terminalSnap.data();
      requireValue(!terminal?.activeShiftId || (active && data.unbind !== true),
        'Feche o turno antes de desativar ou desvincular o caixa.', 'failed-precondition');
      tx.set(target, { name, active, stock: terminal?.stock ?? 0, activeShiftId: terminal?.activeShiftId ?? null,
        operatorUid: terminal?.operatorUid ?? null, installationId: data.unbind === true ? null : (terminal?.installationId ?? null) });
      audit(tx, db, uid, 'terminal', { storeId: shop.id, terminalId: target.id, active, unbound: data.unbind === true });
      return { ok: true };
    });
  }
  throw new Error('Operação de administração desconhecida.');
}

export async function publishReports(date = businessDate(Date.now() - 86_400_000)) {
  const db = getFirestore();
  const stores = await db.collection('stores').get();
  await Promise.all(stores.docs.map(shop => db.runTransaction(async tx => {
    const ref = dateRef(shop.ref, date);
    const day = (await tx.get(ref)).data() ?? emptyDay(date);
    if (day.publishedAt === null) {
      const now = Date.now();
      tx.set(ref, { ...day, publishedAt: now, updatedAt: now });
    }
  })));
}
