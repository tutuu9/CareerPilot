import { describe, expect, it } from 'vitest';
import { canonicalizeUrl, contentHashOf, diffVacancy, enrich, findCities, findContracts, findEmployment, findLanguageRequirements, findSalary, findSeniority, findSkills, findWorkMode, fixMojibake, htmlToText, monthlyPln, normalizeCompany, normalizeTitle, parseSalary, rawVacancySchema, wordOverlap } from '../src/index.js';

describe('htmlToText', () => {
  it('keeps structure and drops scripts', () => {
    expect(htmlToText('<p>Szukamy&nbsp;osoby</p><ul><li>n8n</li><li>API &amp; SQL</li></ul><script>alert(1)</script>')).toBe('Szukamy osoby\n\n• n8n\n• API & SQL');
  });
});

describe('fixMojibake', () => {
  it('repairs broken UTF-8 and leaves correct text alone', () => {
    expect(fixMojibake('NVIDIA\u00e2\u0080\u0099s')).toBe('NVIDIA’s');
    expect(fixMojibake('Żółć, Ârea, über, Привет')).toBe('Żółć, Ârea, über, Привет');
  });
});

describe('wordOverlap', () => {
  it('separates a reworded title from another job of the same company', () => {
    expect(wordOverlap('Junior AI Automation Specialist', 'AI Automation Specialist (junior, m/k)')).toBeGreaterThanOrEqual(0.5);
    expect(wordOverlap('Principal Product Manager, AI Systems (Remote)', 'Sr. Director, Technical Program Management - AI Systems (Remote)')).toBeLessThan(0.3);
    expect(wordOverlap('', '')).toBe(0);
  });
});

describe('canonicalizeUrl', () => {
  it('treats tracking variants of one page as equal', () => {
    const expected = 'https://example.com/jobs/1?id=7';
    expect(canonicalizeUrl('http://www.example.com/jobs/1/?utm_source=mail&id=7#apply')).toBe(expected);
    expect(canonicalizeUrl('https://example.com/jobs/1?id=7&fbclid=abc')).toBe(expected);
  });
});

describe('normalisation', () => {
  it('ignores legal forms and diacritics in company names', () => {
    expect(normalizeCompany('Żółta Łódź Sp. z o.o.')).toBe('zolta lodz');
    expect(normalizeCompany('ACME Poland S.A.')).toBe('acme');
  });
  it('drops gender markers from titles but keeps C#', () => {
    expect(normalizeTitle('Młodszy Programista C# (k/m)')).toBe('mlodszy programista c#');
    expect(normalizeTitle('IT Support Specialist (m/f/d)')).toBe('it support specialist');
  });
});

describe('dictionary', () => {
  it('recognises skills as whole words only', () => {
    expect(findSkills('Praca z n8n, Node.js oraz TypeScript')).toEqual(['TypeScript', 'Node.js', 'n8n']);
    expect(findSkills('Javanese restaurant, going digital')).toEqual([]);
    expect(findSkills('You react quickly, excel at talking and support the rest of the team')).toEqual([]);
    expect(findSkills('Doświadczenie w JavaScript')).toEqual(['JavaScript']);
    expect(findSkills('Znajomość Pythona, Dockera i Jiry, praca w Excelu')).toEqual(['Python', 'Docker', 'Jira', 'Excel']);
    expect(findSkills('в Docker\'е и в Javie')).toEqual(['Java', 'Docker']);
  });
  it('reads Polish, English and Russian place names', () => {
    expect(findCities('biuro w Gdańsku')).toEqual(['Gdańsk']);
    expect(findCities('Trójmiasto')).toEqual(['Gdańsk', 'Gdynia', 'Sopot']);
    expect(findCities('Гданьск, Польша')).toEqual(['Gdańsk']);
  });
  it('separates remote, hybrid and office work', () => {
    expect(findWorkMode('Praca w 100% zdalna')).toBe('REMOTE');
    expect(findWorkMode('Praca hybrydowa, 2 dni zdalnie')).toBe('HYBRID');
    expect(findWorkMode('Praca stacjonarna w Gdyni')).toBe('ONSITE');
    expect(findWorkMode('Dołącz do nas')).toBe('UNKNOWN');
  });
  it('finds contracts, employment and level', () => {
    expect(findContracts('Umowa o pracę lub B2B')).toEqual(['EMPLOYMENT', 'B2B']);
    expect(findContracts('umowa zlecenie')).toEqual(['MANDATE']);
    expect(findEmployment('1/2 etatu')).toBe('PART_TIME');
    expect(findSeniority('Młodszy specjalista ds. AI')).toBe('JUNIOR');
    expect(findSeniority('Senior AI Engineer')).toBe('SENIOR');
    expect(findSeniority('AI Operator')).toBe('UNKNOWN');
  });
  it('keeps a separate level for each language', () => {
    const found = findLanguageRequirements('Wymagania:\nJęzyk angielski B2 oraz język polski C1\nMile widziany niemiecki');
    expect(found.map(({ code, level }) => `${code}:${level}`).sort()).toEqual(['en:B2', 'pl:C1']);
  });
});

