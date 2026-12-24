import { htmlToText } from '@careerpilot/core';
import { z } from 'zod';
import { parseJson, SourceFormatError, type SourceAdapter } from './adapter.js';

const jobSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  url: z.string(),
  position: z.string(),
  company: z.string().nullish(),
  tags: z.array(z.string()).default([]),
  description: z.string().default(''),
  location: z.string().nullish(),
  salary_min: z.number().nullish(),
  salary_max: z.number().nullish(),
  date: z.string().nullish(),
});

const configSchema = z.object({
  /** The API returns everything at once, so filtering happens here. */
  keywords: z.array(z.string().trim().min(2).max(80)).max(20).default(['automation', 'ai', 'support', 'node', 'typescript']),
});

export const remoteok: SourceAdapter<z.infer<typeof configSchema>> = {
  key: 'remoteok',
  enabledByDefault: true,
  requiredEnv: [],
  configSchema,
  policy: {
    name: 'Remote OK',
    homepage: 'https://remoteok.com',
    termsUrl: 'https://remoteok.com/api',
    termsCheckedAt: '2026-12-24',
    access: 'api',
    maxRequestsPerDay: 6,
    minIntervalMs: 60_000,
    runEveryMinutes: 6 * 60,
    attribution: 'Remote OK',
    notes: 'Link to the listing on Remote OK without nofollow and name it as the source. The logo may not be used.',
  },
  async fetch({ config, request }) {
    const { text } = await request('https://remoteok.com/api');
    const rows = z.array(z.unknown()).safeParse(parseJson('Remote OK', text));
    if (!rows.success) throw new SourceFormatError('Remote OK', 'no job list');
    const words = config.keywords.map((word) => word.toLowerCase());
    /* The first row is the legal notice; it has no position and fails the schema. */
    return rows.data.flatMap((row) => {
      const job = jobSchema.safeParse(row);
      if (!job.success) return [];
      const { data } = job;
      const haystack = [data.position, ...data.tags].join(' ').toLowerCase().split(/[^a-z0-9+#.]+/);
      if (words.length > 0 && !words.some((word) => haystack.includes(word))) return [];
      const hasPay = Boolean(data.salary_min && data.salary_max);
      return [
        {
          externalId: data.id,
          url: data.url,
          title: htmlToText(data.position),
          company: htmlToText(data.company ?? ''),
          locations: data.location?.trim() ? [htmlToText(data.location).slice(0, 200)] : [],
          workMode: 'REMOTE' as const,
          salary: hasPay ? { min: data.salary_min!, max: data.salary_max!, currency: 'USD', period: 'YEAR' as const } : null,
          description: htmlToText(data.description).slice(0, 60_000),
          tags: data.tags.slice(0, 100),
          postedAt: data.date ? new Date(data.date) : null,
        },
      ];
    });
  },
};
