import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { requireValue } from '../shared/domain.mjs';
import { userId } from '../worker/admin.mjs';
import { authSettings } from '../worker/auth.mjs';

const env = { ...process.env, WRANGLER_SEND_METRICS: 'false' };
const settings = authSettings(env);
const uid = userId(env.ADMIN_UID);
const email = env.ADMIN_EMAIL?.trim();
requireValue(email?.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email), 'Informe ADMIN_EMAIL.');
requireValue(!settings.authEmulatorUrl && !settings.projectId.startsWith('demo-'), 'Selecione o projeto Spark exclusivo da versão 2.');
const databaseName = 'churreria-os-v2';
const deployConfig = '.wrangler-deploy.json';
function run(args, capture = false) {
  const result = spawnSync('node_modules/.bin/wrangler', args, {
    env, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8'
  });
  if (result.status !== 0) throw result.error ?? new Error(`Wrangler falhou em ${args.slice(0, 3).join(' ')}.`);
  return result.stdout;
}
function findDatabase() {
  return JSON.parse(run(['d1', 'list', '--json'], true)).find(row => row.name === databaseName);
}
if (!findDatabase()) run(['d1', 'create', databaseName, '--location', 'enam']);
const database = findDatabase();
requireValue(database?.uuid, 'Não foi possível identificar o banco D1 deste projeto.');

const base = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
base.d1_databases[0].database_id = database.uuid;
base.vars = { FIREBASE_PROJECT_ID: settings.projectId, FIREBASE_API_KEY: settings.apiKey, FIREBASE_APP_ID: settings.appId };
await writeFile(deployConfig, JSON.stringify(base, null, 2), { mode: 0o600 });
const config = ['--config', deployConfig];
run(['d1', 'migrations', 'apply', 'DB', '--remote', ...config]);
const saved = run(['d1', 'execute', 'DB', '--remote', '--json', ...config,
  '--command', "SELECT id FROM records WHERE kind = 'store' AND group_id = '' ORDER BY id"], true);
const units = JSON.parse(saved).flatMap(result => result.results.map(row => row.id));
requireValue(units.join(',') === 'cachoeira,ingleses', 'O D1 selecionado não contém as duas unidades esperadas.');

await mkdir('.wrangler', { recursive: true });
const seedFile = '.wrangler/bootstrap-admin.sql';
const profile = JSON.stringify({ name: 'Administración', email, role: 'admin', stores: [], active: true, activeShiftCount: 0 });
await writeFile(seedFile, `INSERT INTO records (kind, group_id, id, value) VALUES ('user', '', '${uid}', '${profile.replaceAll("'", "''")}')
  ON CONFLICT (kind, group_id, id) DO NOTHING;`, { mode: 0o600 });
run(['d1', 'execute', 'DB', '--remote', '--file', seedFile, ...config]);
const access = JSON.parse(run(['d1', 'execute', 'DB', '--remote', '--json', ...config,
  '--command', `SELECT value FROM records WHERE kind = 'user' AND group_id = '' AND id = '${uid}'`], true))[0]?.results[0]?.value;
requireValue(access && JSON.parse(access).role === 'admin' && JSON.parse(access).active, 'A conta precisa de acesso administrativo ativo.');
run(['deploy', ...config]);
