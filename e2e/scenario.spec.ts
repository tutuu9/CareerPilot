import { expect, test, type Page } from '@playwright/test';
import { makeCv, makeTable } from './files.ts';

const PASSWORD = 'correct horse battery';
const PROBLEMS = /MISSING_MESSAGE|INVALID|Content Security Policy|Hydration|Uncaught|Minified React/i;

test.describe.configure({ mode: 'serial' });

let page: Page;
const problems: string[] = [];
const stand = async (change = '') => (await (await page.request.get(`/__stand${change}`)).json()) as { telegram: string[]; calendar: Array<Record<string, unknown>>; opened: string[] };
const panel = (title: string | RegExp) => page.locator('section').filter({ has: page.getByRole('heading', { name: title }) }).first();
const openVacancy = async (title: string) => {
  await page.goto('/vacancies');
  await page.getByRole('link', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(title);
};

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => message.type() === 'error' && PROBLEMS.test(message.text()) && problems.push(message.text()));
});
test.afterEach(() => expect(problems).toEqual([]));

test('the owner sets a password and signs in', async () => {
  await page.goto('/');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Repeat the password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(page.getByText('7 suggested facts wait for your check')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Password').fill('something else');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Wrong password.')).toBeVisible();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
});

test('a CV gives suggestions, and only confirmed facts count', async () => {
  await page.goto('/profile');
  await page.getByLabel(/Also read projects and experience with AI/).check();
  await page.getByLabel('Choose a file').setInputFiles({ name: 'cv-test.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await makeCv() });
  await expect(page.getByText(/^Read\./)).toBeVisible();
  await expect(page.getByText('Mail sorter')).toBeVisible();
  /* Codex is in the starter list but is not true for this person. */
  await page.getByRole('button', { name: 'Delete "Codex"' }).click();
  await expect(page.getByText('Codex', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Confirm all' }).click();
  await expect(page.getByRole('heading', { name: /Suggestions to check/ })).toBeHidden();
  await expect(page.getByRole('heading', { name: /Confirmed facts/ })).toBeVisible();

  await page.getByLabel('Your languages').fill('pl B2, en B1');
  await page.getByLabel('Full name').fill('Jan Testowy');
  await page.getByRole('textbox', { name: 'E-mail' }).fill('jan@example.com');
  await panel('What you are looking for').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved, scores are being recalculated')).toBeVisible();
});

test('vacancies arrive from the sources, joined and explained', async () => {
  await openVacancy('Junior AI Automation Specialist');
  await expect(panel('Why this score').getByText('You know n8n.')).toBeVisible();
  await expect(page.getByText('Docker is not in your profile.')).toBeVisible();
  await expect(page.getByText(/1 statement was removed/)).toBeVisible();
  await expect(page.getByText('This quote is made up.')).toBeHidden();
  const source = panel('Source and dates');
  await expect(source.getByRole('link', { name: 'Remotive' })).toHaveAttribute('href', 'https://remotive.com/remote-jobs/test/1');
  await expect(source.getByRole('link', { name: 'Remote OK' })).toHaveAttribute('href', 'https://remoteok.com/remote-jobs/900001');

  await page.goto('/vacancies?view=duplicates');
  await expect(page.getByText(/Text similarity 9\d%/)).toBeVisible();
  await page.getByRole('button', { name: 'Different jobs' }).click();
  await expect(page.getByText('No pairs to check')).toBeVisible();
});

test('filters narrow the list and live in the address', async () => {
  await page.goto('/vacancies');
  await expect(page.getByRole('link', { name: 'Senior Java Developer' })).toBeVisible();
  await page.getByLabel('Match score from').fill('60');
  await page.getByLabel('Match score from').press('Enter');
  await expect(page.getByRole('link', { name: 'Senior Java Developer' })).toBeHidden();
  await expect(page).toHaveURL(/minScore=60/);
  await page.reload();
  await expect(page.getByLabel('Match score from')).toHaveValue('60');
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page.getByRole('link', { name: 'Senior Java Developer' })).toBeVisible();
});

test('a changed posting is noticed', async () => {
  await stand('?edition=2');
  await page.goto('/sources');
  await panel(/^Remotive/).getByRole('button', { name: 'Check now' }).click();
  await expect(panel(/^Remotive/).getByText(/changed 1/)).toBeVisible({ timeout: 25_000 });
  await page.goto('/vacancies?state=updated');
  await page.getByRole('link', { name: 'Junior AI Automation Specialist' }).click();
  await expect(panel('Changes in the posting')).toContainText('7,000–8,500 PLN per month');
});

test('a link is opened once, and pasted text replaces a refused page', async () => {
  await page.goto('/vacancies/import');
  await page.getByLabel('Link to the posting').fill('https://praca.example.com/oferta/5');
  await page.getByRole('button', { name: 'Add job' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('IT Support Specialist');
  await expect(panel('Posting text').getByText('Mandate contract', { exact: true })).toBeVisible();
  await expect(panel('Posting text').getByText('Part time', { exact: true })).toBeVisible();

  await page.goto('/vacancies/import');
  await page.getByLabel('Link to the posting').fill('https://zamknieta.example.com/7');
  await page.getByRole('button', { name: 'Add job' }).click();
  await expect(page.getByText('The site did not give the page. Paste the text instead.')).toBeVisible();
  await page.getByLabel('Posting text').fill('AI Operator\nObsługa narzędzi AI i n8n. Gdynia, hybrydowo. Umowa o pracę.');
  await page.getByLabel('Position').fill('AI Operator');
  await page.getByLabel('Company').fill('Testowa Automatyka');
  await page.getByRole('button', { name: 'Add job' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('AI Operator');
});

test('the table of past applications is previewed, then imported', async () => {
  await page.goto('/applications/import');
  await page.getByLabel('Choose a file').setInputFiles({ name: 'aplikacje.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await makeTable() });
  await expect(page.getByText('Ready: 3. Already imported: 0. Without company or position: 1.')).toBeVisible();
  await page.getByRole('button', { name: 'Import 3 applications' }).click();
  await expect(page.getByText('Imported: 3. Skipped: 1.')).toBeVisible();
  await page.getByRole('link', { name: 'Open board' }).click();
  await expect(page.locator('[data-status="APPLIED"] [data-card]')).toHaveCount(2);
  /* Search ignores accents and finds closed applications too. */
  await page.getByLabel('Search by company or job').fill('PRZYKLAD help');
  await expect(page.getByText('1 application found')).toBeVisible();
  await expect(page.locator('[data-status="REJECTED"] [data-card]')).toHaveCount(1);
  await expect(page.locator('[data-status]')).toHaveCount(1);
});

test('a card moves by mouse and by keyboard', async () => {
  await openVacancy('IT Support Specialist');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('link', { name: 'Open application' }).waitFor();
  await page.goto('/applications');
  const card = page.locator('[data-card]', { hasText: 'IT Support Specialist' });
  await expect(page.locator('[data-status="SAVED"]')).toContainText('IT Support Specialist');

  const from = (await card.getByRole('button', { name: /^Move/ }).boundingBox())!;
  const target = page.locator('[data-status="APPLIED"]');
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 12 });
  await page.mouse.up();
  await expect(target).toContainText('IT Support Specialist');

  await card.getByRole('combobox').selectOption('SCREENING');
  await page.reload();
  await expect(page.locator('[data-status="SCREENING"]')).toContainText('IT Support Specialist');
});

test('mail suggests a status, the owner decides', async () => {
  await page.goto('/mail');
  await page.getByRole('button', { name: 'Check mail' }).click();
  await expect(page.getByRole('heading', { name: 'Zaproszenie na rozmowę: AI Operator' })).toBeVisible();
  await expect(page.getByText('This mail does not exist')).toBeHidden();
  const status = async () => ((await (await page.request.get('/api/applications')).json()) as Array<{ company: string; status: string }>).find((item) => item.company === 'Testowa Automatyka')!.status;
  expect(await status()).toBe('APPLIED');
  await expect(page.getByLabel('New status')).toHaveValue('INTERVIEW');
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByRole('button', { name: 'Accept' })).toBeHidden();
  expect(await status()).toBe('INTERVIEW');
});

test('an interview goes to Google Calendar only after its exact content is confirmed', async () => {
  await page.goto('/calendar');
  await page.getByRole('button', { name: 'Add interview', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Application').selectOption({ label: 'Testowa Automatyka, AI Operator' });
  await dialog.getByLabel('Place or link').fill('https://meet.example.com/abc');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(panel('Upcoming interviews')).toContainText('Testowa Automatyka');

  /* The consent page of Google: the owner agrees and is sent back. */
  await page.route('https://accounts.google.com/**', async (route) => {
    const url = new URL(route.request().url());
    const back = `${url.searchParams.get('redirect_uri')}?code=good&state=${url.searchParams.get('state')}`;
    await route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(back)})</script>` });
  });
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Allow calendar' }).click();
  await expect(page.getByText('Google is connected.')).toBeVisible();

  await page.goto('/calendar');
  await page.getByRole('button', { name: 'To Google Calendar' }).click();
  await expect(dialog).toContainText('https://meet.example.com/abc');
  expect((await stand()).calendar).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Create event' }).click();
  await expect(page.getByText('in Google Calendar')).toBeVisible();
  const { calendar } = await stand();
  expect(calendar).toHaveLength(1);
  expect(calendar[0]).not.toHaveProperty('attendees');
});

test('a CV with an unsupported claim cannot be exported until it is corrected', async () => {
  await openVacancy('Junior AI Automation Specialist');
  await page.getByRole('button', { name: 'Tailored CV' }).click();
  await expect(page).toHaveURL(/\/documents\//, { timeout: 25_000 });
  await expect(page.getByText(/1 statement is not supported by your profile/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'PDF' })).toBeHidden();
  const address = `/api${new URL(page.url()).pathname}/export?format=pdf`;
  expect((await page.request.get(address)).status()).toBe(409);

  const bullet = page.locator('[data-path="entries.0.bullets.1"]');
  await expect(bullet).toContainText('Kubernetes');
  await bullet.getByRole('button', { name: 'Delete paragraph' }).click();
  await page.getByRole('button', { name: 'Save and check' }).click();
  await expect(page.getByText(/Checked against your profile/)).toBeVisible();
  for (const format of ['PDF', 'DOCX']) {
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: format }).click();
    expect((await download).suggestedFilename()).toMatch(new RegExp(`\\.${format.toLowerCase()}$`));
  }
});

test('a letter and interview preparation are written from the same facts', async () => {
  await openVacancy('Junior AI Automation Specialist');
  await page.getByLabel('Document language').selectOption('pl');
  await page.getByRole('button', { name: 'Cover letter' }).click();
  await expect(page).toHaveURL(/\/documents\//, { timeout: 25_000 });
  await expect(page.getByLabel('Greeting')).toHaveValue('Dzień dobry,');
  await expect(page.getByRole('link', { name: 'DOCX' })).toBeVisible();

  await openVacancy('Junior AI Automation Specialist');
  await page.getByRole('button', { name: 'Interview preparation' }).click();
  await expect(page).toHaveURL(/\/documents\//, { timeout: 25_000 });
  await expect(page.getByText('Your profile has no fact for this. Answer honestly.')).toBeVisible();
  await expect(page.getByText('Use: Mail sorter')).toBeVisible();
});

test('an employer is checked in public registers', async () => {
  await openVacancy('Junior AI Automation Specialist');
  const employer = panel('Employer check');
  await employer.getByLabel('KRS').fill('1');
  await employer.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(employer.getByText('Czynny')).toBeVisible();
  await expect(employer.getByRole('link', { name: 'Register answer' }).first()).toHaveAttribute('href', /^https:\/\/api-krs\.ms\.gov\.pl/);
});

test('the apply button hands over exactly what the owner chose', async () => {
  await page.goto('/apply');
  const start = page.getByRole('button', { name: 'Find and show the list' });
  await page.getByLabel('CV', { exact: true }).selectOption('Shop');
  /* No site is allowed yet. */
  await expect(page.getByLabel(/^OLX/)).toBeDisabled();
  await expect(start).toBeDisabled();

  await page.goto('/sources');
  const olx = page.getByRole('listitem').filter({ hasText: 'OLX' }).getByRole('checkbox');
  await olx.click();
  await expect(olx).toBeChecked();
  await page.goto('/apply');
  await expect(page.getByLabel('OLX')).toBeChecked();
  await page.getByLabel('CV', { exact: true }).selectOption('Shop');
  await page.getByLabel('What goes out').selectOption('cv');
  await page.getByLabel('How many applications').fill('5');
  await start.click();
  await expect(page.getByText(/^The window opened at/)).toContainText('/apply 5 shops cv=Shop sites=olx.pl send=cv');
  expect((await stand()).opened).toEqual(['/apply 5 shops cv=Shop sites=olx.pl send=cv']);
});

test('the funnel, exports and the report match the board', async () => {
  await page.goto('/analytics');
  await expect(panel('Funnel').getByRole('row', { name: /Applied/ })).toContainText('4');
  await expect(panel('Funnel').getByRole('row', { name: /Interview/ })).toContainText('1');
  const csv = await (await page.request.get('/api/tables/export?kind=applications&format=csv')).text();
  expect(csv).toContain('Testowa Automatyka');
  /* A formula in imported data stays text. */
  expect(csv).not.toMatch(/(^|[,;"])=HYPERLINK/m);
  expect((await page.request.get('/api/interviews/calendar.ics')).headers()['content-type']).toContain('text/calendar');

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Preview' }).click();
  await expect(page.locator('pre', { hasText: 'CareerPilot' })).toBeVisible();
  await page.getByRole('button', { name: 'Send a test' }).click();
  await expect(page.getByText('The test message has been sent.')).toBeVisible();
  expect((await stand()).telegram.at(-1)).toContain('CareerPilot');
  await expect(panel('Activity log')).toContainText('External change confirmed and made');
});
