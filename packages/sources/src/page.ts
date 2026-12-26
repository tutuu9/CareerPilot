import { htmlToText, tidy, type ContractType, type EmploymentType, type RawVacancyInput, type SalaryPeriod } from '@careerpilot/core';

type Node = Record<string, unknown>;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const isType = (node: Node, type: string) => asArray(node['@type']).includes(type);

function* walk(value: unknown, depth = 0): Generator<Node> {
  if (depth > 6 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const entry of value) yield* walk(entry, depth + 1);
    return;
  }
  yield value as Node;
  yield* walk((value as Node)['@graph'], depth + 1);
}

const PERIOD: Record<string, SalaryPeriod> = { HOUR: 'HOUR', DAY: 'DAY', MONTH: 'MONTH', YEAR: 'YEAR' };

function salaryOf(node: Node): RawVacancyInput['salary'] {
  const base = node['baseSalary'] as Node | undefined;
  const value = base?.['value'] as Node | undefined;
  const currency = str(base?.['currency']);
  if (!base || !value || currency.length !== 3) return null;
  const min = Number(value['minValue'] ?? value['value']);
  const max = Number(value['maxValue'] ?? value['value']);
  const period = PERIOD[str(value['unitText']).toUpperCase()];
  return Number.isFinite(min) && Number.isFinite(max) && max > 0 && period ? { min, max, currency, period } : null;
}

/** Reads schema.org JobPosting, the markup sites publish for search engines. */
export function parseJobPosting(html: string, url: string): RawVacancyInput | null {
  for (const [, body] of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(body ?? '');
    } catch {
      continue;
    }
    for (const node of walk(data)) {
      const title = htmlToText(str(node['title']));
      if (!isType(node, 'JobPosting') || !title) continue;
      const types = asArray(node['employmentType']).map((type) => str(type).toUpperCase());
      const employmentType: EmploymentType = types.includes('PART_TIME') ? 'PART_TIME' : types.includes('FULL_TIME') ? 'FULL_TIME' : 'UNKNOWN';
      const contractTypes: ContractType[] = types.includes('INTERN') ? ['INTERNSHIP'] : types.includes('TEMPORARY') ? ['TEMPORARY'] : [];
      const locations = asArray(node['jobLocation']).flatMap((place) => {
        const address = (place as Node | null)?.['address'];
        const text = typeof address === 'string' ? address : [str((address as Node | undefined)?.['addressLocality']), str((address as Node | undefined)?.['addressRegion'])].filter(Boolean).join(', ');
        return text ? [text.slice(0, 200)] : [];
      });
      const posted = new Date(str(node['datePosted']));
      return {
        externalId: null,
        url,
        title: title.slice(0, 300),
        company: htmlToText(str((node['hiringOrganization'] as Node | undefined)?.['name'] ?? node['hiringOrganization'])).slice(0, 200),
        locations,
        workMode: str(node['jobLocationType']).toUpperCase() === 'TELECOMMUTE' ? 'REMOTE' : 'UNKNOWN',
        employmentType,
        contractTypes,
        salary: salaryOf(node),
        description: htmlToText(str(node['description'])).slice(0, 60_000),
        postedAt: Number.isNaN(posted.getTime()) ? null : posted,
      };
    }
  }
  return null;
}

/** Fallback for pages without markup: the owner checks and completes the result. */
export function parsePlainPage(html: string, url: string): RawVacancyInput | null {
  const meta = (name: string) => new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']*)["']`, 'i').exec(html)?.[1] ?? '';
  const title = htmlToText(meta('og:title') || (/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '') || (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''));
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)?.[1] ?? '';
  const description = tidy(htmlToText(main.replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ' ')));
  if (!title || description.length < 200) return null;
  return { externalId: null, url, title: title.slice(0, 300), description: description.slice(0, 60_000) };
}

/** Signs of a login wall or bot check. The import stops there and asks for the text instead. */
export function looksBlocked(html: string): boolean {
  return /captcha|cf-challenge|challenge-platform|are you a robot|verify you are human|nie jestem robotem|enable javascript and cookies/i.test(html.slice(0, 200_000)) && htmlToText(html).length < 3000;
}

/** Splits text the owner pasted: first line is the title when it is short enough. */
export function parsePastedText(text: string, url: string): RawVacancyInput {
  const clean = tidy(text);
  const [first = '', ...rest] = clean.split('\n');
  const hasTitle = first.length >= 3 && first.length <= 150;
  return { externalId: null, url, title: hasTitle ? first : clean.slice(0, 100), description: hasTitle ? rest.join('\n').trim() || clean : clean };
}
