import type { RawVacancyInput } from '@careerpilot/core';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runTask, seedDemo, removeDemo, vacancyFilterSchema } from '../src/index.js';
import { createTestApp, type TestApp } from './harness.js';

let app: TestApp;
const list = (filter: Record<string, unknown> = {}) => app.services.vacancies.list(vacancyFilterSchema.parse(filter));
const titles = async (filter: Record<string, unknown> = {}) => (await list(filter)).items.map((item) => item.title);

const job = (id: string, extra: Partial<RawVacancyInput> = {}): RawVacancyInput => ({
  externalId: id,
  url: `https://jobs.example.com/${id}`,
  title: `Junior AI Automation ${id}`,
  company: `Acme ${id}`,
  locations: ['Gdańsk'],
  description: 'Praca z n8n i TypeScript. Umowa zlecenie. Praca hybrydowa. Wynagrodzenie: 40 - 50 zł/h',
  ...extra,
});

beforeAll(async () => {
  app = await createTestApp({ ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'key' });
  await app.services.auth.setup('correct horse battery', 'ru', true);
  await app.services.sources.ensure();
});
beforeEach(async () => {
  await app.ctx.db.vacancy.deleteMany();
  app.tasks.length = 0;
});

describe('intake', () => {
  it('tells new, unchanged and updated postings apart and keeps the history', async () => {
    const { vacancies } = app.services;
    expect(await vacancies.ingest('rss', [job('1')])).toMatchObject({ created: 1, updated: 0 });
    app.clock.advance(3_600_000);
    expect(await vacancies.ingest('rss', [job('1')])).toMatchObject({ created: 0, unchanged: 1 });
    app.clock.advance(3_600_000);
    expect(await vacancies.ingest('rss', [job('1', { description: 'Praca z n8n i Python. Wynagrodzenie: 60 zł/h' })])).toMatchObject({ updated: 1 });
    const { items } = await list({ state: 'updated' });
    const vacancy = await vacancies.get(items[0]!.id, { markViewed: true });
    const changes = vacancy.versions[0]!.changes as unknown as Array<{ field: string }>;
    expect(changes.map((change) => change.field)).toEqual(expect.arrayContaining(['salary', 'description']));
    expect(vacancy.firstSeenAt < vacancy.changedAt!).toBe(true);
    expect(await titles({ state: 'updated' })).toEqual([]);
    expect(await titles({ state: 'new' })).toEqual([]);
  });

  it('links the same job from another source, but never demo with real', async () => {
    const { vacancies } = app.services;
    await vacancies.ingest('rss', [job('1', { company: 'Acme Sp. z o.o.', title: 'Junior AI Automation (m/k)' })]);
    const second = { ...job('x9', { url: 'https://other.example.org/77', company: 'ACME', title: 'Junior AI Automation' }) };
    expect(await vacancies.ingest('adzuna', [second])).toMatchObject({ created: 0, duplicates: 1 });
    expect(await vacancies.ingest('demo', [second], { isDemo: true })).toMatchObject({ created: 1, duplicates: 0 });
    const { total, items } = await list({ includeDemo: 'false' });
    expect(total).toBe(1);
    expect(items[0]!.duplicates.map((entry) => entry.sourceKey)).toEqual(['adzuna']);
    /* The owner can undo the link, and the pair is not proposed again. */
    await vacancies.unlink(items[0]!.duplicates[0]!.id);
    expect((await list({ includeDemo: 'false' })).total).toBe(2);
    expect(await vacancies.duplicateCandidates()).toEqual([]);
  });

  it('skips broken records without losing the rest', async () => {
    expect(await app.services.vacancies.ingest('rss', [{ url: 'javascript:alert(1)', title: 'x' }, job('2')])).toMatchObject({ rejected: 1, created: 1 });
  });

  it('proposes near-identical postings for review instead of merging them', async () => {
    const { vacancies, embeddings } = app.services;
    await vacancies.ingest('rss', [job('1', { company: 'Acme', title: 'AI Operator' }), job('2', { company: '', title: 'Operator AI' }), job('3', { company: 'Globex', title: 'AI Operator' }), job('4', { company: 'Acme', title: 'VP, AI Safety' })]);
    const near = (seed: number) => Array.from({ length: 384 }, (_, index) => (index === 0 ? 1 : index === 1 ? seed / 100 : 0));
    /* Another company, or another job of the same company with the same text about itself, is not a duplicate. */
    expect(await embeddings.run({ embed: async (texts) => texts.map((_, index) => near(index)) })).toEqual({ embedded: 4, candidates: 2 });
    const [pair] = await vacancies.duplicateCandidates();
    expect((await list()).total).toBe(4);
    await vacancies.resolveDuplicate(pair!.id, true);
    expect((await list()).total).toBe(3);
    expect((await vacancies.get(pair!.aId)).similar.length).toBeGreaterThan(0);
  });
});

