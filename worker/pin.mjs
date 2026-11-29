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

export async function pinLogin(env, request, pin) {
  const now = Math.floor(Date.now() / 1000);
  const address = request.headers.get('CF-Connecting-IP') ?? 'local';
  const bucket = await fingerprint(env, `rate:${address}`);
  const attempt = await env.DB.prepare(`INSERT INTO pin_attempts (bucket, window, attempts) VALUES (?, ?, 1)
    ON CONFLICT (bucket) DO UPDATE SET attempts = CASE WHEN window = excluded.window THEN min(attempts + 1, 13) ELSE 1 END,
    window = excluded.window RETURNING attempts`).bind(bucket, Math.floor(now / 300)).first();
  requireValue(attempt.attempts <= 12, 'Demasiados intentos. Esperá cinco minutos.', 'resource-exhausted');
  requireValue(typeof pin === 'string' && /^\d{8}$/.test(pin), invalidPin, 'unauthenticated');
  const digest = await fingerprint(env, `pin:${pin}`);
  const match = await get(env.DB, pinKey(digest));
  const employee = match && await get(env.DB, profileKey(match.uid));
  requireValue(employee?.active && employee.pinDigest === digest, invalidPin, 'unauthenticated');
  const token = await new SignJWT({ credential: digest }).setProtectedHeader({ alg: 'HS256' })
    .setSubject(match.uid).setIssuer(issuer).setIssuedAt().setExpirationTime('30d').sign(secret(env));
  return { uid: match.uid, token: 'pin:' + token };
}

export async function verifyPinSession(env, token) {
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, secret(env), { issuer, algorithms: ['HS256'], requiredClaims: ['sub', 'exp'] }));
  } catch { /* Invalid or expired sessions require sign-in. */ }
  requireValue(/^employee-[a-f0-9-]{36}$/.test(claims?.sub), 'Volvé a ingresar con tu PIN.', 'unauthenticated');
  const employee = await get(env.DB, profileKey(claims.sub));
  requireValue(employee?.role === 'cashier' && employee.active && employee.pinDigest === claims.credential,
    'Volvé a ingresar con tu PIN.', 'unauthenticated');
  return claims.sub;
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
