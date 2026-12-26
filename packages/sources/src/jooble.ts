import { htmlToText, parseSalary, type RawVacancyInput } from '@careerpilot/core';
import { z } from 'zod';
import { parseJson, SourceFormatError, type SourceAdapter } from './adapter.js';

const responseSchema = z.object({ jobs: z.array(z.unknown()) });
const jobSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  link: z.string(),
  title: z.string(),
  company: z.string().nullish(),
  location: z.string().nullish(),
  snippet: z.string().nullish(),
  salary: z.string().nullish(),
  source: z.string().nullish(),
  type: z.string().nullish(),
  updated: z.string().nullish(),
});
const configSchema = z.object({
  location: z.string().trim().min(1).max(80).default('Gdańsk'),
  radiusKm: z.enum(['0', '4', '8', '16', '26', '40', '80']).default('26'),
  searches: z.array(z.string().trim().min(2).max(80)).min(1).max(5).default(['AI automation', 'IT support', 'helpdesk']),
});

/** The key sits in the path, so only Jooble's own hosts may receive it. */
const HOST = /^(?:[a-z]{2}\.)?jooble\.org$/;

export const jooble: SourceAdapter<z.infer<typeof configSchema>> = {
  key: 'jooble',
  enabledByDefault: false,
  requiredEnv: ['JOOBLE_API_KEY'],
  configSchema,
  policy: {
    name: 'Jooble',
    homepage: 'https://pl.jooble.org',
    termsUrl: 'https://jooble.org/api/about',
    termsCheckedAt: '2026-12-24',
    access: 'api',
    maxRequestsPerDay: 60,
    minIntervalMs: 2_000,
    runEveryMinutes: 4 * 60,
    attribution: 'Jooble',
    notes: 'The free plan allows 100 requests a day per key; CareerPilot stops at 60. A key works for one country only. Descriptions are short fragments.',
  },
  async fetch({ config, env, request }) {
    const host = env.JOOBLE_HOST || 'pl.jooble.org';
    if (!HOST.test(host)) throw new Error('JOOBLE_HOST must be a jooble.org address');
    const found = new Map<string, RawVacancyInput>();
    for (const keywords of config.searches) {
      const { text } = await request(`https://${host}/api/${encodeURIComponent(env.JOOBLE_API_KEY ?? '')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ keywords, location: config.location, radius: config.radiusKm, page: '1' }),
      });
      const parsed = responseSchema.safeParse(parseJson('Jooble', text));
      if (!parsed.success) throw new SourceFormatError('Jooble', 'no job list');
      for (const row of parsed.data.jobs) {
        const job = jobSchema.safeParse(row);
        if (!job.success) continue;
        const { data } = job;
        const updated = data.updated ? new Date(data.updated) : null;
        found.set(data.id, {
          externalId: data.id,
          url: data.link,
          title: htmlToText(data.title),
          company: data.company ?? '',
          locations: data.location ? [data.location] : [],
          salary: data.salary ? parseSalary(data.salary) : null,
          description: [htmlToText(data.snippet ?? ''), data.type ?? ''].filter(Boolean).join('\n'),
          sourceUpdatedAt: updated && !Number.isNaN(updated.getTime()) ? updated : null,
          origin: data.source?.slice(0, 100) || null,
        });
      }
    }
    return [...found.values()];
  },
};
