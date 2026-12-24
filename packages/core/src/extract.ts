import type { RawVacancy, Salary, SalaryPeriod, Seniority } from './schemas.js';
import { findCities, findContracts, findEmployment, findLanguageRequirements, findSeniority, findSkills, findWorkMode, type LanguageRequirement } from './dictionary.js';
import { fold, normalizeCompany, normalizeTitle, sha256, tidy } from './text.js';

const CURRENCIES: Array<[RegExp, string]> = [
  [/\bpln\b|zł|\bzl\b/i, 'PLN'],
  [/\beur\b|€/i, 'EUR'],
  [/\busd\b|\$/i, 'USD'],
  [/\bgbp\b|£/i, 'GBP'],
];

const PERIODS: Array<[RegExp, SalaryPeriod]> = [
  [/\/ ?h\b|\/ ?godz|\/ ?hour|\bper hour\b|\bna godzine\b|\bhourly\b|\bza godzine\b|\bgodz\b/, 'HOUR'],
  [/\/ ?day\b|\bper day\b|\/ ?dzien|\bdziennie\b|\/ ?md\b/, 'DAY'],
  [/\/ ?year\b|\bper year\b|\byearly\b|\bannual|\bper annum\b|\brocznie\b|\/ ?rok\b|\/ ?yr\b/, 'YEAR'],
  [/\/ ?mies|\/ ?month|\/ ?mth|\bper month\b|\bmonthly\b|\bmiesiecznie\b|\/ ?mc\b/, 'MONTH'],
];

function toNumber(raw: string, thousand: boolean): number {
  const compact = raw.replace(/[\s\u00a0\u202f]/g, '');
  const normalized = /[.,]\d{3}(?!\d)/.test(compact) ? compact.replace(/[.,](?=\d{3}(?!\d))/g, '').replace(',', '.') : compact.replace(',', '.');
  return Number(normalized) * (thousand ? 1000 : 1);
}

/** Without a stated period the amount decides: nobody pays 150 PLN a month or 9000 PLN an hour. */
function guessPeriod(amount: number): SalaryPeriod {
  if (amount < 400) return 'HOUR';
  return amount >= 40_000 ? 'YEAR' : 'MONTH';
}

/** Parses "8 000 – 10 000 zł / mies.", "30-45 PLN/h", "$60k - $80k". Returns null when unsure. */
export function parseSalary(text: string): Salary | null {
  const currency = CURRENCIES.find(([pattern]) => pattern.test(text))?.[1];
  if (!currency) return null;
  const number = String.raw`(\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s?(k|tys\.?)?`;
  const symbol = String.raw`(?:pln|zł|zl|eur|€|usd|\$|gbp|£)?`;
  const range = new RegExp(String.raw`${symbol}\s?${number}\s?${symbol}\s?(?:-|–|—|do|to)\s?${symbol}\s?${number}`, 'i').exec(text);
  const single = new RegExp(String.raw`(?:(?:pln|zł|zl|eur|€|usd|\$|gbp|£)\s?${number})|(?:${number}\s?(?:pln|zł|zl|eur|€|usd|\$|gbp|£))`, 'i').exec(text);

  let min: number;
  let max: number;
  if (range?.[1] && range[3]) {
    const upperK = Boolean(range[4]);
    max = toNumber(range[3], upperK);
    min = toNumber(range[1], Boolean(range[2]) || (upperK && toNumber(range[1], false) < 1000));
  } else if (single) {
    const raw = single[1] ?? single[3];
    if (!raw) return null;
    min = max = toNumber(raw, Boolean(single[2] ?? single[4]));
  } else {
    return null;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max < min || max > 5_000_000) return null;
  const folded = fold(text);
  const period = PERIODS.find(([pattern]) => pattern.test(folded))?.[1] ?? guessPeriod(max);
  return { min, max, currency, period };
}

/** Looks for pay only on lines that talk about pay, to avoid reading budgets and headcounts. */
export function findSalary(text: string): Salary | null {
  for (const line of text.split('\n')) {
    if (line.length > 400) continue;
    const folded = fold(line);
    const mentionsPay = /wynagrodz|zarob|stawk|salary|\bpay\b|compensation|rate\b|widelki|zarplat|зарплат|оплат|\/ ?(h|godz|mies|month|hour|year)\b|\b(brutto|netto|gross)\b/.test(folded);
    if (!mentionsPay) continue;
    const salary = parseSalary(line);
    if (salary) return salary;
  }
  return null;
}

