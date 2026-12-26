import { initializeApp } from '@firebase/app';
import {
  browserLocalPersistence, connectAuthEmulator, initializeAuth,
  onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut
} from '@firebase/auth';

const configKey = 'churreria-firebase-web';
const pinSessionKey = 'churreria-pin-session';
const adminDeviceStorageKey = 'churreria-admin-trusted-device';
function serviceError(code, message) {
  return Object.assign(new Error(message), { code: 'api/' + code });
}
async function requestJson(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, cache: 'no-store', signal: controller.signal });
    const data = await response.json();
    if (response.ok) return data;
    throw serviceError(data.error?.code ?? 'unavailable', data.error?.message);
  } catch (error) {
    if (error.code?.startsWith?.('api/')) throw error;
    throw serviceError('unavailable', 'No se pudo conectar con el servidor.');
  } finally {
    clearTimeout(timeout);
  }
}
async function configuration() {
  if (navigator.onLine) {
    try {
      const config = await requestJson('/api/config', {}, 6000);
      if (config.projectId && config.apiKey && config.appId) {
        localStorage.setItem(configKey, JSON.stringify(config));
        return config;
      }
    } catch { /* A previous configuration supports offline startup. */ }
  }
  return JSON.parse(localStorage.getItem(configKey) ?? 'null');
}
export async function connect() {
  const config = await configuration();
  if (!config?.apiKey || !config?.projectId || !config?.appId) return null;
  const { authEmulatorUrl, ...settings } = config;
  const auth = initializeAuth(initializeApp(settings), { persistence: browserLocalPersistence });
  if (authEmulatorUrl) connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });
  let employee = JSON.parse(localStorage.getItem(pinSessionKey) ?? 'null');
  let notify = () => {};
  const call = name => async data => {
    const account = auth.currentUser;
    if (!account && !employee) throw serviceError('unauthenticated', 'Ingresá con tu cuenta.');
    const token = account ? await account.getIdToken() : employee.token;
    const response = await requestJson('/api/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(data)
    }, 15_000);
    return response.result;
  };
  return {
    watch: callback => {
      notify = callback;
      window.addEventListener('storage', event => {
        if (event.key !== pinSessionKey) return;
        employee = JSON.parse(event.newValue ?? 'null');
        if (!auth.currentUser) notify(employee && { uid: employee.uid });
      });
      return onAuthStateChanged(auth, account => notify(account ?? (employee && { uid: employee.uid })));
    },
    login: (email, password) => signInWithEmailAndPassword(auth, email, password),
    async loginPin(pin) {
      const { result } = await requestJson('/api/pinLogin', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) }, 15_000);
      employee = result;
      localStorage.setItem(pinSessionKey, JSON.stringify(employee));
      notify({ uid: employee.uid });
    },
    reset: email => sendPasswordResetEmail(auth, email),
    async logout() {
      employee = null;
      localStorage.removeItem(pinSessionKey);
      if (auth.currentUser) await signOut(auth);
      else notify(null);
    },
    hasAdminDevice: () => !!localStorage.getItem(adminDeviceStorageKey),
    emailAuthenticated: () => !!auth.currentUser,
    pinAuthenticated: () => !auth.currentUser && !!employee,
    async loginAdminPin(pin) {
      const deviceKey = localStorage.getItem(adminDeviceStorageKey);
      if (!deviceKey) throw serviceError('unauthenticated', 'Ingresá con tu correo y activá el PIN en este dispositivo.');
      const { result } = await requestJson('/api/adminPinLogin', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin, deviceKey }) }, 15_000);
      employee = result;
      localStorage.setItem(pinSessionKey, JSON.stringify(employee));
      notify({ uid: employee.uid });
    },
    async enrollAdminPin() {
      if (!auth.currentUser) throw serviceError('permission-denied', 'Ingresá con tu correo.');
      const result = await call('adminPin')({ action: 'enroll' });
      localStorage.setItem(adminDeviceStorageKey, result.deviceKey);
      return result.pin;
    },
    async revokeAdminPin() {
      if (!auth.currentUser) throw serviceError('permission-denied', 'Ingresá con tu correo.');
      await call('adminPin')({ action: 'revoke' });
      localStorage.removeItem(adminDeviceStorageKey);
    },
    history: call('salesHistory'), correctClosed: call('correctClosedPayment'),
    context: call('sessionContext'), open: call('startShift'), checkSale: call('checkSale'), checkRefund: call('checkRefund'), post: call('postOperation'), admin: call('adminConsole')
  };
}
export function transient(error) {
  return ['unavailable', 'deadline-exceeded', 'internal', 'unknown', 'aborted', 'resource-exhausted',
    'network-request-failed'].includes(error?.code?.split('/').at(-1)) || !navigator.onLine;
}
export function errorText(error) {
  if (error?.code === 'api/resource-exhausted') return 'Demasiados intentos. Esperá cinco minutos.';
  const translations = {
    'auth/invalid-credential': 'Correo o contraseña incorrectos.',
    'auth/invalid-email': 'Ingresá un correo válido.',
    'auth/too-many-requests': 'Demasiados intentos. Esperá antes de volver a intentar.',
    'auth/user-disabled': 'La cuenta está desactivada.',
    'api/unauthenticated': 'La sesión venció. Volvé a ingresar con esta cuenta.'
  };
  if (transient(error)) return 'No se pudo conectar con el servidor. Volvé a intentar cuando vuelva la conexión.';
  return translations[error?.code] ?? error?.message ?? 'No se pudo completar la operación.';
}
