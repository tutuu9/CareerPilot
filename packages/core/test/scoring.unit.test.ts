import { describe, expect, it } from 'vitest';
import { enrich, profilePreferencesSchema, rawVacancySchema, scoreByRules, verifyAiScore, type ProfileFact, type RawVacancyInput } from '../src/index.js';

const profile = profilePreferencesSchema.parse({
  targetRoles: ['Junior AI Automation', 'AI Operator', 'IT Support'],
  cities: ['Gdańsk', 'Gdynia', 'Sopot'],
  workModes: ['REMOTE', 'HYBRID', 'ONSITE'],
  contractTypes: ['EMPLOYMENT', 'MANDATE'],
  minMonthlyPln: 5000,
  languages: [{ code: 'pl', level: 'B2' }, { code: 'en', level: 'B1' }],
});
const facts: ProfileFact[] = [
  { id: 'f1', kind: 'SKILL', title: 'TypeScript', detail: 'Node.js, NestJS', tags: [], level: null, period: null, url: null },
  { id: 'f2', kind: 'PROJECT', title: 'Бот', detail: 'Автоматизация в n8n', tags: ['n8n'], level: null, period: null, url: null },
];
const score = (input: Partial<RawVacancyInput>) =>
  scoreByRules(enrich(rawVacancySchema.parse({ url: 'https://example.com/1', title: 'Junior AI Automation Specialist', company: 'X', locations: ['Gdańsk'], description: 'n8n, TypeScript, Node.js. Umowa o pracę. 6000-7000 zł brutto / mies.', ...input })), profile, facts);
const verdict = (result: ReturnType<typeof score>, criterion: string) => result.results.find((item) => item.criterion === criterion)?.verdict;

describe('scoreByRules', () => {
  it('rates a close match high and names the facts behind it', () => {
    const result = score({});
    expect(result.score).toBeGreaterThanOrEqual(85);
    expect(result.results.find((item) => item.criterion === 'skills')?.factIds.sort()).toEqual(['f1', 'f2']);
  });
  it('caps jobs in another city', () => {
    const result = score({ locations: ['Kraków'], workMode: 'ONSITE' });
    expect(verdict(result, 'location')).toBe('bad');
    expect(result.score).toBeLessThanOrEqual(40);
  });
  it('accepts remote work from anywhere', () => {
    expect(verdict(score({ locations: ['Kraków'], workMode: 'REMOTE' }), 'location')).toBe('good');
  });
  it('caps remote jobs that exclude Poland', () => {
    const closed = score({ locations: ['US Only'], workMode: 'REMOTE' });
    expect(verdict(closed, 'location')).toBe('bad');
    expect(closed.score).toBeLessThanOrEqual(40);
    expect(verdict(score({ locations: ['USA, Canada, Europe'], workMode: 'REMOTE' }), 'location')).toBe('good');
  });
  it('caps senior jobs', () => {
    expect(score({ title: 'Senior AI Automation Engineer' }).score).toBeLessThanOrEqual(40);
  });
  it('notices years of experience hidden in the text', () => {
    expect(verdict(score({ title: 'AI Automation Specialist', description: 'n8n. Wymagane 5 lat doświadczenia.' }), 'seniority')).toBe('bad');
  });
  it('reports a missing language level with its quote', () => {
    const languages = score({ description: 'n8n\nJęzyk angielski C1' }).results.find((item) => item.criterion === 'languages');
    expect(languages).toMatchObject({ verdict: 'bad', quote: 'Język angielski C1', data: { missing: ['en C1'] } });
  });
  it('treats missing data as unknown, not as a mismatch', () => {
    const result = score({ description: '', locations: [] });
    for (const criterion of ['skills', 'location', 'salary', 'languages', 'contract']) expect(verdict(result, criterion)).toBe('unknown');
  });
  it('lists skills the owner lacks', () => {
    expect(score({ description: 'n8n, Kubernetes' }).missingSkills).toEqual(['Kubernetes']);
  });
  it('stays within 0 and 100', () => {
    for (const title of ['Junior AI Automation', 'Senior Head of Sales', 'IT Support']) {
      const { score: value } = score({ title });
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });
});

describe('verifyAiScore', () => {
  const text = 'Szukamy osoby ze znajomością n8n.\nOferujemy szkolenia.';
  const base = { vacancyId: 'v', score: 80, summary: 's', redFlags: [] };
  it('keeps evidence with a real fact and a real quote', () => {
    const { item, dropped } = verifyAiScore({ ...base, strengths: [{ text: 'n8n', factIds: ['f2', 'ghost'], quote: '„znajomością n8n…”' }], gaps: [] }, text, new Set(['f2']));
    expect(item.strengths).toEqual([{ text: 'n8n', factIds: ['f2'], quote: '„znajomością n8n…”' }]);
    expect(dropped).toBe(0);
  });
  it('drops invented facts and invented quotes', () => {
    const { item, dropped } = verifyAiScore(
      {
        ...base,
        strengths: [
          { text: 'a', factIds: ['ghost'], quote: 'n8n' },
          { text: 'b', factIds: ['f2'], quote: 'wymagany Kubernetes' },
        ],
        gaps: [{ text: 'c', factIds: [], quote: 'wymagane 10 lat' }],
      },
      text,
      new Set(['f2']),
    );
    expect(item.strengths).toEqual([]);
    expect(item.gaps).toEqual([]);
    expect(dropped).toBe(3);
  });
});
