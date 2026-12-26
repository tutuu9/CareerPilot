import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { browserImportSchema } from '../src/schemas.js';

it('the example in the Chrome import command is a file CareerPilot accepts', () => {
  const text = readFileSync(new URL('../../../.claude/skills/import-vacancies/SKILL.md', import.meta.url), 'utf8');
  const example = JSON.parse(/```json\n([\s\S]+?)```/.exec(text)![1]!) as { items: object[] };
  const { items } = browserImportSchema.parse(example);
  /* Every field of the example is known: nothing is dropped on the way. */
  expect(Object.keys(items[0]!)).toEqual(expect.arrayContaining(Object.keys(example.items[0]!)));
  expect(items[0]!.salary).toEqual((example.items[0] as { salary: object }).salary);
});
