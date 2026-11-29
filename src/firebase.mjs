import { initializeApp } from '@firebase/app';
import {
  browserLocalPersistence, connectAuthEmulator, initializeAuth,
  onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut
} from '@firebase/auth';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from '@firebase/functions';
import { REGION } from '../functions/domain.mjs';

const configKey = 'churreria-firebase-web';
export const useEmulators = import.meta.env.VITE_USE_EMULATORS === '1';

async function configuration() {
  if (useEmulators) return { apiKey: 'emulator', projectId: 'demo-churreria-os', appId: 'demo-churreria-os:web:pos' };
  if (import.meta.env.VITE_FIREBASE_PROJECT_ID) {
    return { projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID, apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      appId: import.meta.env.VITE_FIREBASE_APP_ID, authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('/__/firebase/init.json', { cache: 'no-store', signal: controller.signal });
    if (response.ok && response.headers.get('content-type')?.includes('json')) {
      const config = await response.json();
      if (config.projectId && config.apiKey && config.appId) {
        localStorage.setItem(configKey, JSON.stringify(config));
        return config;
      }
    }
  } catch { /* use the previous Hosting configuration during connectivity loss */ }
  finally { clearTimeout(timeout); }
  return JSON.parse(localStorage.getItem(configKey) ?? 'null');
}

export async function connect() {
  const config = await configuration();
  if (!config?.apiKey || !config?.projectId || !config?.appId) return null;
  const app = initializeApp(config);
  const auth = initializeAuth(app, { persistence: browserLocalPersistence });
  const functions = getFunctions(app, REGION);
  if (useEmulators) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFunctionsEmulator(functions, '127.0.0.1', 5001);
  }
  const call = name => {
    const request = httpsCallable(functions, name, { timeout: 15_000 });
    return async data => (await request(data)).data;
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
    'network-request-failed'].includes(error?.code?.split('/').at(-1)) ||
    !navigator.onLine;
}
export function errorText(error) {
  const translations = {
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/invalid-email': 'Informe um e-mail válido.',
    'auth/too-many-requests': 'Muitas tentativas. Aguarde antes de tentar novamente.',
    'auth/user-disabled': 'A conta está desativada.',
    'functions/unauthenticated': 'A sessão precisa ser renovada. Entre novamente nesta conta.'
  };
  if (transient(error)) return 'Não foi possível conectar ao servidor. Tente novamente quando a conexão voltar.';
  return translations[error?.code] ?? error?.message ?? 'Não foi possível concluir a operação.';
}
