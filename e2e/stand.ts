/** The whole application for the browser tests: real database, queues, API, worker, agent and pages; an invented outside world. */
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startAgent } from '../apps/agent/dist/agent.js';
import { ClaudeCliProvider } from '../apps/agent/dist/claude-cli.js';
import { createApp } from '../apps/api/dist/app.js';
import { startWorker } from '../apps/worker/dist/worker.js';
import { createContext, createQueues, createServices, loadConfig } from '../packages/services/dist/index.js';
import { createNetwork } from './network.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = 3210;
const [API_PORT, WEB_PORT] = [PORT + 1, PORT + 2];

const [postgres, redis] = await Promise.all([
  new PostgreSqlContainer('pgvector/pgvector:pg18').withTmpFs({ '/var/lib/postgresql': 'rw' }).start(),
  new RedisContainer('redis:8-alpine').start(),
]);
const databaseUrl = postgres.getConnectionUri();
execFileSync(process.execPath, [join(root, 'packages/db/node_modules/prisma/build/index.js'), 'migrate', 'deploy'], { cwd: join(root, 'packages/db'), env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' });

const config = loadConfig({
  DATABASE_URL: databaseUrl,
  REDIS_URL: redis.getConnectionUrl(),
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  APP_ORIGIN: `http://localhost:${PORT}`,
  PRIVATE_DIR: mkdtempSync(join(tmpdir(), 'careerpilot-e2e-')),
  MAIL_PROVIDER: 'claude-cli',
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
  TELEGRAM_BOT_TOKEN: 'test-token',
  TELEGRAM_CHAT_ID: '1',
});
const network = createNetwork();
const queues = createQueues(config.REDIS_URL);
const context = createContext(config, queues);
/* Waits are real but short. */
const services = createServices({ ...context, fetch: network.fetch, sleep: async () => undefined, queues: { ...queues, task: (name, data, delayMs) => queues.task(name, data, delayMs ? 1000 : 0) } });
await services.sources.ensure();

/** Texts that share most of their words get close vectors, as they would from the real model. */
const embed = (text: string): number[] => {
  const vector = Array.from({ length: 384 }, () => 0);
  for (const word of text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []) vector[[...word].reduce((hash, char) => (hash * 31 + char.codePointAt(0)!) % 384, 7)]! += 1;
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length);
};

const api = await createApp(services);
await api.listen(API_PORT, '127.0.0.1');
await startWorker(services, queues, { embed: async (texts) => texts.map(embed) });
const provider = new ClaudeCliProvider({ command: [process.execPath, join(root, 'e2e/fake-claude.mjs')], models: { fast: 'haiku', smart: 'opus' } });
for (const name of ['IT', 'Shop']) {
  mkdirSync(join(config.PRIVATE_DIR, 'cv', name), { recursive: true });
  writeFileSync(join(config.PRIVATE_DIR, 'cv', name, 'CV.pdf'), '%PDF-');
}
/* The window with Claude Code is only noted down here. */
await startAgent(services, provider, await provider.version(), null, async (command) => void network.state.opened.push(command));

/* The build that goes into the container; static files are copied next to it there too. */
const web = join(root, 'apps/web/.next/standalone/apps/web');
cpSync(join(root, 'apps/web/.next/static'), join(web, '.next/static'), { recursive: true });
spawn(process.execPath, [join(web, 'server.js')], { env: { ...process.env, PORT: String(WEB_PORT), HOSTNAME: '127.0.0.1', NODE_ENV: 'production' }, stdio: 'inherit' });

/* One address for the pages and the API, as in the real setup, plus a door for the tests. */
createServer((incoming, outgoing) => {
  if (incoming.url?.startsWith('/__stand')) {
    const edition = new URL(incoming.url, 'http://stand').searchParams.get('edition');
    if (edition) network.state.edition = Number(edition);
    outgoing.setHeader('content-type', 'application/json').end(JSON.stringify(network.state));
    return;
  }
  const port = incoming.url?.startsWith('/api/') ? API_PORT : WEB_PORT;
  const forward = httpRequest({ host: '127.0.0.1', port, path: incoming.url, method: incoming.method, headers: incoming.headers }, (answer) => {
    outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(outgoing);
  });
  forward.on('error', () => outgoing.writeHead(502).end());
  incoming.pipe(forward);
}).listen(PORT, '127.0.0.1', () => console.info(`Stand is ready on http://localhost:${PORT}`));
