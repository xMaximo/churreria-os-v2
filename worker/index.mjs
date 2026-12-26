import { businessDate, DomainError, requireValue } from '../shared/domain.mjs';
import { authSettings, authenticate } from './auth.mjs';
import { manage, publishReports } from './admin.mjs';
import { checkRefund, checkSale, context, finishTrading, openShift, record } from './ledger.mjs';
import { adminPinLogin, manageAdminPin, pinLogin, saveEmployee, verifyPinSession } from './pin.mjs';
import { decodeJwt } from 'jose';

import { correctClosedPayment, salesHistory } from './history.mjs';

const routes = new Map([
  ['/api/salesHistory', salesHistory], ['/api/correctClosedPayment', correctClosedPayment],
  ['/api/checkSale', checkSale], ['/api/checkRefund', checkRefund],
  ['/api/sessionContext', context], ['/api/startShift', openShift], ['/api/postOperation', record], ['/api/adminConsole', manage]
]);
const statuses = { 'invalid-argument': 400, 'failed-precondition': 400, 'unauthenticated': 401,
  'permission-denied': 403, 'not-found': 404, 'already-exists': 409, 'resource-exhausted': 429, 'unavailable': 503 };
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
function response(result, status = 200) { return Response.json(result, { status, headers }); }

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === '/api/config' && request.method === 'GET') return response(authSettings(env));
      const route = routes.get(pathname);
      const isPinLogin = pathname === '/api/pinLogin';
      const isAdminPinLogin = pathname === '/api/adminPinLogin';
      const isAdminPin = pathname === '/api/adminPin';
      requireValue((route || isPinLogin || isAdminPinLogin || isAdminPin) && request.method === 'POST', 'Operación no disponible.', 'not-found');
      requireValue(Number(request.headers.get('content-length') ?? 0) <= 64_000, 'Operación demasiado grande.');
      const body = await request.text();
      requireValue(body.length <= 64_000, 'Operación demasiado grande.');
      let data;
      try { data = JSON.parse(body); } catch { throw new DomainError('Operación inválida.'); }
      requireValue(data && typeof data === 'object' && !Array.isArray(data), 'Operación inválida.');
      if (isPinLogin) return response({ result: await pinLogin(env, request, data.pin) });
      if (isAdminPinLogin) return response({ result: await adminPinLogin(env, request, data) });
      const authorization = request.headers.get('Authorization') ?? '';
      const pinSession = authorization.startsWith('Bearer pin:');
      const uid = pinSession ? await verifyPinSession(env, authorization.slice(11)) : await authenticate(request, env);
      if (isAdminPin) {
        requireValue(!pinSession && Math.floor(Date.now() / 1000) - decodeJwt(authorization.slice(7)).auth_time <= 600,
          'Por seguridad, salí y volvé a ingresar con tu correo para activar o revocar el PIN.', 'permission-denied');
        return response({ result: await manageAdminPin(env, uid, data) });
      }
      if (route === manage && ['user', 'employee'].includes(data.action)) {
        requireValue(!pinSession, 'Para cambiar usuarios o permisos, salí e ingresá con tu correo.', 'permission-denied');
      }
      if (route === manage && data.action === 'employee') {
        requireValue(!pinSession, 'Acceso exclusivo de administración.', 'permission-denied');
        return response({ result: await saveEmployee(env, uid, authorization, data) });
      }
      return response({ result: await route(env.DB, uid, data) });
    } catch (error) {
      if (error instanceof DomainError) {
        return response({ error: { code: error.code, message: error.message } }, statuses[error.code] ?? 500);
      }
      console.error('Error en el servicio de caja', error);
      return response({ error: { code: 'internal', message: 'Servicio temporalmente no disponible.' } }, 500);
    }
  },
  async scheduled(event, env) {
    await finishTrading(env.DB, event.scheduledTime);
    await publishReports(env.DB, businessDate(event.scheduledTime - 86_400_000));
    await env.DB.prepare('DELETE FROM pin_attempts WHERE window < ?')
      .bind(Math.floor(event.scheduledTime / 300_000) - 288).run();
  }
};
