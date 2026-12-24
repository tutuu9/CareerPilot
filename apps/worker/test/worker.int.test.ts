import { createQueues, type AiProvider, type BullQueues } from '@careerpilot/services';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, inject, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../../../packages/services/test/harness.js';
import { startAgent, type Agent } from '../../agent/src/agent.js';
import { startWorker } from '../src/worker.js';

let app: TestApp;
let close: Array<() => Promise<unknown>> = [];
let agent: Agent;
let folder: string;
let queues: BullQueues;

const provider: AiProvider = {
  name: 'fake',
  canReadMail: false,
  run: async (request) => {
    const { vacancies } = JSON.parse(request.input) as { vacancies: Array<{ id: string }> };
    return { data: request.schema.parse({ items: vacancies.map(({ id }) => ({ vacancyId: id, score: 77, summary: 'ok', strengths: [], gaps: [], redFlags: [] })) }), model: 'fake', costUsd: null };
  },
};

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'cp-'));
  app = await createTestApp({ PRIVATE_DIR: folder });
  /* Real queues on real Redis; only the outside world is replaced. */
  queues = createQueues(inject('redisUrl'));
  await queues.tasks.obliterate({ force: true });
  await queues.aiQueue.obliterate({ force: true });
  app.ctx.queues = queues;
  app.routes['remotive.com'] = () => ({ jobs: [{ id: 1, url: 'https://remotive.com/remote-jobs/1', title: 'AI Automation Specialist', company_name: 'Acme', description: 'n8n, TypeScript', candidate_required_location: 'Europe' }] });
  app.routes['remoteok.com'] = () => 500;
  await app.services.auth.setup('correct horse battery', 'en', true);
  await app.services.profile.confirmFacts((await app.services.profile.facts()).map((fact) => fact.id));
  const worker = await startWorker(app.services, queues, { embed: async (texts) => texts.map(() => Array.from({ length: 384 }, (_, index) => (index === 0 ? 1 : 0))) });
  agent = await startAgent(app.services, provider, 'test');
  close = [() => worker.close(), () => agent.close(), () => queues.close()];
});
afterAll(async () => {
  for (const stop of close) await stop();
});

it('goes from a scheduled check to a scored vacancy without anyone clicking', async () => {
  await vi.waitFor(
    async () => {
      const vacancy = await app.ctx.db.vacancy.findFirst({ include: { scores: true } });
      expect(vacancy).toMatchObject({ sourceKey: 'remotive', score: 77, scoreEngine: 'AI' });
      expect(vacancy!.scores).toHaveLength(2);
      const [{ embedded }] = await app.ctx.db.$queryRaw<[{ embedded: bigint }]>`SELECT count("embedding") AS embedded FROM "Vacancy"`;
      expect(Number(embedded)).toBe(1);
    },
    { timeout: 20_000, interval: 250 },
  );
  /* One source failed; the other still worked and the failure is on record. */
  expect(await app.ctx.db.sourceRun.findFirst({ where: { sourceKey: 'remoteok' } })).toMatchObject({ ok: false, error: 'HttpStatusError: HTTP 500 from remoteok.com' });
});

it('shows the agent as online and publishes the allowed sites for the browser import', async () => {
  expect(await app.services.ai.status()).toMatchObject({ online: true, heartbeat: { provider: 'fake', version: 'test', problem: null } });
  expect(JSON.parse(await readFile(join(folder, 'allowed-sites.json'), 'utf8'))).toEqual({ sites: [] });
});

it('scores again only when the owner has stopped editing the profile', async () => {
  for (let edit = 0; edit < 3; edit += 1) await app.ctx.queues.task('score', {}, 60_000);
  const waiting = (await queues.tasks.getDelayed()).filter((job) => job.name === 'score');
  expect(waiting).toHaveLength(1);
  expect(waiting[0]!.timestamp + waiting[0]!.delay - Date.now()).toBeGreaterThan(55_000);
  await waiting[0]!.remove();
});
