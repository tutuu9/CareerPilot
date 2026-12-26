import { htmlToText, type RawVacancyInput } from '@careerpilot/core';
import { z } from 'zod';
import { parseJson, SourceFormatError, type SourceAdapter } from './adapter.js';

const responseSchema = z.object({ results: z.array(z.unknown()) });
const jobSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  redirect_url: z.string(),
  title: z.string(),
  description: z.string().default(''),
  created: z.string().nullish(),
  company: z.object({ display_name: z.string().nullish() }).nullish(),
  location: z.object({ display_name: z.string().nullish(), area: z.array(z.string()).nullish() }).nullish(),
  salary_min: z.number().nullish(),
  salary_max: z.number().nullish(),
  salary_is_predicted: z.union([z.string(), z.number()]).nullish(),
  contract_time: z.string().nullish(),
});
const configSchema = z.object({
  country: z.string().regex(/^[a-z]{2}$/).default('pl'),
  where: z.string().trim().max(80).default('Gdańsk'),
  searches: z.array(z.string().trim().min(2).max(80)).max(5).default(['AI automation', 'IT support']),
});

export const adzuna: SourceAdapter<z.infer<typeof configSchema>> = {
  key: 'adzuna',
  enabledByDefault: false,
  requiredEnv: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'],
  configSchema,
  policy: {
    name: 'Adzuna',
    homepage: 'https://www.adzuna.pl',
    termsUrl: 'https://developer.adzuna.com/docs/terms_of_service',
    termsCheckedAt: '2026-12-24',
    access: 'api',
    maxRequestsPerDay: 50,
    minIntervalMs: 3_000,
    runEveryMinutes: 6 * 60,
    attribution: 'Jobs by Adzuna',
    notes: 'Personal job search is a permitted use. The Adzuna label with a link is required. Your plan limits are shown in your Adzuna account; support for "pl" is not stated in the documentation.',
  },
  async fetch({ config, env, request }) {
    const found = new Map<string, RawVacancyInput>();
    for (const what of config.searches) {
      const query = new URLSearchParams({
        app_id: env.ADZUNA_APP_ID ?? '',
        app_key: env.ADZUNA_APP_KEY ?? '',
        results_per_page: '50',
        what,
        ...(config.where ? { where: config.where } : {}),
        sort_by: 'date',
      });
      const { text } = await request(`https://api.adzuna.com/v1/api/jobs/${config.country}/search/1?${query}`);
      const parsed = responseSchema.safeParse(parseJson('Adzuna', text));
      if (!parsed.success) throw new SourceFormatError('Adzuna', 'no result list');
      for (const row of parsed.data.results) {
        const job = jobSchema.safeParse(row);
        if (!job.success) continue;
        const { data } = job;
        /* A predicted salary is Adzuna's estimate, not what the employer offers. */
        const stated = String(data.salary_is_predicted ?? '0') !== '1' && data.salary_min && data.salary_max;
        found.set(data.id, {
          externalId: data.id,
          url: data.redirect_url,
          title: htmlToText(data.title),
          company: data.company?.display_name ?? '',
          locations: data.location?.display_name ? [data.location.display_name] : [],
          employmentType: data.contract_time === 'part_time' ? 'PART_TIME' : data.contract_time === 'full_time' ? 'FULL_TIME' : 'UNKNOWN',
          salary: stated && config.country === 'pl' ? { min: data.salary_min!, max: data.salary_max!, currency: 'PLN', period: data.salary_max! >= 40_000 ? 'YEAR' : 'MONTH' } : null,
          description: htmlToText(data.description),
          postedAt: data.created ? new Date(data.created) : null,
        });
      }
    }
    return [...found.values()];
  },
};
