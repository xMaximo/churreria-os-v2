import test from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, createLocalJWKSet, generateKeyPair, SignJWT } from 'jose';
import { authSettings, verifyFirebaseToken } from '../worker/auth.mjs';

test('requisições autenticadas validam assinatura, projeto e vencimento', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const projectId = 'churreria-os-production';
  const verify = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256' }] });
  const mint = (audience, expiry) => new SignJWT({ auth_time: Math.floor(Date.now() / 1000) })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuer('https://securetoken.google.com/' + projectId)
    .setAudience(audience).setSubject('Operador_01').setIssuedAt().setExpirationTime(expiry).sign(privateKey);
  const valid = await mint(projectId, '1m');
  assert.equal(await verifyFirebaseToken(valid, projectId, verify), 'Operador_01');
  await assert.rejects(verifyFirebaseToken(await mint('other-project', '1m'), projectId, verify), { code: 'unauthenticated' });
  await assert.rejects(verifyFirebaseToken(await mint(projectId, '1 minute ago'), projectId, verify), { code: 'unauthenticated' });
  const [header, payload, signature] = valid.split('.');
  const altered = [header, payload, (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)].join('.');
  await assert.rejects(verifyFirebaseToken(altered, projectId, verify), { code: 'unauthenticated' });
  assert.throws(() => authSettings({ FIREBASE_PROJECT_ID: projectId, FIREBASE_API_KEY: 'key', FIREBASE_APP_ID: 'id',
    FIREBASE_AUTH_EMULATOR_URL: 'http://127.0.0.1:9099' }), { code: 'unavailable' });
});
