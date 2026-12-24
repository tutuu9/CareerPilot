import { pkceChallenge } from '@careerpilot/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { AiRunner, applicationInputSchema } from '../src/index.js';
import { createTestApp, type TestApp } from './harness.js';

const CALENDAR = 'https://www.googleapis.com/auth/calendar.events';
const GMAIL = 'https://www.googleapis.com/auth/gmail.readonly';

let app: TestApp;
let interviewId: string;
let inserted: Array<{ id: string; summary: string }>;
const google = { challenge: '', scope: CALENDAR, refresh: 200 as number, tokens: 0 };

const connect = async (feature: 'gmail' | 'calendar') => {
  const url = new URL(await app.services.google.start(feature));
  google.challenge = url.searchParams.get('code_challenge')!;
  return url;
};

beforeAll(async () => {
  app = await createTestApp({ GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'top-secret', MAIL_PROVIDER: 'google-oauth' });
  inserted = [];
  app.routes['oauth2.googleapis.com'] = (url, options) => {
    if (url.pathname === '/revoke') return {};
    const form = new URLSearchParams(options!.body);
    if (form.get('grant_type') === 'refresh_token') return google.refresh === 200 ? { access_token: `access-${(google.tokens += 1)}`, expires_in: 3600 } : google.refresh;
    if (form.get('code') !== 'good' || pkceChallenge(form.get('code_verifier') ?? '') !== google.challenge) return 400;
    return { access_token: 'access-0', refresh_token: 'refresh-0', expires_in: 3600, scope: google.scope };
  };
  app.routes['www.googleapis.com'] = (_url, options) => {
    const event = JSON.parse(options!.body!) as { id: string; summary: string };
    if (inserted.some((entry) => entry.id === event.id)) return 409;
    inserted.push(event);
    return event;
  };
  await app.services.auth.setup('correct horse battery', 'pl', false);
  const { id } = await app.services.applications.create(applicationInputSchema.parse({ company: 'Acme', title: 'AI Operator', status: 'APPLIED' }));
  const startsAt = new Date('2026-12-29T09:00:00Z');
  interviewId = (await app.services.schedule.addInterview({ applicationId: id, startsAt, endsAt: new Date('2026-12-29T10:00:00Z'), format: 'ONLINE', location: '', notes: '' })).id;
});

