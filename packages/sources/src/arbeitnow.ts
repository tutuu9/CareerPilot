import { htmlToText } from '@careerpilot/core';
import { z } from 'zod';
import { parseJson, SourceFormatError, type SourceAdapter } from './adapter.js';

const responseSchema = z.object({ data: z.array(z.unknown()) });
const jobSchema = z.object({
  slug: z.string(),
  url: z.string(),
  title: z.string(),
  company_name: z.string().default(''),
  description: z.string().default(''),
  remote: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
  job_types: z.array(z.string()).default([]),
  location: z.string().nullish(),
  created_at: z.number().nullish(),
});
const configSchema = z.object({ remoteOnly: z.boolean().default(true) });

export const arbeitnow: SourceAdapter<z.infer<typeof configSchema>> = {
  key: 'arbeitnow',
  enabledByDefault: false,
  requiredEnv: [],
  configSchema,
  policy: {
    name: 'Arbeitnow',
    homepage: 'https://www.arbeitnow.com',
    termsUrl: 'https://www.arbeitnow.com/blog/job-board-api',
    termsCheckedAt: '2026-12-24',
    access: 'api',
    maxRequestsPerDay: 6,
    minIntervalMs: 60_000,
    runEveryMinutes: 12 * 60,
    attribution: 'Arbeitnow',
    notes: 'The listings checked were all in Germany. The page states no attribution rule; the source is named anyway.',
  },
  async fetch({ config, request }) {
    const { text } = await request('https://www.arbeitnow.com/api/job-board-api');
    const parsed = responseSchema.safeParse(parseJson('Arbeitnow', text));
    if (!parsed.success) throw new SourceFormatError('Arbeitnow', 'no job list');
    return parsed.data.data.flatMap((row) => {
      const job = jobSchema.safeParse(row);
      if (!job.success || (config.remoteOnly && !job.data.remote)) return [];
      const { data } = job;
      const types = data.job_types.join(' ').toLowerCase();
      return [
        {
          externalId: data.slug,
          url: data.url,
          title: data.title,
          company: data.company_name,
          locations: data.location ? [data.location] : [],
          workMode: data.remote ? ('REMOTE' as const) : ('UNKNOWN' as const),
          employmentType: /part|teilzeit/.test(types) ? ('PART_TIME' as const) : /full|vollzeit/.test(types) ? ('FULL_TIME' as const) : ('UNKNOWN' as const),
          description: htmlToText(data.description).slice(0, 60_000),
          tags: data.tags,
          postedAt: data.created_at ? new Date(data.created_at * 1000) : null,
        },
      ];
    });
  },
};
