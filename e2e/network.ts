import { setTimeout as sleep } from 'node:timers/promises';
import type { SafeFetch } from '../packages/core/dist/index.js';
import { HttpStatusError } from '../packages/core/dist/index.js';

const JUNIOR = `We look for a junior person to build automations in n8n. You will connect business systems, write small scripts in TypeScript and Node.js, watch running workflows and help colleagues who use them. Knowledge of Docker is welcome. We offer training, a mentor and flexible hours.`;
const remotiveJob = (id: number, title: string, company: string, description: string, extra: object = {}) => ({ id, url: `https://remotive.com/remote-jobs/test/${id}`, title, company_name: company, description: `<p>${description}</p>`, candidate_required_location: 'Europe', publication_date: '2026-12-20T10:00:00', job_type: 'full_time', ...extra });
const okJob = (id: string, position: string, company: string, description: string) => ({ id, url: `https://remoteok.com/remote-jobs/${id}`, position, company, description, tags: ['automation'], location: 'Europe', date: '2026-12-21T10:00:00Z' });

/** The outside world of the test. The second edition of the feed changes one posting. */
export function createNetwork() {
  const state = { edition: 1, telegram: [] as string[], calendar: [] as Array<Record<string, unknown>>, opened: [] as string[] };
  const routes: Record<string, (url: URL, body: string) => unknown> = {
    'remotive.com': () => ({
      jobs: [
        remotiveJob(1, 'Junior AI Automation Specialist', 'Baltic Testworks', JUNIOR, { salary: state.edition === 1 ? '6000 - 7000 PLN' : '7000 - 8500 PLN' }),
        remotiveJob(2, 'Senior Java Developer', 'Old Testbank', 'Eight years of Java, Spring and Oracle. You lead a team of developers.'),
      ],
    }),
    /* Comes second, so the Remotive posting is always the original and this one its copy. */
    'remoteok.com': async () => (await sleep(1500), [
      { legal: 'notice' },
      okJob('900001', 'Junior AI Automation Specialist', 'Baltic Testworks', JUNIOR),
      /* An agency's copy: no company name and a reworded title. */
      okJob('900002', 'AI Automation Specialist (junior, remote)', '', `${JUNIOR} Apply now.`),
    ]),
    'praca.example.com': () => `<title>IT Support</title><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', title: 'IT Support Specialist', description: 'Windows, Jira. Umowa zlecenie, część etatu.', employmentType: 'PART_TIME', hiringOrganization: { name: 'Gdańska Firma Testowa' }, jobLocation: { address: { addressLocality: 'Gdańsk' } } })}</script>`,
    'zamknieta.example.com': () => 403,
    'api-krs.ms.gov.pl': () => ({ odpis: { naglowekA: { stanZDnia: '20.12.2026', dataRejestracjiWKRS: '01.02.2020' }, dane: { dzial1: { danePodmiotu: { formaPrawna: 'SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ', nazwa: 'BALTIC TESTWORKS SP. Z O.O.', identyfikatory: { nip: '5260250274' } }, siedzibaIAdres: { siedziba: { miejscowosc: 'GDAŃSK' } } } } } }),
    'wykazpodatnikowvat.mf.gov.pl': () => ({ result: { subject: { name: 'BALTIC TESTWORKS SP. Z O.O.', nip: '5260250274', statusVat: 'Czynny', krs: '0000000001', accountNumbers: ['1'] }, requestId: 'test-1' } }),
    'oauth2.googleapis.com': (_url, body) => {
      const scope = 'https://www.googleapis.com/auth/calendar.events';
      return new URLSearchParams(body).get('grant_type') === 'authorization_code' ? { access_token: 'a', refresh_token: 'r', expires_in: 3600, scope } : { access_token: 'a', expires_in: 3600 };
    },
    'www.googleapis.com': (_url, body) => {
      const event = JSON.parse(body) as Record<string, unknown>;
      state.calendar.push(event);
      return event;
    },
    'api.telegram.org': (_url, body) => {
      state.telegram.push((JSON.parse(body) as { text: string }).text);
      return { ok: true };
    },
  };
  const fetch: SafeFetch = async (address, options) => {
    const url = new URL(address);
    const route = routes[url.hostname];
    if (!route) throw new Error(`The test tried to reach ${url.hostname}`);
    const answer = await route(url, typeof options?.body === 'string' ? options.body : '');
    if (typeof answer === 'number') throw new HttpStatusError(answer, address);
    return { status: 200, url: address, headers: new Headers(), text: typeof answer === 'string' ? answer : JSON.stringify(answer) };
  };
  return { state, fetch };
}
