import ExcelJS from 'exceljs';
import { readFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { applicationInputSchema, renderDocx, renderPdf, runTask, type PrintableDocument } from '../src/index.js';
import { createTestApp, type TestApp } from './harness.js';

let app: TestApp;
let folder: string;
const DAY = 86_400_000;
const input = (extra: object) => applicationInputSchema.parse(extra);

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'cp-'));
  for (const name of ['cv', 'tables', 'inbox']) await mkdir(join(folder, name));
  app = await createTestApp({ PRIVATE_DIR: folder, TELEGRAM_BOT_TOKEN: '1:secret', TELEGRAM_CHAT_ID: '42', REPORT_TIME: '08:30' });
  await app.services.auth.setup('correct horse battery', 'ru', false);
});

describe('applications', () => {
  it('keeps the history of moves and one application per vacancy', async () => {
    const { applications, vacancies } = app.services;
    await vacancies.ingest('rss', [{ externalId: '1', url: 'https://jobs.example.com/1', title: 'AI Operator', company: 'Acme', locations: ['Gdańsk'], description: 'n8n' }]);
    const vacancyId = (await app.ctx.db.vacancy.findFirstOrThrow()).id;
    const application = await applications.create(input({ vacancyId }));
    expect(application).toMatchObject({ company: 'Acme', title: 'AI Operator', status: 'SAVED', appliedAt: null });
    await expect(applications.create(input({ vacancyId }))).rejects.toMatchObject({ code: 'ALREADY_TRACKED' });
    await applications.move(application.id, { status: 'APPLIED', note: '' });
    app.clock.advance(3 * DAY);
    await applications.move(application.id, { status: 'REJECTED', note: 'mail' });
    const { events, appliedAt } = await applications.get(application.id);
    expect(events.map((event) => event.toStatus)).toEqual(['REJECTED', 'APPLIED', 'SAVED']);
    expect(appliedAt?.toISOString()).toBe('2026-12-24T09:00:00.000Z');
    expect(await applications.analytics()).toMatchObject({ total: 1, medianResponseDays: 3 });
  });

  it('suggests a follow-up after a week, once, and closes it on an answer', async () => {
    const { applications, schedule } = app.services;
    const { id } = await applications.create(input({ company: 'Globex', title: 'Helpdesk', status: 'APPLIED' }));
    expect(await schedule.createDueReminders()).toBe(0);
    app.clock.advance(8 * DAY);
    expect(await schedule.createDueReminders()).toBe(1);
    expect(await schedule.createDueReminders()).toBe(0);
    await applications.move(id, { status: 'SCREENING', note: '' });
    expect((await schedule.reminders()).length).toBe(0);
  });

  it('plans an interview, moves the card and gives an .ics file', async () => {
    const { applications, schedule } = app.services;
    const { id } = await applications.create(input({ company: 'Initech', title: 'IT Support', status: 'APPLIED' }));
    const startsAt = new Date(app.clock.now.getTime() + 20 * 3_600_000);
    const interview = await schedule.addInterview({ applicationId: id, startsAt, endsAt: new Date(startsAt.getTime() + 3_600_000), format: 'ONLINE', location: 'https://meet.example.com/x', notes: '' });
    expect((await applications.get(id)).status).toBe('INTERVIEW');
    const ics = await schedule.ics(interview.id);
    expect(ics).toMatch(/BEGIN:VEVENT[\s\S]*SUMMARY:Initech: IT Support/);
    expect(ics).toContain(`DTSTART:${startsAt.toISOString().replace(/[-:]|\.\d+/g, '')}`);
    expect(await schedule.createDueReminders()).toBe(1);
  });
});