describe('salary', () => {
  it.each([
    ['8 000 – 10 000 zł brutto / mies.', { min: 8000, max: 10000, currency: 'PLN', period: 'MONTH' }],
    ['30-45 PLN/h', { min: 30, max: 45, currency: 'PLN', period: 'HOUR' }],
    ['31,40 zł/godz.', { min: 31.4, max: 31.4, currency: 'PLN', period: 'HOUR' }],
    ['$60k - $80k per year', { min: 60000, max: 80000, currency: 'USD', period: 'YEAR' }],
    ['€40.000 - €55.000 yearly', { min: 40000, max: 55000, currency: 'EUR', period: 'YEAR' }],
    ['$35,3k- $52k', { min: 35300, max: 52000, currency: 'USD', period: 'YEAR' }],
    ['$50-$75 /hour', { min: 50, max: 75, currency: 'USD', period: 'HOUR' }],
    ['od 5000 do 7000 PLN', { min: 5000, max: 7000, currency: 'PLN', period: 'MONTH' }],
  ])('parses %s', (text, expected) => {
    expect(parseSalary(text)).toEqual(expected);
  });
  it('does not invent pay', () => {
    expect(parseSalary('Atrakcyjne wynagrodzenie')).toBeNull();
    expect(findSalary('Zarządzamy budżetem 2 000 000 zł')).toBeNull();
  });
  it('compares only PLN amounts', () => {
    expect(monthlyPln({ min: 30, max: 40, currency: 'PLN', period: 'HOUR' })).toEqual({ min: 5040, max: 6720 });
    expect(monthlyPln({ min: 3000, max: 4000, currency: 'EUR', period: 'MONTH' })).toBeNull();
  });
});

describe('enrich', () => {
  const raw = rawVacancySchema.parse({
    url: 'https://example.com/1',
    title: 'Junior AI Automation Specialist',
    company: 'Demo Sp. z o.o.',
    locations: ['Gdańsk'],
    description: 'Praca hybrydowa. Umowa zlecenie.\nWynagrodzenie: 35-45 zł/h\nn8n, TypeScript',
  });
  it('fills gaps from the text', () => {
    expect(enrich(raw)).toMatchObject({ workMode: 'HYBRID', contractTypes: ['MANDATE'], cities: ['Gdańsk'], seniority: 'JUNIOR', salary: { min: 35, max: 45, period: 'HOUR' } });
  });
  it('never overrides what the source stated', () => {
    expect(enrich({ ...raw, workMode: 'ONSITE', contractTypes: ['B2B'] })).toMatchObject({ workMode: 'ONSITE', contractTypes: ['B2B'] });
  });
  it('gives the same fingerprint to a reposted ad and a different one to another city', () => {
    const base = enrich(raw);
    expect(enrich({ ...raw, url: 'https://other.example/x', company: 'DEMO', title: 'Junior AI Automation Specialist (k/m)' }).fingerprint).toBe(base.fingerprint);
    expect(enrich({ ...raw, locations: ['Kraków'] }).fingerprint).not.toBe(base.fingerprint);
  });
  it('has no fingerprint without a company or a place', () => {
    expect(enrich({ ...raw, company: '' }).fingerprint).toBeNull();
    expect(enrich({ ...raw, locations: [], description: '' }).fingerprint).toBeNull();
  });
  it('detects real changes and ignores spacing', () => {
    const before = enrich(raw);
    const same = enrich({ ...raw, description: raw.description.replace(/ /g, '  ') });
    expect(contentHashOf(same)).toBe(contentHashOf(before));
    const after = enrich({ ...raw, description: raw.description.replace('35-45', '40-50') });
    expect(contentHashOf(after)).not.toBe(contentHashOf(before));
    expect(diffVacancy(before, after).map((change) => change.field)).toEqual(['salary', 'description']);
  });
});
