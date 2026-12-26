import { SignJWT, jwtVerify } from 'jose';
import { label, identifier, requireValue } from '../shared/domain.mjs';
import { profile, profileKey, shopKey } from './ledger.mjs';
import { atomic, get } from './storage.mjs';

const encoder = new TextEncoder();
const issuer = 'churreria-pin';
const pinKey = digest => ['pin', '', digest];
const invalidPin = 'PIN incorrecto o cuenta inactiva.';

function secret(env) {
  requireValue(env.POS_PIN_SECRET?.length >= 43, 'Acceso por PIN no disponible.', 'unavailable');
  return encoder.encode(env.POS_PIN_SECRET);
}

async function fingerprint(env, value) {
  const key = await crypto.subtle.importKey('raw', secret(env), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const hash = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function rateLimit(env, scope) {
  const now = Math.floor(Date.now() / 1000);
  const bucket = await fingerprint(env, `rate:${scope}`);
  const attempt = await env.DB.prepare(`INSERT INTO pin_attempts (bucket, window, attempts) VALUES (?, ?, 1)
    ON CONFLICT (bucket) DO UPDATE SET attempts = CASE WHEN window = excluded.window THEN min(attempts + 1, 13) ELSE 1 END,
    window = excluded.window RETURNING attempts`).bind(bucket, Math.floor(now / 300)).first();
  requireValue(attempt.attempts <= 12, 'Demasiados intentos. Esperá cinco minutos.', 'resource-exhausted');
}
export async function pinLogin(env, request, pin) {
  await rateLimit(env, request.headers.get('CF-Connecting-IP') ?? 'local');
  requireValue(typeof pin === 'string' && /^\d{8}$/.test(pin), invalidPin, 'unauthenticated');
  const digest = await fingerprint(env, `pin:${pin}`);
  const match = await get(env.DB, pinKey(digest));
  const employee = match && await get(env.DB, profileKey(match.uid));
  requireValue(employee?.role === 'cashier' && employee.active && employee.pinDigest === digest, invalidPin, 'unauthenticated');
  const token = await new SignJWT({ credential: digest }).setProtectedHeader({ alg: 'HS256' })
    .setSubject(match.uid).setIssuer(issuer).setIssuedAt().setExpirationTime('30d').sign(secret(env));
  return { uid: match.uid, token: 'pin:' + token };
}

export async function verifyPinSession(env, token) {
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, secret(env), { issuer, algorithms: ['HS256'], requiredClaims: ['sub', 'exp'] }));
  } catch { /* Invalid or expired sessions require sign-in. */ }
  if (claims?.login === 'admin-device') {
    const [user, enrolled] = await Promise.all([get(env.DB, profileKey(claims.sub)), get(env.DB, adminPinKey(claims.sub))]);
    requireValue(user?.active && user.role === 'admin' && enrolled && enrolled.device === claims.device
      && enrolled.pinDigest === claims.credential && enrolled.version === (user.adminPinVersion ?? 0),
      'Volvé a ingresar con tu correo o PIN administrativo.', 'unauthenticated');
    return claims.sub;
  }
  requireValue(/^employee-[a-f0-9-]{36}$/.test(claims?.sub), 'Volvé a ingresar con tu PIN.', 'unauthenticated');
  const employee = await get(env.DB, profileKey(claims.sub));
  requireValue(employee?.role === 'cashier' && employee.active && employee.pinDigest === claims.credential,
    'Volvé a ingresar con tu PIN.', 'unauthenticated');
  return claims.sub;
}

