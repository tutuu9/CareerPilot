import type { FactInput, ProfilePreferences } from '@careerpilot/core';

/** A starting point for a junior AI and support job search. The owner edits all of it. */
export const STARTER_PREFERENCES: Partial<ProfilePreferences> = {
  targetRoles: ['AI Automation Specialist', 'AI Operator', 'AI Implementation Specialist', 'IT Support', 'Helpdesk'],
  cities: ['Gdańsk', 'Gdynia', 'Sopot'],
  workModes: ['REMOTE', 'HYBRID', 'ONSITE'],
  partTimeOk: true,
  maxSeniority: 'JUNIOR',
};

const skill = (title: string, detail = ''): Pick<FactInput, 'kind' | 'title' | 'detail' | 'tags'> => ({ kind: 'SKILL', title, detail, tags: [] });

/** Suggestions only: they stay unconfirmed, and unconfirmed facts are used nowhere. */
export const STARTER_FACTS = ['TypeScript', 'Node.js', 'NestJS', 'Codex', 'Claude', 'n8n', 'AI automation'].map((title) => skill(title));
