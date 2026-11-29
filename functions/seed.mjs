import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { starterCatalog, requireValue } from './domain.mjs';

const demo = process.argv.includes('--demo');
const projectId = demo ? 'demo-churreria-os' : process.env.FIREBASE_PROJECT_ID;
requireValue(projectId, 'Defina FIREBASE_PROJECT_ID para um projeto exclusivo da versão 2.');
if (demo) {
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8086';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
  requireValue(['FIRESTORE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST'].every(key =>
    /^127\.0\.0\.1:\d+$/.test(process.env[key])), 'Use apenas emuladores locais para o modo demo.');
} else {
  requireValue(!process.env.FIRESTORE_EMULATOR_HOST && !process.env.FIREBASE_AUTH_EMULATOR_HOST,
    'Remova as variáveis dos emuladores para provisionar o projeto.');
  requireValue(process.env.CONFIRM_V2_PROJECT === projectId, 'Confirme o ID do projeto exclusivo da versão 2 em CONFIRM_V2_PROJECT.');
}
initializeApp({ projectId });
const auth = getAuth();
const db = getFirestore();
const email = demo ? 'admin@churreria.test' : process.env.ADMIN_EMAIL;
requireValue(email, 'Informe ADMIN_EMAIL com a conta administrativa já cadastrada em Authentication.');
const names = demo ? ['Unidade 01', 'Unidade 02', 'Unidade 03', 'Unidade 04', 'Unidade 05', 'Unidade 06', 'Unidade 07']
  : JSON.parse(process.env.STORE_NAMES_JSON ?? '[]');
requireValue(Array.isArray(names) && names.length === 7 &&
  new Set(names.map(name => String(name).trim())).size === 7 &&
  names.every(name => typeof name === 'string' && name.trim().length && name.trim().length <= 70), 'Informe os sete nomes reais em STORE_NAMES_JSON.');
async function user(email, demoPassword) {
  try { return await auth.getUserByEmail(email); }
  catch (error) {
    if (!demo || error.code !== 'auth/user-not-found') throw error;
    return auth.createUser({ email, password: demoPassword, emailVerified: true });
  }
}
const admin = await user(email, 'Demo-Churros-2026!');
const cashier = demo ? await user('caixa@churreria.test', 'Demo-Churros-2026!') : null;
const stores = names.map((name, index) => [`unidade-${String(index + 1).padStart(2, '0')}`, name.trim()]);
await db.runTransaction(async tx => {
  const adminRef = db.collection('users').doc(admin.uid);
  const cashierRef = cashier ? db.collection('users').doc(cashier.uid) : null;
  const refs = stores.map(([id]) => db.collection('stores').doc(id));
  const terminals = refs.map(ref => ref.collection('terminals').doc('caixa-01'));
  const snapshots = await tx.getAll(adminRef, ...refs, ...terminals, ...(cashierRef ? [cashierRef] : []));
  const existing = new Set(snapshots.filter(snap => snap.exists).map(snap => snap.ref.path));
  if (!existing.has(adminRef.path)) {
    tx.create(adminRef, { name: admin.displayName ?? 'Administração', email, role: 'admin', stores: [], active: true, activeShiftCount: 0 });
  } else {
    const current = snapshots[0].data();
    requireValue(current.active && current.role === 'admin', 'A conta já existe com outro perfil. Revise o acesso antes de continuar.');
  }
  refs.forEach((ref, index) => {
    if (!existing.has(ref.path)) tx.create(ref, { name: stores[index][1], active: true, catalog: demo ? starterCatalog : [] });
    const terminal = terminals[index];
    if (!existing.has(terminal.path)) tx.create(terminal, {
      name: 'Caixa 01', active: true, stock: demo ? 120 : 0, activeShiftId: null, installationId: null, operatorUid: null
    });
  });
  if (cashierRef && !existing.has(cashierRef.path)) tx.create(cashierRef, {
    name: 'Operador de teste', email: cashier.email, role: 'cashier', stores: [stores[0][0]], active: true, activeShiftCount: 0
  });
});
console.log(`Sete unidades provisionadas em ${projectId}.`);
