import { initializeApp } from '@firebase/app';
import {
  browserLocalPersistence, connectAuthEmulator, initializeAuth,
  onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut
} from '@firebase/auth';

const configKey = 'churreria-firebase-web';
const pinSessionKey = 'churreria-pin-session';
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
    throw serviceError('unavailable', 'Não foi possível conectar ao servidor.');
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
    if (!account && !employee) throw serviceError('unauthenticated', 'Entre com sua conta.');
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
    context: call('sessionContext'), open: call('startShift'), post: call('postOperation'), admin: call('adminConsole')
  };
}
export function transient(error) {
  return ['unavailable', 'deadline-exceeded', 'internal', 'unknown', 'aborted', 'resource-exhausted',
    'network-request-failed'].includes(error?.code?.split('/').at(-1)) || !navigator.onLine;
}
export function errorText(error) {
  if (error?.code === 'api/resource-exhausted') return 'Muitas tentativas. Aguarde cinco minutos.';
  const translations = {
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/invalid-email': 'Informe um e-mail válido.',
    'auth/too-many-requests': 'Muitas tentativas. Aguarde antes de tentar novamente.',
    'auth/user-disabled': 'A conta está desativada.',
    'api/unauthenticated': 'A sessão precisa ser renovada. Entre novamente nesta conta.'
  };
  if (transient(error)) return 'Não foi possível conectar ao servidor. Tente novamente quando a conexão voltar.';
  return translations[error?.code] ?? error?.message ?? 'Não foi possível concluir a operação.';
}
