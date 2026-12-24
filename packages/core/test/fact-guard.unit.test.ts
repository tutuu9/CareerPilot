import { describe, expect, it } from 'vitest';
import { guardCv, guardLetter, type Claim, type CvContent, type GuardContext, type LetterContent, type ProfileFact } from '../src/index.js';

const facts: ProfileFact[] = [
  { id: 'proj', kind: 'PROJECT', title: 'Order Bot', detail: 'Telegram bot in TypeScript and NestJS, handles 120 orders a day', tags: ['n8n'], level: null, period: '2025-2026', url: null },
  { id: 'edu', kind: 'EDUCATION', title: 'Technikum Informatyczne', detail: 'IT technician', tags: [], level: null, period: '2022-2026', url: null },
];
const context: GuardContext = {
  facts,
  profile: { fullName: 'Test Person', headline: 'Junior AI Automation', summary: '', targetRoles: ['AI Operator'], languages: [] },
  vacancyText: 'Northwind szuka osoby ze znajomością n8n, Comarch ERP i Kubernetes. Zespół 40 osób.',
  company: 'Northwind',
};
const claim = (text: string, factIds: string[] = ['proj'], about: Claim['about'] = 'PROFILE'): Claim => ({ text, factIds, about });
const cv = (patch: Partial<CvContent>): CvContent => ({ headline: claim('Junior AI Automation', []), summary: [], skills: [], entries: [], notes: [], ...patch });
const letter = (...paragraphs: Claim[]): LetterContent => ({ greeting: 'Dzień dobry,', paragraphs, closing: 'Pozdrawiam', notes: [] });
const codes = (report: { issues: Array<{ code: string; severity: string }> }, severity = 'error') => report.issues.filter((issue) => issue.severity === severity).map((issue) => issue.code);

describe('guardCv', () => {
  it('accepts text that rests on cited facts', () => {
    const report = guardCv(
      cv({
        summary: [claim('Built a Telegram bot in TypeScript that handles 120 orders a day')],
        skills: [{ name: 'NestJS', factIds: ['proj'] }],
        entries: [{ factId: 'proj', section: 'PROJECT', title: 'Order Bot', period: '2025-2026', bullets: [claim('Automated orders with n8n')] }],
      }),
      context,
    );
    expect(report).toMatchObject({ ok: true, issues: [] });
  });
  it.each<[string, Partial<CvContent>, string]>([
    ['a technology the owner never listed', { summary: [claim('Built services in Kubernetes')] }, 'SKILL_NOT_IN_FACTS'],
    ['a technology hidden in a Polish case ending', { summary: [claim('Pracowałem w Pythonie')] }, 'SKILL_NOT_IN_FACTS'],
    ['a product known only from the vacancy', { summary: [claim('Wdrażałem system Comarch ERP')] }, 'NAME_NOT_IN_FACTS'],
    ['a skill cited to the wrong fact', { summary: [claim('Studied NestJS at school', ['edu'])] }, 'SKILL_NOT_IN_FACTS'],
    ['an invented number', { summary: [claim('Handles 500 orders a day')] }, 'NUMBER_NOT_IN_FACTS'],
    ['an invented employer', { summary: [claim('Built a bot for Globex Corporation')] }, 'NAME_NOT_IN_FACTS'],
    ['a claim without a source', { summary: [claim('Reliable and quick', [])] }, 'NO_FACT'],
    ['a fact id that does not exist', { summary: [claim('Built a bot', ['ghost'])] }, 'UNKNOWN_FACT'],
    ['a skill without support', { skills: [{ name: 'AWS', factIds: ['proj'] }] }, 'SKILL_NOT_IN_FACTS'],
    ['a changed period', { entries: [{ factId: 'proj', section: 'PROJECT', title: 'Order Bot', period: '2020-2026', bullets: [] }] }, 'PERIOD_NOT_IN_FACT'],
    ['a renamed job', { entries: [{ factId: 'proj', section: 'EXPERIENCE', title: 'Senior Architect', period: '', bullets: [] }] }, 'TITLE_NOT_IN_FACT'],
  ])('blocks %s', (_name, patch, code) => {
    const report = guardCv(cv(patch), context);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain(code);
  });
  it('does not trust the "about" label inside a CV', () => {
    expect(guardCv(cv({ summary: [claim('Knows Kubernetes', [], 'VACANCY')] }), context).ok).toBe(false);
  });
});

describe('guardLetter', () => {
  it('lets the letter mention the job, but warns about unknown tools', () => {
    const report = guardLetter(letter(claim('Your team at Northwind of 40 people works with Kubernetes', [], 'VACANCY'), claim('I built a bot with n8n')), context);
    expect(report.ok).toBe(true);
    expect(codes(report, 'warning')).toEqual(['SKILL_ONLY_IN_VACANCY']);
  });
  it('blocks a job requirement presented as own experience', () => {
    expect(codes(guardLetter(letter(claim('I run Kubernetes clusters')), context))).toContain('SKILL_NOT_IN_FACTS');
  });
  it('blocks tools found neither in the profile nor in the job', () => {
    expect(codes(guardLetter(letter(claim('You use Terraform', [], 'VACANCY')), context))).toContain('SKILL_NOT_IN_FACTS');
  });
  it('reads a name up to the full stop and knows its case endings', () => {
    const vacancyText = 'Bałtycka Automatyka, Gdańsk. Szukamy osoby do n8n.';
    const text = 'Piszę w sprawie pracy w Gdańsku. Zainteresowało mnie, jak działa Bałtyckiej Automatyce n8n.';
    expect(guardLetter(letter(claim(text, [], 'VACANCY')), { ...context, vacancyText, company: 'Bałtycka Automatyka' }).issues).toEqual([]);
    expect(guardLetter(letter(claim('I liked my time at Bałtycka Fabryka.')), { ...context, vacancyText }).issues.map((issue) => issue.value)).toEqual(['Bałtycka Fabryka']);
  });
  it('keeps contact details out of generated text', () => {
    expect(codes(guardLetter(letter(claim('Write to me: a@example.com')), context))).toContain('CONTACT_IN_TEXT');
  });
});