describe('OAuth', () => {
  it('asks only for the scope the feature needs, with PKCE and a state', async () => {
    const url = await connect('calendar');
    expect(url.hostname).toBe('accounts.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ scope: CALENDAR, code_challenge_method: 'S256', access_type: 'offline', redirect_uri: 'http://localhost:3000/api/google/callback' });
    expect(url.toString()).not.toContain('top-secret');
  });
  it('rejects a foreign, repeated or old state', async () => {
    const { google: service } = app.services;
    await expect(service.finish('good', 'foreign')).rejects.toMatchObject({ code: 'OAUTH_STATE' });
    const state = (await connect('calendar')).searchParams.get('state')!;
    app.clock.advance(11 * 60_000);
    await expect(service.finish('good', state)).rejects.toMatchObject({ code: 'OAUTH_STATE' });
    const fresh = (await connect('calendar')).searchParams.get('state')!;
    await service.finish('good', fresh);
    await expect(service.finish('good', fresh)).rejects.toMatchObject({ code: 'OAUTH_STATE' });
    expect(await service.status()).toMatchObject({ connected: true, calendar: true, gmail: false });
  });
  it('stores tokens encrypted', async () => {
    const row = await app.ctx.db.oAuthAccount.findFirstOrThrow();
    expect(JSON.stringify(row)).not.toMatch(/access-0|refresh-0/);
    expect(app.ctx.box.open(row.refreshToken, 'google-token')).toBe('refresh-0');
    expect(() => app.ctx.box.open(row.refreshToken, 'other-purpose')).toThrow();
  });
  it('notices when the owner unticks the permission', async () => {
    const state = (await connect('gmail')).searchParams.get('state')!;
    await expect(app.services.google.finish('good', state)).rejects.toMatchObject({ code: 'OAUTH_SCOPE_DECLINED' });
  });
});

describe('calendar', () => {
  it('writes nothing before the owner confirms exactly what they saw, and writes it once', async () => {
    const { confirmations } = app.services;
    const proposal = await confirmations.proposeCalendarEvent(interviewId);
    expect(inserted).toEqual([]);
    expect(proposal.payload).toMatchObject({ event: { summary: 'Acme: AI Operator', start: { dateTime: '2026-12-29T09:00:00.000Z', timeZone: 'Europe/Warsaw' } } });
    await expect(confirmations.execute(proposal.id, 'x'.repeat(64))).rejects.toMatchObject({ code: 'CONFIRMATION_CHANGED' });
    expect(inserted).toEqual([]);
    const results = await Promise.allSettled([confirmations.execute(proposal.id, proposal.payloadHash), confirmations.execute(proposal.id, proposal.payloadHash)]);
    expect(results.map((entry) => entry.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(inserted).toHaveLength(1);
    await expect(confirmations.proposeCalendarEvent(interviewId)).rejects.toMatchObject({ code: 'ALREADY_IN_CALENDAR' });
  });
  it('refuses an expired or cancelled confirmation', async () => {
    const { confirmations } = app.services;
    await app.ctx.db.interview.update({ where: { id: interviewId }, data: { googleEventId: null } });
    const old = await confirmations.proposeCalendarEvent(interviewId);
    app.clock.advance(16 * 60_000);
    await expect(confirmations.execute(old.id, old.payloadHash)).rejects.toMatchObject({ code: 'CONFIRMATION_EXPIRED' });
    const cancelled = await confirmations.proposeCalendarEvent(interviewId);
    await confirmations.cancel(cancelled.id);
    await expect(confirmations.execute(cancelled.id, cancelled.payloadHash)).rejects.toMatchObject({ code: 'CONFIRMATION_USED' });
    expect(inserted).toHaveLength(1);
  });
});

describe('Gmail API', () => {
  it('reads mail, falls back to keywords without AI and never stores the body', async () => {
    google.scope = `${CALENDAR} ${GMAIL}`;
    await app.services.google.finish('good', (await connect('gmail')).searchParams.get('state')!);
    const body = Buffer.from('Dziękujemy za aplikację. Niestety wybraliśmy innego kandydata. PEŁNA-TREŚĆ-LISTU').toString('base64url');
    app.routes['gmail.googleapis.com'] = (url) =>
      url.pathname.endsWith('/messages')
        ? { messages: [{ id: '18f0aa11bb22cc33' }] }
        : { id: '18f0aa11bb22cc33', threadId: 't1', snippet: 'Dziękujemy za aplikację', internalDate: String(Date.parse('2026-12-24T08:00:00Z')), payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'HR <hr@acme.pl>' }, { name: 'Subject', value: 'Acme: rekrutacja' }], parts: [{ mimeType: 'text/plain', body: { data: body } }] } };
    const runner = new AiRunner(app.ctx, { name: 'off', canReadMail: false, run: () => Promise.reject(new Error('offline')) }, app.services);
    const job = await app.services.ai.syncMail();
    expect(await runner.process(job!.jobId)).toBe('done');
    const [mail] = await app.services.mail.list();
    expect(mail).toMatchObject({ classification: 'REJECTION', engine: 'RULES', suggestedStatus: 'REJECTED', accepted: null });
    expect((await app.services.ownerData.export()).body).not.toContain('PEŁNA-TREŚĆ-LISTU');
    expect(app.requests.filter((request) => request.url.includes('gmail.googleapis')).every((request) => (request.options?.method ?? 'GET') === 'GET')).toBe(true);
  });
  it('refreshes tokens and asks to sign in again when Google refuses', async () => {
    app.clock.advance(2 * 3_600_000);
    await app.services.google.readMail('x', 1, new Set());
    expect(google.tokens).toBe(1);
    app.clock.advance(2 * 3_600_000);
    google.refresh = 400;
    await expect(app.services.google.readMail('x', 1, new Set())).rejects.toMatchObject({ code: 'GOOGLE_REAUTH' });
    expect(await app.services.google.status()).toMatchObject({ needsReauth: true, gmail: false });
  });
  it('forgets the tokens even if Google cannot be reached', async () => {
    app.routes['oauth2.googleapis.com'] = () => 503;
    expect(await app.services.google.disconnect()).toEqual({ revoked: false });
    expect(await app.ctx.db.oAuthAccount.count()).toBe(0);
  });
});

describe('employer registers', () => {
  it('stores company data with source and date, without names of people', async () => {
    app.routes['api-krs.ms.gov.pl'] = () => ({ odpis: { naglowekA: { numerKRS: '0000000001', stanZDnia: '20.12.2026', dataRejestracjiWKRS: '01.02.2020' }, dane: { dzial1: { danePodmiotu: { formaPrawna: 'SPÓŁKA Z O.O.', nazwa: 'ACME SP. Z O.O.', identyfikatory: { nip: '5260250274', regon: '012345678' } }, siedzibaIAdres: { siedziba: { miejscowosc: 'GDAŃSK' } } }, dzial2: { reprezentacja: { sklad: [{ nazwisko: 'KOWALSKA' }] } } } } });
    app.routes['wykazpodatnikowvat.mf.gov.pl'] = () => ({ result: { subject: { name: 'ACME SP. Z O.O.', nip: '5260250274', statusVat: 'Czynny', krs: '0000000001', accountNumbers: ['1', '2'], representatives: [{ firstName: 'Anna', lastName: 'KOWALSKA' }] }, requestId: 'r-1' } });
    const employer = await app.services.employers.check({ name: 'Acme', nip: '', krs: '1' });
    expect(employer!.checks.map((check) => check.registry).sort()).toEqual(['KRS', 'VAT']);
    expect(employer!.checks.every((check) => check.sourceUrl.startsWith('https://') && check.fetchedAt.getTime() === app.clock.now.getTime())).toBe(true);
    expect(JSON.stringify(employer)).not.toContain('KOWALSKA');
    expect(employer!.nip).toBe('5260250274');
    await expect(app.services.employers.check({ name: 'Acme', nip: '1234567890', krs: '' })).rejects.toMatchObject({ code: 'NIP_INVALID' });
  });
});
