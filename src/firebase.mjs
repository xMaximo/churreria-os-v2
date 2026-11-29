import { initializeApp } from '@firebase/app';
import {
  browserLocalPersistence, connectAuthEmulator, initializeAuth,
  onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut
} from '@firebase/auth';

const configKey = 'churreria-firebase-web';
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
  const call = name => async data => {
    const account = auth.currentUser;
    if (!account) throw serviceError('unauthenticated', 'Entre com sua conta.');
    const token = await account.getIdToken();
    const response = await requestJson('/api/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(data)
    }, 15_000);
    return response.result;
  };
  return {
    watch: callback => onAuthStateChanged(auth, callback),
    login: (email, password) => signInWithEmailAndPassword(auth, email, password),
    reset: email => sendPasswordResetEmail(auth, email),
    logout: () => signOut(auth),
    context: call('sessionContext'), open: call('startShift'), post: call('postOperation'), admin: call('adminConsole')
  };
}
export function transient(error) {
  return ['unavailable', 'deadline-exceeded', 'internal', 'unknown', 'aborted', 'resource-exhausted',
    'network-request-failed'].includes(error?.code?.split('/').at(-1)) || !navigator.onLine;
}
export function errorText(error) {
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