const adminPinKey = uid => ['admin-pin', '', uid];
const adminDeviceKey = digest => ['admin-pin-device', '', digest];
const devicePattern = /^[a-f0-9]{64}$/;
function randomHex() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
}
function randomPin() {
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= 4_200_000_000);
  return String(sample[0] % 100_000_000).padStart(8, '0');
}
// Only a freshly email-authenticated administrator can enroll or revoke their own device.
// The raw random device credential and PIN are returned once; D1 stores keyed digests.
export async function manageAdminPin(env, uid, data) {
  requireValue(data.action === 'enroll' || data.action === 'revoke', 'Operación inválida.');
  const enrolling = data.action === 'enroll';
  const deviceKey = enrolling ? randomHex() : null;
  const pin = enrolling ? randomPin() : null;
  const device = enrolling ? await fingerprint(env, `admin-device:${deviceKey}`) : null;
  const pinDigest = enrolling ? await fingerprint(env, `admin-pin:${uid}:${pin}`) : null;
  await atomic(env.DB, async tx => {
    const user = await profile(tx.get, uid);
    requireValue(user.role === 'admin' && !uid.startsWith('employee-'), 'Acceso exclusivo de administración.', 'permission-denied');
    const target = adminPinKey(uid);
    const previous = await tx.get(target);
    if (previous?.device) {
      const old = adminDeviceKey(previous.device);
      await tx.get(old);
      tx.set(old, null);
    }
    if (enrolling) {
      const lookup = adminDeviceKey(device);
      requireValue(!(await tx.get(lookup)), 'Volvé a generar el PIN.');
      tx.set(lookup, { uid });
      tx.set(target, { device, pinDigest, version: user.adminPinVersion ?? 0 });
    } else tx.set(target, null);
    tx.append(['audit', '', crypto.randomUUID()], { uid, at: Date.now(), action: enrolling ? 'PIN administrativo activado' : 'PIN administrativo revocado', data: { targetUid: uid } });
  });
  return enrolling ? { pin, deviceKey } : { ok: true };
}
export async function adminPinLogin(env, request, data) {
  await rateLimit(env, request.headers.get('CF-Connecting-IP') ?? 'local');
  requireValue(typeof data.deviceKey === 'string' && devicePattern.test(data.deviceKey)
    && typeof data.pin === 'string' && /^\d{8}$/.test(data.pin), invalidPin, 'unauthenticated');
  const device = await fingerprint(env, `admin-device:${data.deviceKey}`);
  await rateLimit(env, `admin-device:${device}`);
  const lookup = await get(env.DB, adminDeviceKey(device));
  requireValue(lookup?.uid, invalidPin, 'unauthenticated');
  const [user, enrolled] = await Promise.all([get(env.DB, profileKey(lookup.uid)), get(env.DB, adminPinKey(lookup.uid))]);
  const digest = await fingerprint(env, `admin-pin:${lookup.uid}:${data.pin}`);
  requireValue(user?.active && user.role === 'admin' && enrolled && enrolled.device === device
    && enrolled.pinDigest === digest && enrolled.version === (user.adminPinVersion ?? 0), invalidPin, 'unauthenticated');
  const token = await new SignJWT({ login: 'admin-device', device, credential: digest }).setProtectedHeader({ alg: 'HS256' })
    .setSubject(lookup.uid).setIssuer(issuer).setIssuedAt().setExpirationTime('8h').sign(secret(env));
  return { uid: lookup.uid, token: 'pin:' + token };
}

export async function saveEmployee(env, adminUid, authorization, data) {
  requireValue(/^employee-[a-f0-9-]{36}$/.test(data.uid), 'Identificador inválido.');
  const firstName = label(data.firstName, 35);
  const lastName = label(data.lastName, 34);
  const storeId = identifier(data.storeId);
  const active = data.active === true;
  const target = profileKey(data.uid);
  requireValue(!data.pin || /^\d{8}$/.test(data.pin), 'El PIN debe tener ocho dígitos.');
  const newDigest = data.pin ? await fingerprint(env, `pin:${data.pin}`) : null;
  const revision = crypto.randomUUID();
  const digest = await atomic(env.DB, async tx => {
    requireValue((await profile(tx.get, adminUid)).role === 'admin', 'Acceso exclusivo de administración.', 'permission-denied');
    const [previous, store] = await tx.getAll(target, shopKey(storeId));
    requireValue(!(previous?.syncUntil > Date.now()), 'Se está guardando el perfil. Esperá y volvé a intentar.');
    requireValue(store?.active, 'Seleccioná un local activo.');
    const currentDigest = newDigest ?? previous?.pinDigest;
    requireValue(currentDigest, 'Generá un PIN para el empleado.');
    requireValue(!previous?.activeShiftCount, 'Cerrá y sincronizá el turno antes de cambiar este acceso.');
    const lookup = pinKey(currentDigest);
    const owner = await tx.get(lookup);
    requireValue(!owner || owner.uid === data.uid, 'Generá otro PIN.');
    tx.set(lookup, { uid: data.uid });
    if (previous?.pinDigest && previous.pinDigest !== currentDigest) {
      const old = pinKey(previous.pinDigest);
      await tx.get(old);
      tx.set(old, null);
    }
    tx.set(target, { name: `${firstName} ${lastName}`, firstName, lastName, role: 'cashier', stores: [storeId],
      active: false, activeShiftCount: 0, pinDigest: currentDigest, syncRevision: revision, syncUntil: Date.now() + 12_000, pending: true });
    return currentDigest;
  });

  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/employees/${data.uid}`;
  const fields = { firstName: { stringValue: firstName }, lastName: { stringValue: lastName },
    storeId: { stringValue: storeId }, active: { booleanValue: active } };
  const response = await fetch(url, {
    method: 'PATCH', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }), signal: AbortSignal.timeout(8000)
  });
  requireValue(response.ok, 'No se pudo guardar en Firestore. Volvé a intentar.', 'unavailable');

  return atomic(env.DB, async tx => {
    const current = await tx.get(target);
    requireValue(current?.syncRevision === revision && current.pinDigest === digest,
      'El perfil cambió. Actualizá el equipo y volvé a intentar.', 'failed-precondition');
    tx.set(target, { ...current, active, pending: false, syncUntil: 0 });
    tx.append(['audit', '', crypto.randomUUID()], { uid: adminUid, action: 'employee',
      data: { targetUid: data.uid, active, storeId }, at: Date.now() });
    return { ok: true };
  });
}
