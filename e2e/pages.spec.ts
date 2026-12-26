import { expect, test } from '@playwright/test';

const PAGES = ['/', '/vacancies', '/vacancies?view=duplicates', '/vacancies/import', '/applications', '/applications/import', '/apply', '/calendar', '/mail', '/documents', '/profile', '/analytics', '/sources', '/settings'];
const TITLES = { en: 'Today', pl: 'Dziś', ru: 'Сегодня' };

/* Runs after scenario.spec.ts, so the pages show real content. */
for (const [locale, title] of Object.entries(TITLES)) {
  test(`every page works in ${locale}, also on a phone`, async ({ page, context }) => {
    test.setTimeout(120_000);
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(`${page.url()} ${error.message}`));
    page.on('console', (message) => message.type() === 'error' && problems.push(`${page.url()} ${message.text()}`));
    const login = await page.request.post('/api/auth/login', { data: { password: 'correct horse battery' }, headers: { origin: 'http://localhost:3210', 'x-careerpilot': '1' } });
    expect(login.ok()).toBe(true);
    await context.addCookies([{ name: 'cp_locale', value: locale, url: 'http://localhost:3210' }]);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);

    const [vacancies, applications, documents] = await Promise.all(['/api/vacancies', '/api/applications', '/api/documents'].map(async (path) => (await page.request.get(path)).json()));
    const details = [`/vacancies/${vacancies.items[0].id}`, `/applications/${applications[0].id}`, ...documents.map((item: { id: string }) => `/documents/${item.id}`)];
    for (const path of [...PAGES, ...details]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('status', { name: /.+/ })).toHaveCount(0);
      await page.setViewportSize({ width: 375, height: 800 });
      /* Charts follow the new width a frame later; a real overflow stays. */
      const wider = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await expect.poll(wider, { message: `${path} is wider than the phone`, timeout: 3000 }).toBeLessThanOrEqual(0);
    }
    expect(problems).toEqual([]);
  });
}