describe('filters', () => {
  beforeEach(async () => {
    await app.services.vacancies.ingest('rss', [
      job('gdansk'),
      job('remote', { locations: ['Europe'], workMode: 'REMOTE', description: 'Contract B2B. Salary 9000 - 12000 PLN per month', employmentType: 'FULL_TIME' }),
      job('part', { locations: ['Gdynia'], description: 'Część etatu. Praca stacjonarna. 31 zł/h brutto' }),
      job('silent', { locations: ['Kraków'], description: 'Brak szczegółów.' }),
    ]);
  });
  const ends = async (filter: Record<string, unknown>) => (await titles(filter)).map((title) => title.split(' ').at(-1)).sort();

  it('filters by city, mode, contract, pay and part time', async () => {
    expect(await ends({ cities: 'Trójmiasto', remoteAnywhere: 'false', includeUnknown: 'false' })).toEqual(['gdansk', 'part']);
    expect(await ends({ cities: 'Gdańsk', includeUnknown: 'false' })).toEqual(['gdansk', 'remote']);
    expect(await ends({ workModes: 'REMOTE,HYBRID', includeUnknown: 'false' })).toEqual(['gdansk', 'remote']);
    expect(await ends({ contractTypes: 'B2B', includeUnknown: 'false' })).toEqual(['remote']);
    expect(await ends({ employment: 'PART_TIME', includeUnknown: 'false' })).toEqual(['part']);
    expect(await ends({ minMonthlyPln: 8000, includeUnknown: 'false' })).toEqual(['gdansk', 'remote']);
  });
  it('keeps postings that do not state the value unless told otherwise', async () => {
    expect(await ends({ minMonthlyPln: 8000 })).toEqual(['gdansk', 'remote', 'silent']);
  });
  it('sorts by score and rescores when the profile changes', async () => {
    const { profile } = app.services;
    const scores = (await list()).items.map((item) => item.score!);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    const before = (await list({ q: 'gdansk' })).items[0]!.score!;
    const facts = await profile.facts();
    app.tasks.length = 0;
    await profile.confirmFacts(facts.map((fact) => fact.id));
    expect(app.tasks.map((task) => task.name)).toEqual(['rescore', 'score']);
    await runTask(app.services, 'rescore', {}, null);
    expect((await list({ q: 'gdansk' })).items[0]!.score!).toBeGreaterThan(before);
  });
});