describe('spreadsheets', () => {
  const csv = Buffer.from('Мои отклики;;;;\nКомпания;Должность;Дата;Статус;Ссылка\nHooli;AI Operator;12.11.2026;отказ;https://jobs.example.com/a\n=cmd;Helpdesk;01.12.2026;жду;\n;;;;\nUmbrella;Tester;;непонятно;javascript:alert(1)\n');

  it('previews without changing anything, imports once', async () => {
    const { tables } = app.services;
    const before = await app.ctx.db.application.count();
    const preview = await tables.preview(csv);
    expect(preview.mapping).toEqual({ company: 0, title: 1, appliedAt: 2, status: 3, url: 4 });
    expect(preview).toMatchObject({ total: 3, ready: 3, duplicates: 0 });
    expect(preview.sample.map((row) => row.status)).toEqual(['REJECTED', 'APPLIED', 'SAVED']);
    expect(await app.ctx.db.application.count()).toBe(before);
    expect(await tables.commit(csv, preview.mapping)).toEqual({ imported: 3, skipped: 0 });
    expect(await tables.commit(csv, preview.mapping)).toEqual({ imported: 0, skipped: 3 });
    /* The dated row without an answer is history, not a reason to write again. */
    expect(await app.services.schedule.createDueReminders()).toBe(0);
    const umbrella = await app.ctx.db.application.findFirstOrThrow({ where: { company: 'Umbrella' } });
    expect(umbrella).toMatchObject({ url: null, notes: 'непонятно' });
    /* An imported refusal has no known answer date, so it must not distort the median. */
    expect((await app.services.applications.analytics()).medianResponseDays).toBeLessThan(10);
  });

  it('reads real Excel files with dates and links', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Aplikacje');
    sheet.addRow(['Firma', 'Stanowisko', 'Data aplikacji', 'Status', 'Link']);
    sheet.addRow(['Soylent', 'Junior AI', new Date('2026-12-01T00:00:00Z'), 'Rozmowa', { text: 'oferta', hyperlink: 'https://jobs.example.com/s' }]);
    const { sample } = await app.services.tables.preview(Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(sample[0]).toMatchObject({ company: 'Soylent', status: 'INTERVIEW', url: 'https://jobs.example.com/s' });
    expect(sample[0]!.appliedAt?.toISOString().slice(0, 10)).toBe('2026-12-01');
  });

  it('exports CSV and XLSX that cannot run formulas', async () => {
    const { tables } = app.services;
    const text = (await tables.export('applications', 'csv')).body.toString('utf8');
    expect(text).toContain("'=cmd");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await tables.export('applications', 'xlsx')).body as unknown as ExcelJS.Buffer);
    const companies = workbook.worksheets[0]!.getColumn(1).values.map(String);
    expect(companies).toContain("'=cmd");
  });

  it('refuses other files', async () => {
    await expect(app.services.tables.preview(Buffer.from('%PDF-1.7 ...'))).rejects.toMatchObject({ code: 'FILE_TYPE' });
    await expect(app.services.tables.preview(Buffer.from([0x50, 0x4b, 3, 4, 0, 0]))).rejects.toMatchObject({ code: 'FILE_UNREADABLE' });
  });
});

