import { beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from './harness.js';

const PASSWORD = 'correct horse battery';
let app: TestApp;
let token: string;
beforeAll(async () => {
  app = await createTestApp();
});

describe('owner account', () => {
  it('is created once', async () => {
    const { auth } = app.services;
    expect(await auth.state(undefined)).toEqual({ needsSetup: true, authenticated: false, locale: null });
    await expect(auth.setup('short', 'ru', false)).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
    token = await auth.setup(PASSWORD, 'pl', true);
    await expect(auth.setup(PASSWORD, 'pl', false)).rejects.toMatchObject({ code: 'ALREADY_SET_UP' });
    expect(await auth.state(token)).toEqual({ needsSetup: false, authenticated: true, locale: 'pl' });
  });
  it('starts with suggestions that count as nothing until confirmed', async () => {
    expect((await app.services.profile.facts()).length).toBeGreaterThan(3);
    expect(await app.services.profile.confirmedFacts()).toEqual([]);
  });
  it('stores only hashes', async () => {
    const [owner, session] = await Promise.all([app.ctx.db.owner.findFirstOrThrow(), app.ctx.db.session.findFirstOrThrow()]);
    expect(owner.passwordHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify([owner, session])).not.toContain(token);
  });
  it('ends sessions on logout, on password change and after two weeks', async () => {
    const { auth } = app.services;
    const second = await auth.login(PASSWORD);
    await auth.logout(second);
    expect(await auth.isValid(second)).toBe(false);
    const fresh = await auth.changePassword(PASSWORD, `${PASSWORD} 2`);
    expect(await auth.isValid(token)).toBe(false);
    expect(await auth.isValid(fresh)).toBe(true);
    app.clock.advance(15 * 86_400_000);
    expect(await auth.isValid(fresh)).toBe(false);
  });
  it('stops guessing after eight failures, even with the right password, and lets the owner in later', async () => {
    const { auth } = app.services;
    const guesses = await Promise.allSettled(Array.from({ length: 12 }, () => auth.login('wrong password')));
    const codes = guesses.map((guess) => (guess.status === 'rejected' ? (guess.reason as { code: string }).code : 'ok'));
    expect(codes).not.toContain('ok');
    await expect(auth.login(`${PASSWORD} 2`)).rejects.toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });
    app.clock.advance(16 * 60_000);
    expect(await auth.login(`${PASSWORD} 2`)).toBeTruthy();
  });
  it('keeps the audit free of personal data', async () => {
    const rows = await app.services.audit.list();
    expect(rows.map((row) => row.action)).toEqual(expect.arrayContaining(['auth.setup', 'auth.login', 'auth.failed', 'auth.password_changed']));
    expect(JSON.stringify(rows)).not.toMatch(/correct horse|wrong password/);
  });
  it('exports everything without secrets, then deletes everything', async () => {
    const { body } = await app.services.ownerData.export();
    expect(Object.keys(JSON.parse(body))).toContain('facts');
    expect(body).not.toContain('$argon2id$');
    await expect(app.services.ownerData.wipe('wrong password')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    await app.services.ownerData.wipe(`${PASSWORD} 2`);
    expect(await app.services.auth.state(undefined)).toMatchObject({ needsSetup: true });
    expect(await app.ctx.db.fact.count()).toBe(0);
  });
});
