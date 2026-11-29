import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { starterCatalog } from '../shared/domain.mjs';

const projectId = 'demo-churreria-os';
const authOrigin = 'http://127.0.0.1:9099';
const origin = 'http://127.0.0.1:8787';
const password = 'Demo-Churros-2026!';
const demo = process.argv.includes('--demo');
const scratch = await mkdtemp(join(tmpdir(), 'churreria-d1-'));
const wrangler = 'node_modules/.bin/wrangler';
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const localD1 = ['--local', '--persist-to', scratch];
const launch = ['dev', '--ip', '127.0.0.1', '--port', '8787', '--inspector-port', '0',
  '--persist-to', scratch, '--var', 'FIREBASE_PROJECT_ID:' + projectId, '--var', 'FIREBASE_API_KEY:emulator',
  '--var', 'FIREBASE_APP_ID:demo-churreria-os:web:pos', '--var', 'FIREBASE_AUTH_EMULATOR_URL:' + authOrigin];
function run(args) {
  const result = spawnSync(wrangler, args, { env, stdio: 'inherit' });
  if (result.status !== 0) throw result.error ?? new Error('Wrangler local falhou.');
}
async function account(email) {
  const response = await fetch(authOrigin + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const data = await response.json();
  if (!response.ok) throw new Error('Falha ao criar a conta de demonstração. ' + JSON.stringify(data.error));
  return data.localId;
}
const sql = value => "'" + JSON.stringify(value).replaceAll("'", "''") + "'";
let worker;
try {
  run(['d1', 'migrations', 'apply', 'DB', ...localD1]);
  const [admin, cashier, unknown] = await Promise.all([
    account('admin@churreria.test'), account('caixa@churreria.test'), account('sem-perfil@churreria.test')
  ]);
  const adminData = { name: 'Administración', email: 'admin@churreria.test', role: 'admin', stores: [], active: true, activeShiftCount: 0 };
  const cashierData = { name: 'Operador de teste', email: 'caixa@churreria.test', role: 'cashier', stores: ['cachoeira'], active: true, activeShiftCount: 0 };
  const terminal = name => ({ name, stock: 120, active: true, activeShiftId: null, installationId: null, operatorUid: null });
  const seedPath = join(scratch, 'fixtures.sql');
  await writeFile(seedPath, `
    UPDATE records SET value = json_set(value, '$.catalog', json(${sql(starterCatalog)}), '$.rawStock', 120) WHERE kind = 'store';
    UPDATE records SET value = json_set(value, '$.stock', 120) WHERE kind = 'terminal';
    INSERT INTO records (kind, group_id, id, value) VALUES
       ('user', '', '${admin}', ${sql(adminData)}),
       ('user', '', '${cashier}', ${sql(cashierData)}),
       ('terminal', 'ingleses', 'caixa-android', ${sql(terminal('Caja Android'))}),
       ('terminal', 'cachoeira', 'caixa-tablet', ${sql(terminal('Caja Tablet'))}),
       ('terminal', 'ingleses', 'caixa-iphone', ${sql(terminal('Caja iPhone'))});
  `);
  run(['d1', 'execute', 'DB', ...localD1, '--file', seedPath]);
  worker = spawn(wrangler, launch, { env, stdio: 'inherit' });
  const started = once(worker, 'exit');
  let ready = false;
  for (let attempt = 0; attempt < 120 && worker.exitCode === null; attempt++) {
    try {
      const result = await fetch(origin + '/api/config', { signal: AbortSignal.timeout(1200) });
      if (result.ok && (await result.json()).projectId === projectId) {
        ready = true;
        break;
      }
    } catch { /* Wait for the local worker. */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error('O Worker local não ficou pronto.');
  if (demo) {
    console.log(`PDV de teste em ${origin}. Conta admin@churreria.test, senha ${password}.`);
    for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => worker.kill('SIGTERM'));
    await started;
  } else {
    const tests = spawn(process.execPath, ['--test', 'test/worker.integration.mjs', 'test/browser.integration.mjs'], {
      env: { ...env, DEMO_CASHIER_UID: cashier, DEMO_UNKNOWN_UID: unknown }, stdio: 'inherit'
    });
    const [code] = await once(tests, 'exit');
    process.exitCode = code ?? 1;
  }
} finally {
  if (worker && worker.exitCode === null && worker.signalCode === null) {
    const closed = once(worker, 'close');
    worker.kill('SIGTERM');
    await closed;
  }
  await rm(scratch, { recursive: true, force: true });
}
