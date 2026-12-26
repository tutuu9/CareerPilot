import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../../../packages/services/test/harness.js';
import { createApp } from '../src/app.js';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'correct horse battery';
let app: TestApp;
let nest: NestExpressApplication;
let cookie = '';

const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, options: { cookie?: string; origin?: string | null; header?: boolean } = {}) => {
  const test = request(nest.getHttpServer())[method](`/api${path}`).set('cookie', options.cookie ?? cookie);
  if (options.origin !== null) test.set('origin', options.origin ?? ORIGIN);
  return options.header === false ? test : test.set('x-careerpilot', '1');
};

beforeAll(async () => {
  app = await createTestApp();
  await app.services.sources.ensure();
  nest = await createApp(app.services);
  await nest.init();
});
afterAll(() => nest.close());

describe('access', () => {
  it('sets up the owner and gives a protected cookie', async () => {
    expect((await call('get', '/auth/state')).body).toMatchObject({ needsSetup: true });
    const response = await call('post', '/auth/setup').send({ password: PASSWORD, locale: 'pl' }).expect(201);
    const header = String(response.headers['set-cookie']);
    expect(header).toMatch(/cp_session=[\w-]{40,}; Max-Age=\d+; Path=\/; Expires=.*; HttpOnly; SameSite=Lax/);
    cookie = header.split(';')[0]!;
    expect((await call('get', '/auth/state')).body).toMatchObject({ authenticated: true, locale: 'pl' });
  });

  it('closes every route except the public ones', async () => {
    const paths = ['/dashboard', '/profile', '/vacancies', '/vacancies/x', '/sources', '/applications', '/tables/export?kind=applications&format=csv', '/analytics', '/reminders', '/interviews', '/mail', '/documents', '/ai', '/google', '/google/callback?code=1&state=2', '/settings', '/data/export', '/employers?name=x', '/report/preview'];
    const answers = await Promise.all(paths.map((path) => call('get', path, { cookie: '' })));
    expect(answers.map((answer) => [answer.status, answer.body.code])).toEqual(paths.map(() => [401, 'UNAUTHENTICATED']));
    await call('get', '/health', { cookie: '' }).expect(200);
  });

  it('refuses changes that come from another site', async () => {
    const refused = [
      await call('post', '/reminders', { origin: 'https://evil.example' }).send({ dueAt: '2026-12-30', text: 'x' }),
      await call('post', '/reminders', { origin: null }).send({ dueAt: '2026-12-30', text: 'x' }),
      await call('post', '/reminders', { header: false }).send({ dueAt: '2026-12-30', text: 'x' }),
      await call('post', '/auth/login', { origin: 'https://evil.example', cookie: '' }).send({ password: PASSWORD }),
    ];
    expect(refused.map((answer) => answer.body.code)).toEqual(Array(4).fill('FORBIDDEN_ORIGIN'));
    expect(await app.ctx.db.reminder.count()).toBe(0);
    await call('post', '/reminders').send({ dueAt: '2026-12-30', text: 'x' }).expect(201);
  });
});

describe('answers', () => {
  it('names wrong fields and hides internal errors', async () => {
    const wrong = await call('get', '/vacancies?minScore=500&sort=evil').expect(400);
    expect(wrong.body).toEqual({ code: 'VALIDATION', details: { fields: ['minScore', 'sort'] } });
    expect((await call('get', '/nothing')).body).toEqual({ code: 'NOT_FOUND', details: {} });
    app.routes['jobs.example.com'] = () => 500;
    expect((await call('post', '/vacancies/import').send({ url: 'https://jobs.example.com/1' })).body).toEqual({ code: 'PAGE_REFUSED', details: { reason: 'HttpStatusError: HTTP 500 from jobs.example.com' } });
    const broken = await call('post', '/reminders').set('content-type', 'application/json').send('{bad').expect(400);
    expect(JSON.stringify(broken.body)).not.toContain('SyntaxError');
  });

  it('imports a table from a file with a Cyrillic name and exports it', async () => {
    const csv = Buffer.from('Компания;Должность;Статус\nHooli;AI Operator;отказ\n');
    const preview = await call('post', '/tables/preview').attach('file', csv, 'отклики.csv').expect(200);
    expect(preview.body).toMatchObject({ ready: 1, mapping: { company: 0, title: 1, status: 2 } });
    await call('post', '/tables/import').field('mapping', JSON.stringify(preview.body.mapping)).attach('file', csv, 'отклики.csv').expect(200);
    const file = await call('get', '/tables/export?kind=applications&format=csv').expect(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="careerpilot-applications-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(file.text).toContain('Hooli,AI Operator,REJECTED');
    await call('post', '/tables/import').field('mapping', '{"company":"x"}').attach('file', csv, 'a.csv').expect(400);
  });

  it('refuses files over the limit', async () => {
    const response = await call('post', '/tables/preview').attach('file', Buffer.alloc(8_100_000, 65), 'big.csv');
    expect(response.body.code).toBe('FILE_TOO_LARGE');
  });

  it('answers the main pages', async () => {
    const paths = ['/dashboard', '/profile', '/vacancies', '/sources', '/applications', '/analytics', '/reminders', '/interviews', '/interviews/calendar.ics', '/mail', '/documents', '/ai', '/google', '/settings', '/report/preview', '/data/export', '/vacancies/duplicates', '/tables/files'];
    const answers = await Promise.all(paths.map((path) => call('get', path)));
    expect(answers.map((answer, index) => [paths[index], answer.status])).toEqual(paths.map((path) => [path, 200]));
  });

  it('never shows configured secrets', async () => {
    const body = JSON.stringify((await call('get', '/settings')).body);
    expect(body).not.toContain(app.ctx.config.ENCRYPTION_KEY);
    expect(body).not.toContain('postgres');
  });

  it('returns from Google with a fixed code only', async () => {
    const response = await call('get', '/google/callback?error=access_denied&state=<script>').expect(302);
    expect(response.headers['location']).toBe(`${ORIGIN}/settings?google=OAUTH_DECLINED`);
  });

  it('deletes everything after the password and signs out', async () => {
    expect((await call('post', '/data/wipe').send({ password: 'nope' })).body.code).toBe('WRONG_PASSWORD');
    await call('post', '/data/wipe').send({ password: PASSWORD }).expect(200);
    expect((await call('get', '/auth/state')).body).toMatchObject({ needsSetup: true, authenticated: false });
  });
});