describe('CV import', () => {
  const printable: PrintableDocument = {
    type: 'CV',
    locale: 'pl',
    name: 'Testowa Osoba',
    contacts: ['person@example.com'],
    languages: [{ code: 'pl', level: 'C1' }],
    clause: true,
    createdAt: new Date('2026-12-24'),
    content: {
      headline: { text: 'Młodszy specjalista AI', factIds: [], about: 'NEUTRAL' },
      summary: [{ text: 'Buduję automatyzacje w n8n i TypeScript. Работаю с NestJS. Zażółć gęślą jaźń.', factIds: [], about: 'PROFILE' }],
      skills: [{ name: 'Docker', factIds: [] }],
      entries: [{ factId: 'x', section: 'PROJECT', title: 'Order bot', period: '2026', bullets: Array.from({ length: 6 }, (_, index) => ({ text: `Punkt ${index} ${'opis projektu '.repeat(12)}`, factIds: [], about: 'PROFILE' as const })) }],
      notes: [],
    },
  };

  it('reads PDF and DOCX, keeps Polish and Russian letters, and only suggests facts', async () => {
    await writeFile(join(folder, 'cv', 'cv.pdf'), await renderPdf(printable));
    const { files, profile } = app.services;
    expect((await files.list('cv')).map((file) => file.name)).toEqual(['cv.pdf']);
    const { documentId, suggested, alreadyImported } = await profile.importCv('cv.pdf', await files.read('cv', 'cv.pdf'));
    expect(alreadyImported).toBe(false);
    expect(suggested).toBeGreaterThanOrEqual(3);
    const { text } = await app.ctx.db.document.findUniqueOrThrow({ where: { id: documentId } });
    expect(text).toContain('Zażółć gęślą jaźń');
    expect(text).toContain('Работаю с NestJS');
    expect(await profile.confirmedFacts()).toEqual([]);
    expect(await profile.importCv('again.pdf', await readFile(join(folder, 'cv', 'cv.pdf')))).toMatchObject({ alreadyImported: true });
    expect(await profile.importCv('cv.docx', await renderDocx(printable))).toMatchObject({ alreadyImported: false, suggested: 0 });
    /* What the AI claims to have read must be in the CV text. */
    const base = { detail: '', tags: [], level: '', period: '', url: '' };
    expect(await profile.applyCvParse(documentId, { fullName: '', headline: '', facts: [{ ...base, kind: 'PROJECT', title: 'Order bot' }, { ...base, kind: 'EXPERIENCE', title: 'Google, Staff Engineer' }] })).toBe(1);
  });

  it('refuses paths outside the folder and files that only look like a CV', async () => {
    await expect(app.services.files.read('cv', '../../.env')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(app.services.profile.importCv('cv.pdf', Buffer.from('just text'))).rejects.toMatchObject({ code: 'FILE_TYPE' });
  });
});

describe('browser import', () => {
  const file = (name: string, items: object[]) => writeFile(join(folder, 'inbox', name), JSON.stringify({ site: 'pracuj.pl', capturedAt: '2026-12-24T10:00:00Z', items }));
  it('waits for the owner to accept the terms, then takes only links of that site', async () => {
    await file('a.json', [{ url: 'https://www.pracuj.pl/praca/x,oferta,1', title: 'Helpdesk', company: 'Beta', locations: ['Gdynia'] }]);
    expect(await runTask(app.services, 'inbox', {}, null)).toBe(0);
    expect((await app.services.inbox.history())[0]).toMatchObject({ error: 'SITE_NOT_ALLOWED' });
    await app.services.sources.acknowledgeSite('pracuj.pl', true);
    await file('b.json', [
      { url: 'https://www.pracuj.pl/praca/x,oferta,2', title: 'Helpdesk', company: 'Beta', locations: ['Gdynia'] },
      { url: 'https://evil.example/pracuj.pl', title: 'Fake' },
    ]);
    expect(await app.services.inbox.process()).toBe(1);
    expect(await app.services.inbox.process()).toBe(0);
    await expect(app.services.sources.acknowledgeSite('linkedin.com', true)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('daily report', () => {
  it('goes out once after the set time, and never contains demo data', async () => {
    const { report } = app.services;
    const sent: string[] = [];
    app.routes['api.telegram.org'] = (_url, options) => {
      sent.push(JSON.parse(options!.body!).text);
      return { ok: true };
    };
    app.clock.now = new Date('2027-01-08T07:00:00Z');
    expect(await report.sendDue()).toBe('not-due');
    app.clock.now = new Date('2027-01-08T15:00:00Z');
    const outcomes = await Promise.all([report.sendDue(), report.sendDue()].map((entry) => entry.catch(() => 'conflict')));
    expect(outcomes.filter((outcome) => outcome === 'sent')).toHaveLength(1);
    expect(await report.sendDue()).toBe('not-due');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('CareerPilot, отчёт за 08.01.2027');
    expect(JSON.parse(app.requests.at(-1)!.options!.body!)).toMatchObject({ chat_id: '42', parse_mode: 'HTML' });
  });
  it('gives up after five failures and hides the token', async () => {
    const { report } = app.services;
    app.routes['api.telegram.org'] = () => 401;
    app.clock.now = new Date('2027-01-09T15:00:00Z');
    const outcomes = [];
    for (let attempt = 0; attempt < 7; attempt += 1) outcomes.push(await report.sendDue());
    expect(outcomes).toEqual([...Array(5).fill('failed'), 'not-due', 'not-due']);
    expect(JSON.stringify(await report.latest())).not.toContain('secret');
  });
});
