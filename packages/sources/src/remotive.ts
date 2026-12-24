import { htmlToText, parseSalary, type RawVacancyInput } from '@careerpilot/core';
import { z } from 'zod';
import { parseJson, SourceFormatError, type SourceAdapter } from './adapter.js';

const responseSchema = z.object({ jobs: z.array(z.unknown()) });
const jobSchema = z.object({
  id: z.number(),
  url: z.string(),
  title: z.string(),
  company_name: z.string().default(''),
  tags: z.array(z.string()).default([]),
  job_type: z.string().nullish(),
  publication_date: z.string().nullish(),
  candidate_required_location: z.string().nullish(),
  salary: z.string().nullish(),
  description: z.string().default(''),
});

const configSchema = z.object({ searches: z.array(z.string().trim().min(2).max(80)).max(3).default(['automation', 'support']) });

export const remotive: SourceAdapter<z.infer<typeof configSchema>> = {
  key: 'remotive',
  enabledByDefault: true,
  requiredEnv: [],
  configSchema,
  policy: {
    name: 'Remotive',
    homepage: 'https://remotive.com',
    termsUrl: 'https://remotive.com/remote-jobs/api',
    termsCheckedAt: '2026-12-24',
    access: 'api',
    maxRequestsPerDay: 4,
    minIntervalMs: 31_000,
    runEveryMinutes: 12 * 60,
    attribution: 'Remotive',
    notes: 'Link back to Remotive and name it as the source. Listings are delayed by 24 hours. Do not pass them on to other job sites.',
  },
  async fetch({ config, request }) {
    const found = new Map<number, RawVacancyInput>();
    for (const search of config.searches) {
      const { text } = await request(`https://remotive.com/api/remote-jobs?${new URLSearchParams({ search, limit: '100' })}`);
      const parsed = responseSchema.safeParse(parseJson('Remotive', text));
      if (!parsed.success) throw new SourceFormatError('Remotive', 'no job list');
      for (const entry of parsed.data.jobs) {
        const job = jobSchema.safeParse(entry);
        if (!job.success) continue;
        const { data } = job;
        found.set(data.id, {
          externalId: String(data.id),
          url: data.url,
          title: data.title,
          company: data.company_name,
          locations: data.candidate_required_location ? [data.candidate_required_location.slice(0, 200)] : [],
          workMode: 'REMOTE',
          employmentType: data.job_type === 'part_time' ? 'PART_TIME' : data.job_type === 'full_time' ? 'FULL_TIME' : 'UNKNOWN',
          contractTypes: data.job_type === 'internship' ? ['INTERNSHIP'] : [],
          salary: data.salary ? parseSalary(data.salary) : null,
          description: htmlToText(data.description).slice(0, 60_000),
          tags: data.tags.slice(0, 100),
          postedAt: data.publication_date ? new Date(`${data.publication_date.replace(/Z$/, '')}Z`) : null,
        });
      }
    }
    return [...found.values()];
  },
};
