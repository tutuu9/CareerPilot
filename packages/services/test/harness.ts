import { createDb } from '@careerpilot/db';
import { HttpStatusError, SecretBox, type SafeFetchOptions } from '@careerpilot/core';
import { randomBytes } from 'node:crypto';
import { afterAll, inject } from 'vitest';
import { createServices, loadConfig, type Ctx, type Services, type TaskName } from '../src/index.js';

export type Route = (url: URL, options: SafeFetchOptions | undefined) => unknown;
export interface TestApp {
  ctx: Ctx;
  services: Services;
  tasks: Array<{ name: TaskName; data: Record<string, unknown> }>;
  aiQueue: Array<{ jobId: string; delayMs: number }>;
  requests: Array<{ url: string; options: SafeFetchOptions | undefined }>;
  /** Answers by host. An address without a route fails the test. */
  routes: Record<string, Route>;
  clock: { now: Date; advance(ms: number): void };
  slept: number[];
}

/** A copy of the migrated database, a stopped clock and a network that exists only in the test. */
export async function createTestApp(env: Record<string, string> = {}): Promise<TestApp> {
  const base = inject('databaseUrl');
  const name = `test_${randomBytes(6).toString('hex')}`;
  const admin = createDb(base.replace(/\/template_app/, '/postgres'));
  await admin.$executeRawUnsafe(`CREATE DATABASE ${name} TEMPLATE template_app`);
  await admin.$disconnect();
  const db = createDb(base.replace(/\/template_app/, `/${name}`));

  const clock = { now: new Date('2026-12-24T09:00:00Z'), advance: (ms: number) => void (clock.now = new Date(clock.now.getTime() + ms)) };
  const app = { tasks: [], aiQueue: [], requests: [], routes: {}, slept: [], clock } as unknown as TestApp;
  const config = loadConfig({ DATABASE_URL: base, REDIS_URL: inject('redisUrl'), ENCRYPTION_KEY: randomBytes(32).toString('base64'), ...env });
  app.ctx = {
    db,
    config,
    box: new SecretBox(config.ENCRYPTION_KEY),
    now: () => clock.now,
    sleep: async (ms) => {
      app.slept.push(ms);
      clock.advance(ms);
    },
    queues: {
      task: async (task, data = {}) => void app.tasks.push({ name: task, data }),
      ai: async (jobId, delayMs = 0) => void app.aiQueue.push({ jobId, delayMs }),
    },
    fetch: async (url, options) => {
      app.requests.push({ url, options });
      const target = new URL(url);
      const route = app.routes[target.hostname];
      if (!route) throw new Error(`No test route for ${target.hostname}`);
      const answer = await route(target, options);
      if (typeof answer === 'number') throw new HttpStatusError(answer, url);
      return { status: 200, url, headers: new Headers(), text: typeof answer === 'string' ? answer : JSON.stringify(answer) };
    },
  };
  app.services = createServices(app.ctx);
  afterAll(() => db.$disconnect());
  return app;
}
