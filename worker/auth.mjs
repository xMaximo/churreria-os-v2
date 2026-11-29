import { createRemoteJWKSet, decodeJwt, jwtVerify } from 'jose';
import { DomainError, requireValue } from '../shared/domain.mjs';
import { userId } from './admin.mjs';

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));

export function authSettings(env) {
  const { FIREBASE_PROJECT_ID: projectId, FIREBASE_API_KEY: apiKey, FIREBASE_APP_ID: appId } = env;
  requireValue(typeof projectId === 'string' && /^[a-z][a-z0-9-]{4,29}$/.test(projectId) && apiKey && appId,
    'A integração do Firebase Authentication precisa ser configurada.', 'unavailable');
  const authEmulatorUrl = env.FIREBASE_AUTH_EMULATOR_URL;
  if (authEmulatorUrl) {
    requireValue(projectId === 'demo-churreria-os' && authEmulatorUrl === 'http://127.0.0.1:9099',
      'Configuração de desenvolvimento inválida.', 'unavailable');
  }
  return { projectId, apiKey, appId, ...(authEmulatorUrl ? { authEmulatorUrl } : {}) };
}
const tokenOptions = projectId => ({
  issuer: 'https://securetoken.google.com/' + projectId,
  audience: projectId,
  algorithms: ['RS256'],
  requiredClaims: ['sub', 'exp', 'iat', 'auth_time']
});
function verifyClaims(payload) {
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(payload.auth_time) || payload.auth_time <= 0 || payload.auth_time > now ||
      !Number.isSafeInteger(payload.iat) || payload.iat > now || !Number.isSafeInteger(payload.exp) || payload.exp <= now) {
    throw new DomainError('Sessão expirada ou inválida. Entre novamente.', 'unauthenticated');
  }
  return userId(payload.sub);
}
export async function verifyFirebaseToken(token, projectId, keySet = keys) {
  try {
    return verifyClaims((await jwtVerify(token, keySet, tokenOptions(projectId))).payload);
  } catch (error) {
    if (error.code === 'ERR_JWKS_TIMEOUT' || error instanceof TypeError) {
      throw new DomainError('Não foi possível validar a sessão agora.', 'unavailable');
    }
    throw new DomainError('Sessão expirada ou inválida. Entre novamente.', 'unauthenticated');
  }
}
async function emulatorUser(token, settings) {
  // Only the reserved demo project accepts unsigned emulator tokens.
  try {
    const payload = decodeJwt(token);
    const rules = tokenOptions(settings.projectId);
    if (payload.iss !== rules.issuer || payload.aud !== rules.audience) throw new Error(' wrong emulator project');
    const uid = verifyClaims(payload);
    const response = await fetch(settings.authEmulatorUrl + '/identitytoolkit.googleapis.com/v1/accounts:lookup?key=emulator', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token })
    });
    const { users } = await response.json();
    if (response.ok && users?.some(user => user.localId === uid && !user.disabled)) return uid;
  } catch { /* The emulator uses a separate project and serves only local tests. */ }
  throw new DomainError('Sessão do emulador inválida.', 'unauthenticated');
}
export async function authenticate(request, env) {
  const settings = authSettings(env);
  const authorization = request.headers.get('Authorization') ?? '';
  requireValue(authorization.startsWith('Bearer ') && authorization.length < 8192, 'Entre com sua conta.', 'unauthenticated');
  const token = authorization.slice(7);
  return settings.authEmulatorUrl ? emulatorUser(token, settings) : verifyFirebaseToken(token, settings.projectId);
}