describe('manual import', () => {
  it('reads schema.org data from a link', async () => {
    const posting = { '@type': 'JobPosting', title: 'AI Operator', description: 'n8n, Claude', hiringOrganization: { name: 'Acme' }, jobLocation: { address: { addressLocality: 'Gdynia' } } };
    app.routes['jobs.example.com'] = () => `<script type="application/ld+json">${JSON.stringify(posting)}</script>`;
    const { id, outcome } = await app.services.vacancies.importManually({ url: 'https://www.jobs.example.com/55?utm_source=x'.replace('www.', ''), text: '', title: '', company: '', location: '' });
    expect(outcome).toBe('created');
    expect(await app.services.vacancies.get(id)).toMatchObject({ title: 'AI Operator', cities: ['Gdynia'], origin: 'jobs.example.com', sourceKey: 'manual' });
  });
  it('stops at a bot check and accepts pasted text instead', async () => {
    app.routes['blocked.example.com'] = () => '<title>Just a moment</title>Enable JavaScript and cookies to continue';
    const input = { url: 'https://blocked.example.com/1', text: '', title: '', company: '', location: '' };
    await expect(app.services.vacancies.importManually(input)).rejects.toMatchObject({ code: 'PAGE_REFUSED' });
    expect(app.requests.filter((request) => request.url.includes('blocked')).length).toBe(1);
    const { outcome } = await app.services.vacancies.importManually({ ...input, text: 'IT Support\nWindows, Jira\nGdańsk', company: 'Beta', location: 'Gdańsk' });
    expect(outcome).toBe('created');
  });
  it('does not touch LinkedIn', async () => {
    const count = app.requests.length;
    await expect(app.services.vacancies.importManually({ url: 'https://pl.linkedin.com/jobs/view/1', text: '', title: '', company: '', location: '' })).rejects.toMatchObject({ code: 'SITE_FORBIDS_AUTOMATION' });
    expect(app.requests.length).toBe(count);
  });
});

describe('source runs', () => {
  const remotive = { jobs: [{ id: 1, url: 'https://remotive.com/remote-jobs/1', title: 'Automation Specialist', company_name: 'Acme', description: 'n8n', candidate_required_location: 'Europe' }] };

  it('respects the interval and the daily limit, and counts them in the database', async () => {
    const { sources } = app.services;
    app.routes['remotive.com'] = () => remotive;
    expect(await sources.run('remotive')).toMatchObject({ ok: true, created: 1 });
    expect(app.slept).toEqual([31_000]);
    app.clock.advance(60_000);
    expect(await sources.run('remotive')).toMatchObject({ ok: true, unchanged: 1 });
    app.clock.advance(60_000);
    const third = await sources.run('remotive');
    expect(third).toMatchObject({ ok: false, error: 'SOURCE_BUDGET_SPENT' });
    expect(app.requests.filter((request) => request.url.includes('remotive'))).toHaveLength(4);
    expect(await sources.due()).not.toContain('remotive');
    app.clock.advance(24 * 3_600_000);
    expect(await sources.due()).toContain('remotive');
    expect(await sources.run('remotive')).toMatchObject({ ok: true });
  });

  it('two parallel runs cannot both start', async () => {
    app.clock.advance(24 * 3_600_000);
    app.routes['remoteok.com'] = () => [];
    const results = await Promise.allSettled([app.services.sources.run('remoteok'), app.services.sources.run('remoteok')]);
    expect(results.filter((entry) => entry.status === 'rejected').map((entry) => (entry as PromiseRejectedResult).reason.code)).toEqual(['SOURCE_RUNNING']);
  });

  it('records a failure without the address, which may hold a key', async () => {
    app.routes['api.adzuna.com'] = () => 403;
    await app.services.sources.update('adzuna', { enabled: true });
    const result = await app.services.sources.run('adzuna');
    expect(result.error).toBe('HttpStatusError: HTTP 403 from api.adzuna.com');
  });

  it('refuses to turn on a source without its key and rejects a wrong config', async () => {
    await expect(app.services.sources.update('jooble', { enabled: true })).rejects.toMatchObject({ code: 'SOURCE_NEEDS_KEY' });
    await expect(app.services.sources.update('rss', { config: { feeds: [{ name: 'x', url: 'file:///etc/passwd' }] } })).rejects.toMatchObject({ code: 'SOURCE_CONFIG' });
  });
});

describe('demo data', () => {
  it('is marked, separate and removable', async () => {
    await seedDemo(app.ctx, app.services.vacancies, app.services.applications);
    expect((await list()).items.every((item) => item.isDemo && item.url.includes('.invalid/'))).toBe(true);
    expect((await app.services.applications.analytics()).total).toBe(0);
    expect((await app.services.tables.exportRows('vacancies')).rows).toEqual([]);
    await removeDemo(app.ctx);
    expect((await list()).total).toBe(0);
    expect(await app.ctx.db.application.count()).toBe(0);
  });
});