/* Hours in a full-time month, used by the Polish labour code average. */
const MONTHLY_FACTOR: Record<SalaryPeriod, number> = { HOUR: 168, DAY: 21, MONTH: 1, YEAR: 1 / 12 };

/** Only PLN is compared with the owner's minimum: exchange rates would need another source. */
export function monthlyPln(salary: Salary | null): { min: number | null; max: number | null } | null {
  if (!salary || salary.currency !== 'PLN') return null;
  const factor = MONTHLY_FACTOR[salary.period];
  const convert = (value: number | null) => (value === null ? null : Math.round(value * factor));
  return { min: convert(salary.min), max: convert(salary.max) };
}

export interface EnrichedVacancy extends RawVacancy {
  cities: string[];
  skills: string[];
  seniority: Seniority;
  languages: LanguageRequirement[];
  fingerprint: string | null;
  contentHash: string;
}

export function fingerprintOf(company: string, title: string, cities: readonly string[], workMode: string): string | null {
  const parts = [normalizeCompany(company), normalizeTitle(title)];
  if (parts.some((part) => part.length < 2)) return null;
  const place = cities.length > 0 ? [...cities].map(fold).sort().join('+') : workMode === 'REMOTE' ? 'remote' : null;
  return place ? sha256([...parts, place].join('|')) : null;
}

/** Fills the gaps a source leaves with facts found in the text. Source values always win. */
export function enrich(raw: RawVacancy): EnrichedVacancy {
  const description = tidy(raw.description);
  const header = [raw.title, ...raw.locations, ...raw.tags].join('\n');
  const text = `${header}\n${description}`;
  const cities = findCities(raw.locations.join('\n'));
  const headerMode = findWorkMode(header);
  const workMode = raw.workMode !== 'UNKNOWN' ? raw.workMode : headerMode !== 'UNKNOWN' ? headerMode : findWorkMode(description);
  const base = {
    ...raw,
    title: tidy(raw.title),
    company: tidy(raw.company),
    description,
    workMode,
    salary: raw.salary ?? findSalary(text),
    contractTypes: raw.contractTypes.length > 0 ? raw.contractTypes : findContracts(text),
    employmentType: raw.employmentType !== 'UNKNOWN' ? raw.employmentType : findEmployment(text),
    cities: cities.length > 0 ? cities : findCities(raw.title),
    skills: findSkills(text),
    seniority: findSeniority(raw.title),
    languages: findLanguageRequirements(description),
  };
  return {
    ...base,
    fingerprint: fingerprintOf(base.company, base.title, base.cities, workMode),
    contentHash: contentHashOf(base),
  };
}

type Hashable = Pick<RawVacancy, 'title' | 'company' | 'description' | 'locations' | 'workMode' | 'salary' | 'contractTypes' | 'employmentType'>;

export function contentHashOf(vacancy: Hashable): string {
  return sha256(
    JSON.stringify([
      vacancy.title,
      vacancy.company,
      fold(vacancy.description),
      [...vacancy.locations].sort(),
      vacancy.workMode,
      vacancy.salary,
      [...vacancy.contractTypes].sort(),
      vacancy.employmentType,
    ]),
  );
}

export interface FieldChange {
  field: string;
  before: string;
  after: string;
}

export function diffVacancy(before: Hashable, after: Hashable): FieldChange[] {
  const show = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    return typeof value === 'string' ? value : JSON.stringify(value);
  };
  const changes: FieldChange[] = [];
  for (const field of ['title', 'company', 'locations', 'workMode', 'salary', 'contractTypes', 'employmentType'] as const) {
    const [a, b] = [show(before[field]), show(after[field])];
    if (a !== b) changes.push({ field, before: a, after: b });
  }
  if (fold(before.description) !== fold(after.description)) {
    const known = new Set(before.description.split('\n').map(fold));
    const next = new Set(after.description.split('\n').map(fold));
    changes.push({
      field: 'description',
      before: before.description.split('\n').filter((line) => line && !next.has(fold(line))).join('\n').slice(0, 2000),
      after: after.description.split('\n').filter((line) => line && !known.has(fold(line))).join('\n').slice(0, 2000),
    });
  }
  return changes;
}
