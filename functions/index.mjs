import { initializeApp } from 'firebase-admin/app';
import { setGlobalOptions } from 'firebase-functions/v2';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { businessDate, DomainError, REGION, TIME_ZONE } from './domain.mjs';
import { context, openShift, record } from './ledger.mjs';
import { manage, publishReports } from './admin.mjs';

initializeApp();
setGlobalOptions({ region: REGION, maxInstances: 12, memory: '256MiB' });

function callable(operation) {
  return onCall({ timeoutSeconds: 30 }, async request => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Entre com sua conta.');
    try {
      return await operation(request.auth.uid, request.data ?? {});
    } catch (error) {
      if (error instanceof DomainError) throw new HttpsError(error.code, error.message);
      if ([4, 8, 10, 14].includes(error.code)) throw new HttpsError('unavailable', 'Serviço temporariamente indisponível. Tente novamente.');
      throw error;
    }
  });
}
export const sessionContext = callable(context);
export const startShift = callable(openShift);
export const postOperation = callable(record);
export const adminConsole = callable(manage);
export const publishDailyReports = onSchedule({ schedule: '20 3 * * *', timeZone: TIME_ZONE, retryCount: 3 }, event => publishReports(businessDate(Date.parse(event.scheduleTime) - 86_400_000)));
