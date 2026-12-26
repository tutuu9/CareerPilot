import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyRunSchema } from '../src/index.js';
import { createTestApp } from './harness.js';

const PRIVATE_DIR = mkdtempSync(join(tmpdir(), 'cp-apply-'));
for (const [folder, files] of Object.entries({ IT: ['CV.pdf'], Sklep: ['CV.pdf'], Two: ['a.pdf', 'b.pdf'], Empty: [], 'a&b': ['CV.pdf'] })) {
  mkdirSync(join(PRIVATE_DIR, 'cv', folder), { recursive: true });
  for (const file of files) writeFileSync(join(PRIVATE_DIR, 'cv', folder, file), '%PDF-');
}
const app = await createTestApp({ PRIVATE_DIR });
const { ai, apply, sources } = app.services;
const run = (extra: object = {}) => applyRunSchema.parse({ cv: 'Sklep', way: 'shops', sites: ['olx.pl'], count: 5, ...extra });
const beat = () => ai.beat({ provider: 'test', version: '1', problem: null });
const opened: string[] = [];
const open = () => apply.open(async (command) => void opened.push(command));

describe('the apply button', () => {
  it('offers folders with one PDF and the sites the owner allowed', async () => {
    await sources.acknowledgeSite('olx.pl', true);
    const options = await apply.options();
    expect(options.cvs.map((cv) => cv.name)).toEqual(['IT', 'Sklep']);
    expect(options.sites.filter((site) => site.allowed).map((site) => site.host)).toEqual(['olx.pl']);
    expect(options).toMatchObject({ agentOnline: false, leftToday: 40, last: null });
  });

  it('refuses what cannot work', async () => {
    await expect(apply.request(run())).rejects.toThrow('APPLY_AGENT_OFF');
    await beat();
    await expect(apply.request(run({ cv: 'Two' }))).rejects.toThrow('APPLY_NO_CV');
    await expect(apply.request(run({ sites: [] }))).rejects.toThrow('APPLY_NO_SITE');
    await expect(apply.request(run({ sites: ['olx.pl', 'pracuj.pl'] }))).rejects.toThrow('SITE_NOT_ALLOWED');
    await expect(apply.request(run({ sites: ['linkedin.com'] }))).rejects.toThrow('SITE_NOT_ALLOWED');
    expect(applyRunSchema.safeParse({ cv: 'IT', way: 'shops', count: 21 }).success).toBe(false);
    expect(await open()).toBe(false);
  });

  it('opens one window per click', async () => {
    await apply.request(run());
    await expect(apply.request(run())).rejects.toThrow('APPLY_WAITING');
    expect([await open(), await open()]).toEqual([true, false]);
    await apply.request(run({ cv: 'IT', way: 'letters', sites: ['olx.pl'] }));
    await open();
    expect(opened).toEqual(['/apply 5 shops cv=Sklep sites=olx.pl send=cv-message', '/apply 5 letters cv=IT']);
    expect((await apply.options()).last).toMatchObject({ command: opened[1], expired: false, error: null });
  });

  it('forgets an old click and shows why a window did not open', async () => {
    await apply.request(run());
    app.clock.advance(61_000);
    expect(await open()).toBe(false);
    expect((await apply.options()).last).toMatchObject({ expired: true, openedAt: null });
    await beat();
    await apply.request(run());
    expect(await apply.open(() => Promise.reject(new Error('CLAUDE_NOT_FOUND')))).toBe(false);
    expect((await apply.options()).last).toMatchObject({ error: 'CLAUDE_NOT_FOUND', openedAt: null });
    expect(await open()).toBe(false);
  });
});
