import { APPLICATION_STATUSES, CONTRACT_TYPES, FACT_KINDS, SENIORITIES, WORK_MODES } from '@careerpilot/core';
import { expect, it } from 'vitest';
import * as page from '../src/lib/enums.js';

/* UNKNOWN is a state of a vacancy, not something a person chooses. */
const choosable = (values: readonly string[]) => values.filter((value) => value !== 'UNKNOWN').sort();

it.each([
  ['work formats', page.WORK_MODES, WORK_MODES],
  ['contracts', page.CONTRACT_TYPES, CONTRACT_TYPES],
  ['levels', page.SENIORITIES, SENIORITIES],
  ['kinds of facts', page.FACT_KINDS, FACT_KINDS],
  ['statuses', page.STATUSES, APPLICATION_STATUSES],
])('the pages offer all %s the server knows', (_name, offered, known) => {
  expect(choosable(offered)).toEqual(choosable(known));
});
