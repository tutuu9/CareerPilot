import { APPLICATION_STATUSES, CONTRACT_TYPES, LOCALES, WORK_MODES } from '@careerpilot/core';
import { z } from 'zod';

/** Query strings carry lists as `a,b`; JSON bodies as arrays. */
const listOf = <T extends z.ZodType>(item: T) =>
  z.preprocess((value) => (typeof value === 'string' ? value.split(',').map((part) => part.trim()).filter(Boolean) : value), z.array(item).max(30)).default([]);
const flag = (fallback: boolean) => z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean()).default(fallback);

export const vacancyFilterSchema = z.object({
  q: z.string().trim().max(100).default(''),
  cities: listOf(z.string().max(100)),
  remoteAnywhere: flag(true),
  workModes: listOf(z.enum(WORK_MODES)),
  contractTypes: listOf(z.enum(CONTRACT_TYPES)),
  employment: z.enum(['ANY', 'FULL_TIME', 'PART_TIME']).default('ANY'),
  minMonthlyPln: z.coerce.number().int().min(0).max(1_000_000).default(0),
  minScore: z.coerce.number().int().min(0).max(100).default(0),
  sources: listOf(z.string().max(40)),
  state: z.enum(['all', 'new', 'updated', 'applied', 'hidden']).default('all'),
  includeUnknown: flag(true),
  includeDemo: flag(true),
  sort: z.enum(['score', 'date']).default('score'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type VacancyFilter = z.infer<typeof vacancyFilterSchema>;

const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);

export const manualImportSchema = z.object({
  url: httpUrl,
  text: z.string().trim().max(60_000).default(''),
  title: z.string().trim().max(300).default(''),
  company: z.string().trim().max(200).default(''),
  location: z.string().trim().max(200).default(''),
});
export type ManualImport = z.infer<typeof manualImportSchema>;

const text = (max: number) => z.string().trim().max(max);

export const applicationInputSchema = z.object({
  vacancyId: z.string().nullable().default(null),
  company: text(200).default(''),
  title: text(300).default(''),
  status: z.enum(APPLICATION_STATUSES).default('SAVED'),
  appliedAt: z.coerce.date().nullable().default(null),
  url: z.union([httpUrl, z.literal('')]).default(''),
  channel: text(100).default(''),
  location: text(200).default(''),
  salary: text(200).default(''),
  contact: text(300).default(''),
  notes: text(5000).default(''),
});
export type ApplicationInput = z.infer<typeof applicationInputSchema>;

export const applicationPatchSchema = z
  .object({
    company: text(200).min(1),
    title: text(300).min(1),
    appliedAt: z.coerce.date().nullable(),
    url: z.union([httpUrl, z.literal('')]),
    channel: text(100),
    location: text(200),
    salary: text(200),
    contact: text(300),
    notes: text(5000),
  })
  .partial();
export type ApplicationPatch = z.infer<typeof applicationPatchSchema>;

export const applicationMoveSchema = z.object({ status: z.enum(APPLICATION_STATUSES), position: z.number().finite().optional(), note: text(1000).default('') });
export type ApplicationMove = z.infer<typeof applicationMoveSchema>;

export const reminderInputSchema = z.object({ applicationId: z.string().nullable().default(null), dueAt: z.coerce.date(), text: text(500).min(1) });
export type ReminderInput = z.infer<typeof reminderInputSchema>;

export const interviewInputSchema = z
  .object({
    applicationId: z.string(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    format: z.enum(['ONLINE', 'PHONE', 'ONSITE']).default('ONLINE'),
    location: text(500).default(''),
    notes: text(3000).default(''),
  })
  .refine((value) => value.endsAt > value.startsAt, { path: ['endsAt'], message: 'must be after the start' });
export type InterviewInput = z.infer<typeof interviewInputSchema>;

export const generateSchema = z.object({ type: z.enum(['CV', 'LETTER', 'INTERVIEW_PREP']), vacancyId: z.string(), locale: z.enum(LOCALES) });
export type GenerateInput = z.infer<typeof generateSchema>;

export const employerCheckSchema = z.object({ name: text(200).min(1), nip: text(20).default(''), krs: text(20).default('') });
export type EmployerCheckInput = z.infer<typeof employerCheckSchema>;
