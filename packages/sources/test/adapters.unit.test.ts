import { describe, expect, it } from 'vitest';
import { rawVacancySchema, type SafeFetchOptions } from '@careerpilot/core';
import { ADAPTERS, adapterByKey, looksBlocked, missingEnv, parseFeed, parseJobPosting, parsePastedText, parsePlainPage, splitTitle, type SourceEnv } from '../src/index.js';

type Call = { url: string; options?: SafeFetchOptions };

/** Runs an adapter against a saved answer and checks its output against the shared contract. */
async function run(key: string, body: unknown, config: unknown = {}, env: SourceEnv = {}) {
  const adapter = adapterByKey(key)!;
  const calls: Call[] = [];
  const raw = await adapter.fetch({
    config: adapter.configSchema.parse(config),
    env,
    request: async (url, options) => {
      calls.push({ url, options });
      return { status: 200, url, headers: new Headers(), text: typeof body === 'string' ? body : JSON.stringify(body) };
    },
  });
  return { calls, items: raw.map((item) => rawVacancySchema.parse(item)) };
}

describe('Remotive', () => {
  const job = { id: 1, url: 'https://remotive.com/remote-jobs/x-1', title: 'Automation Specialist', company_name: 'Acme', tags: ['n8n'], job_type: 'part_time', publication_date: '2026-12-18T17:17:18', candidate_required_location: 'Europe', salary: '$14 - $20/hour', description: '<p>Hello</p>' };
  it('maps fields, merges searches and skips broken rows', async () => {
    const { items, calls } = await run('remotive', { jobs: [job, { id: 'broken' }] });
    expect(calls).toHaveLength(2);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ externalId: '1', workMode: 'REMOTE', employmentType: 'PART_TIME', salary: { min: 14, max: 20, currency: 'USD', period: 'HOUR' }, description: 'Hello' });
    expect(items[0]!.postedAt?.toISOString()).toBe('2026-12-18T17:17:18.000Z');
  });
  it('fails loudly when the format changes', async () => {
    await expect(run('remotive', { error: 'gone' })).rejects.toThrow(/unexpected format/);
    await expect(run('remotive', '<html>')).rejects.toThrow(/not JSON/);
  });
});

describe('Remote OK', () => {
  const job = { id: '9', url: 'https://remoteOK.com/remote-jobs/9', position: 'AI Support Engineer', company: 'NVIDIA', tags: ['support'], description: 'NVIDIA\u00e2\u0080\u0099s team', location: 'US Only', salary_min: 0, salary_max: 0, date: '2026-12-23T06:00:22+00:00' };
  it('skips the legal notice, filters by keyword and ignores zero pay', async () => {
    const { items } = await run('remoteok', [{ legal: 'notice', last_updated: 1 }, job, { ...job, id: '10', position: 'Head Chef', tags: ['food'] }]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ externalId: '9', salary: null, locations: ['US Only'], description: 'NVIDIA’s team' });
  });
});

describe('Arbeitnow', () => {
  it('keeps remote jobs only by default', async () => {
    const job = { slug: 'a', url: 'https://www.arbeitnow.com/jobs/a', title: 'Support', company_name: 'X', remote: true, job_types: ['Teilzeit'], location: 'Berlin', created_at: 1_798_000_000 };
    const { items } = await run('arbeitnow', { data: [job, { ...job, slug: 'b', remote: false }] });
    expect(items.map((item) => item.externalId)).toEqual(['a']);
    expect(items[0]!.employmentType).toBe('PART_TIME');
  });
});

describe('Adzuna', () => {
  const env = { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'key' };
  const job = { id: '5', redirect_url: 'https://www.adzuna.pl/land/ad/5', title: '<strong>IT</strong> Support', description: 'x', created: '2026-12-20T10:00:00Z', company: { display_name: 'Acme' }, location: { display_name: 'Gdańsk, pomorskie' }, salary_min: 6000, salary_max: 8000 };
  it('shows stated pay and hides Adzuna estimates', async () => {
    const { items, calls } = await run('adzuna', { results: [job, { ...job, id: '6', salary_is_predicted: '1' }] }, { searches: ['IT support'] }, env);
    expect(calls[0]!.url).toContain('/jobs/pl/search/1?');
    expect(items.map((item) => item.salary)).toEqual([{ min: 6000, max: 8000, currency: 'PLN', period: 'MONTH' }, null]);
    expect(items[0]!.title).toBe('IT Support');
  });
});

describe('Jooble', () => {
  const job = { id: 7, link: 'https://pl.jooble.org/desc/7', title: 'Helpdesk', company: 'Acme', location: 'Gdynia', snippet: '&nbsp;Praca <b>zdalna</b>', salary: '30 - 40 zł/godz.', source: 'pracuj.pl', updated: '2026-12-22T00:00:00.0000000' };
  it('posts the search and keeps the original board', async () => {
    const { items, calls } = await run('jooble', { totalCount: 1, jobs: [job] }, { searches: ['helpdesk'] }, { JOOBLE_API_KEY: 'k' });
    expect(calls[0]).toMatchObject({ url: 'https://pl.jooble.org/api/k', options: { method: 'POST' } });
    expect(JSON.parse(calls[0]!.options!.body!)).toMatchObject({ keywords: 'helpdesk', location: 'Gdańsk' });
    expect(items[0]).toMatchObject({ origin: 'pracuj.pl', salary: { min: 30, max: 40, period: 'HOUR' }, description: 'Praca zdalna' });
  });
  it('never sends the key to another host', async () => {
    await expect(run('jooble', {}, {}, { JOOBLE_API_KEY: 'k', JOOBLE_HOST: 'jooble.org.evil.example' })).rejects.toThrow(/jooble.org/);
  });
});

