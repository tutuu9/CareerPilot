import { describe, expect, it } from 'vitest';
import { applicationInputSchema, candidateSchema, outreachEntrySchema } from '../src/index.js';
import { createTestApp } from './harness.js';

const app = await createTestApp();
const { applications, outreach, schedule, sources, vacancies } = app.services;
const candidate = (extra: object) => candidateSchema.parse(extra);
const entry = (extra: object) => outreachEntrySchema.parse(extra);
const verdicts = async (...items: object[]) => (await outreach.check(items.map(candidate))).map((row) => row.verdict);
const LETTER = { subject: 'Staż – Test Osoba', body: 'Dzień dobry,\npiszę do Acme, bo…', link: 'https://mail.google.com/mail/#all/1' };

describe('outreach', () => {
  it('recognises a company by name, mail, mail domain and site', async () => {
    await applications.create(applicationInputSchema.parse({ company: 'Acme Sp. z o.o.', title: 'Staż', status: 'APPLIED', contact: 'biuro@acme.pl' }));
    await applications.create(applicationInputSchema.parse({ company: 'Jan Kowalski', title: 'Staż', status: 'APPLIED', contact: 'jan.firma@gmail.com' }));
    expect(
      await verdicts(
        { company: 'ACME' },
        { company: 'Acme Software House', email: 'praca@acme.pl' },
        { company: 'Someone', url: 'https://www.acme.pl/kariera' },
        { company: 'Other', email: 'JAN.firma@gmail.com' },
        { company: 'Other', email: 'anna.firma@gmail.com' },
        { company: 'Acme', title: 'Junior QA', url: 'https://jobs.example.com/qa' },
        { company: 'Acme', title: 'STAŻ' },
        { company: 'Acme (Grupa X)' },
      ),
    ).toEqual(['SAME', 'SAME', 'SAME', 'SAME', 'NEW', 'COMPANY', 'SAME', 'SAME']);
  });

  it('stores a letter once, with its text, and suggests no follow-up', async () => {
    const letter = entry({ outcome: 'sent', company: 'Globex', email: 'hr@globex.pl', url: 'https://globex.pl', channel: 'E-mail', cv: 'cv.pdf', confirmation: 'Gmail: sent', letter: LETTER });
    const { outcome, id } = await outreach.record(letter);
    expect(outcome).toBe('recorded');
    expect(await outreach.record(letter)).toEqual({ outcome: 'duplicate', id });
    const saved = await applications.get(id!);
    expect(saved).toMatchObject({ company: 'Globex', title: LETTER.subject, status: 'APPLIED', contact: 'hr@globex.pl', notes: 'CV: cv.pdf' });
    expect(saved.events.map((event) => event.note).join('\n')).toContain(LETTER.body);
    app.clock.advance(8 * 86_400_000);
    /* The two applications of the first test are due, the letter is not. */
    expect(await schedule.createDueReminders()).toBe(2);
  });

  it('keeps the posting of an application, and a skipped one stays out of the list', async () => {
    const posting = { company: 'Initech', title: 'Junior n8n Developer', url: 'https://jobs.example.com/n8n', location: 'Gdańsk', channel: 'Example Jobs', description: 'n8n, TypeScript. Umowa zlecenie.' };
    const { id } = await outreach.record(entry({ ...posting, outcome: 'sent', confirmation: 'Dziękujemy za zgłoszenie' }));
    expect((await applications.get(id!)).vacancy).toMatchObject({ title: posting.title, sourceKey: 'browser' });
    expect(await verdicts({ company: 'x', title: 'y', url: `${posting.url}?utm_source=mail` })).toEqual(['SAME']);

    const refused = { company: 'Hooli', title: 'Junior Java Developer', url: 'https://jobs.example.com/java', description: 'Java, 3 lata.' };
    await outreach.record(entry({ ...refused, outcome: 'skipped', reason: 'Inny stack: Java' }));
    expect(await outreach.check([candidate(refused)])).toMatchObject([{ verdict: 'SKIPPED', reason: 'Inny stack: Java' }]);
    expect(await app.ctx.db.vacancy.count({ where: { status: 'ACTIVE', company: 'Hooli' } })).toBe(0);
    expect((await vacancies.ingest('rss', [{ externalId: '9', url: refused.url, title: refused.title, company: refused.company, description: 'Java' }])).duplicates).toBe(1);

    await outreach.record(entry({ company: 'Solo', url: 'https://solo.pl', outcome: 'skipped', reason: 'Firma jednoosobowa' }));
    expect(await outreach.check([candidate({ company: 'Solo Studio', url: 'https://solo.pl/kontakt' })])).toMatchObject([{ verdict: 'SKIPPED', reason: 'Firma jednoosobowa' }]);
  });

  it('leaves to the owner what needs them, and finishes the same card later', async () => {
    const form = { company: 'Umbrella', title: 'IT Support', url: 'https://jobs.example.com/support', channel: 'Example Jobs' };
    const { id } = await outreach.record(entry({ ...form, outcome: 'owner', reason: 'Formularz pyta o wartości' }));
    expect(await applications.get(id!)).toMatchObject({ status: 'SAVED', appliedAt: null, reminders: [{ text: 'Umbrella: Formularz pyta o wartości' }] });
    expect(await outreach.record(entry({ ...form, outcome: 'sent', confirmation: 'OK' }))).toEqual({ outcome: 'recorded', id });
    expect((await applications.get(id!)).status).toBe('APPLIED');
  });

  it('counts the day and lists allowed sites', async () => {
    await sources.acknowledgeSite('olx.pl', true);
    expect(await outreach.start()).toEqual({ date: '2027-01-01', sentToday: 2, leftToday: 38, allowedSites: ['olx.pl'] });
    expect((await outreach.sentToday()).map((row) => row.company)).toEqual(['Initech', 'Umbrella']);
  });

  it('refuses a sent application without proof', () => {
    expect(outreachEntrySchema.safeParse({ company: 'Acme', outcome: 'sent', channel: 'E-mail' }).success).toBe(false);
    expect(outreachEntrySchema.safeParse({ company: 'Acme', outcome: 'skipped' }).success).toBe(false);
  });
});
