import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AUDIT_KEYS, ERROR_CODES, usedKeys } from './used-keys.js';

const web = fileURLToPath(new URL('..', import.meta.url));
type Tree = { [key: string]: string | Tree };
const load = (locale: string) => JSON.parse(readFileSync(join(web, 'messages', `${locale}.json`), 'utf8')) as Tree;
const flatten = (tree: Tree, prefix = ''): Array<[string, string]> => Object.entries(tree).flatMap(([key, value]) => (typeof value === 'string' ? [[prefix + key, value] as [string, string]] : flatten(value, `${prefix}${key}.`)));
const locales = readdirSync(join(web, 'messages')).map((file) => file.replace('.json', ''));
const all = Object.fromEntries(locales.map((locale) => [locale, new Map(flatten(load(locale)))]));
const english = all['en']!;
/* Names right after an opening brace that is not a plural branch. */
const parameters = (text: string) => [...new Set([...text.matchAll(/\{(\w+)(?=[,}])/g)].map((match) => match[1]!))].sort();

describe('interface texts', () => {
  it('exist in Polish, Russian and English', () => expect(locales.sort()).toEqual(['en', 'pl', 'ru']));

  it.each(['pl', 'ru'])('%s has the same keys and parameters as English', (locale) => {
    expect([...all[locale]!.keys()]).toEqual([...english.keys()]);
    for (const [key, text] of english) expect([key, parameters(all[locale]!.get(key)!)]).toEqual([key, parameters(text)]);
  });

  it.each(locales)('%s has no broken patterns or empty texts', (locale) => {
    const problems: string[] = [];
    const t = createTranslator({ locale, messages: load(locale), onError: (error) => problems.push(error.message) });
    for (const [key, text] of all[locale]!) {
      if (!text.trim()) problems.push(`${key} is empty`);
      for (const count of [0, 1, 2, 5]) t(key, Object.fromEntries(parameters(text).map((name) => [name, count])));
    }
    expect(problems).toEqual([]);
  });

  it('cover every key the pages ask for', () => {
    const { exact, prefixes } = usedKeys(join(web, 'src'));
    expect(exact.size).toBeGreaterThan(300);
    const keys = [...english.keys()];
    expect([...exact].filter((key) => !english.has(key))).toEqual([]);
    expect([...prefixes].filter((prefix) => !keys.some((key) => key.startsWith(prefix)))).toEqual([]);
    const unused = keys.filter((key) => !/^(errors|audit)\./.test(key) && !exact.has(key) && ![...prefixes].some((prefix) => key.startsWith(prefix)));
    expect(unused).toEqual([]);
  });

  it('translate every error code and logged action of the server', () => {
    expect(ERROR_CODES.length).toBeGreaterThan(60);
    expect(AUDIT_KEYS.length).toBeGreaterThan(40);
    expect(ERROR_CODES.filter((code) => !english.has(`errors.${code}`))).toEqual([]);
    expect(AUDIT_KEYS.filter((key) => !english.has(`audit.${key}`))).toEqual([]);
  });
});
