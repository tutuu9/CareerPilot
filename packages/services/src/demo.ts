import type { RawVacancyInput } from '@careerpilot/core';
import type { Ctx } from './context.js';
import type { ApplicationService } from './applications.js';
import type { VacancyService } from './vacancies.js';

const HOST = 'https://demo.careerpilot.invalid';

const VACANCIES: RawVacancyInput[] = [
  {
    externalId: 'demo-1',
    url: `${HOST}/1`,
    title: 'Junior AI Automation Specialist (DEMO)',
    company: 'Przykładowa Firma Alfa',
    locations: ['Gdańsk'],
    description: 'To jest wymyślona oferta do testów.\nBudowa automatyzacji w n8n i Make.\nPraca z API modeli językowych (Claude, OpenAI).\nMile widziany TypeScript lub Python.\nJęzyk angielski B2.\nPraca hybrydowa, umowa zlecenie lub B2B.\nWynagrodzenie: 35 - 50 zł/h brutto.',
  },
  {
    externalId: 'demo-2',
    url: `${HOST}/2`,
    title: 'IT Support / Helpdesk, część etatu (DEMO)',
    company: 'Przykładowa Firma Beta',
    locations: ['Gdynia'],
    description: 'To jest wymyślona oferta do testów.\nWsparcie użytkowników Windows i Microsoft 365.\nObsługa zgłoszeń w Jira.\nPraca stacjonarna, część etatu, umowa zlecenie.\nJęzyk polski B2, język angielski B1.\nWynagrodzenie: 32 - 38 zł/h brutto.',
  },
  {
    externalId: 'demo-3',
    url: `${HOST}/3`,
    title: 'Senior Backend Engineer (DEMO)',
    company: 'Przykładowa Firma Gamma',
    locations: ['Warszawa'],
    description: 'To jest wymyślona oferta do testów.\nNode.js, NestJS, PostgreSQL, Kubernetes, AWS.\nMinimum 6 lat doświadczenia.\nPraca stacjonarna, umowa o pracę.\nWynagrodzenie: 22000 - 28000 PLN miesięcznie.',
  },
];

/** Invented records under a host that cannot exist. Marked, and left out of statistics and reports. */
export async function seedDemo(ctx: Ctx, vacancies: VacancyService, applications: ApplicationService): Promise<number> {
  const { created } = await vacancies.ingest('demo', VACANCIES, { isDemo: true });
  const first = await ctx.db.vacancy.findFirst({ where: { sourceKey: 'demo', externalId: 'demo-2' } });
  if (first && created > 0) await applications.create({ vacancyId: first.id, company: '', title: '', status: 'APPLIED', appliedAt: null, url: '', channel: 'DEMO', location: '', salary: '', contact: '', notes: '' });
  return created;
}

export async function removeDemo(ctx: Ctx): Promise<number> {
  await ctx.db.application.deleteMany({ where: { isDemo: true } });
  const { count } = await ctx.db.vacancy.deleteMany({ where: { isDemo: true } });
  return count;
}