describe('RSS', () => {
  const xml = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY big "boom">]><rss><channel>
    <item><title>Acme: AI &amp; Automation Junior</title><link>https://example.com/1?a=1&amp;b=2</link><guid>1</guid><pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>n8n &big;</p>]]></description></item>
    <item><title>No link</title></item><item><title>Script</title><link>javascript:alert(1)</link></item></channel></rss>`;
  it('reads RSS, ignores unusable links and does not expand entities', () => {
    const items = parseFeed(xml, 'Feed');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: 'AI & Automation Junior', company: 'Acme', url: 'https://example.com/1?a=1&b=2', origin: 'Feed' });
    expect(items[0]!.description).not.toContain('boom');
  });
  it('reads Atom', () => {
    const items = parseFeed('<feed><entry><title>Tester at Globex</title><link rel="alternate" href="https://example.com/2"/><id>2</id><updated>2026-12-23T10:00:00Z</updated></entry></feed>', 'Atom');
    expect(items[0]).toMatchObject({ title: 'Tester', company: 'Globex', url: 'https://example.com/2' });
  });
  it('rejects pages that are not feeds', () => {
    expect(() => parseFeed('<html><body>login</body></html>', 'X')).toThrow(/neither RSS nor Atom/);
  });
  it('splits company and title', () => {
    expect(splitTitle('Junior Developer')).toEqual({ title: 'Junior Developer', company: '' });
  });
});

describe('pages', () => {
  const posting = { '@context': 'https://schema.org', '@graph': [{ '@type': 'JobPosting', title: 'Junior AI Operator', description: '<p>n8n</p>', datePosted: '2026-12-20', employmentType: ['PART_TIME'], jobLocationType: 'TELECOMMUTE', hiringOrganization: { name: 'Acme' }, jobLocation: { address: { addressLocality: 'Gdańsk', addressRegion: 'pomorskie' } }, baseSalary: { currency: 'PLN', value: { minValue: 35, maxValue: 45, unitText: 'HOUR' } } }] };
  it('reads schema.org JobPosting', () => {
    const html = `<script type="application/ld+json">{bad</script><script type="application/ld+json">${JSON.stringify(posting)}</script>`;
    expect(parseJobPosting(html, 'https://example.com/1')).toMatchObject({ title: 'Junior AI Operator', company: 'Acme', workMode: 'REMOTE', employmentType: 'PART_TIME', locations: ['Gdańsk, pomorskie'], salary: { min: 35, max: 45, currency: 'PLN', period: 'HOUR' } });
  });
  it('falls back to visible text and refuses empty pages', () => {
    expect(parsePlainPage(`<title>Oferta</title><main>${'Opis stanowiska. '.repeat(20)}</main>`, 'https://example.com')?.title).toBe('Oferta');
    expect(parsePlainPage('<title>Oferta</title><main>Loading</main>', 'https://example.com')).toBeNull();
  });
  it('recognises a bot check', () => {
    expect(looksBlocked('<html><title>Just a moment</title>Enable JavaScript and cookies to continue</html>')).toBe(true);
    expect(looksBlocked(`<main>${'Opis stanowiska pracy. '.repeat(300)}</main><script src="captcha.js"></script>`)).toBe(false);
  });
  it('uses the first line of pasted text as the title', () => {
    expect(parsePastedText('Junior AI\nOpis\nn8n', 'https://example.com')).toMatchObject({ title: 'Junior AI', description: 'Opis\nn8n' });
  });
});

describe('policies', () => {
  it('every adapter states its limits, attribution and terms', () => {
    for (const { key, policy } of ADAPTERS) {
      expect(policy.maxRequestsPerDay, key).toBeGreaterThan(0);
      expect(policy.attribution, key).not.toBe('');
      expect(policy.notes, key).not.toBe('');
      if (key !== 'rss') expect(policy.termsUrl, key).toMatch(/^https:/);
    }
    expect(adapterByKey('remotive')!.policy.maxRequestsPerDay).toBeLessThanOrEqual(4);
    expect(adapterByKey('jooble')!.policy.maxRequestsPerDay).toBeLessThan(100);
  });
  it('sources that need a key stay off until it is set', () => {
    expect(missingEnv(adapterByKey('adzuna')!, {})).toEqual(['ADZUNA_APP_ID', 'ADZUNA_APP_KEY']);
    expect(ADAPTERS.filter((adapter) => adapter.enabledByDefault).map((adapter) => adapter.key)).toEqual(['remotive', 'remoteok']);
  });
});
