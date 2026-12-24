import { z } from 'zod';

export const WORK_MODES = ['REMOTE', 'HYBRID', 'ONSITE', 'UNKNOWN'] as const;
export const CONTRACT_TYPES = ['EMPLOYMENT', 'B2B', 'MANDATE', 'TASK', 'INTERNSHIP', 'TEMPORARY'] as const;
export const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'UNKNOWN'] as const;
export const SENIORITIES = ['INTERN', 'JUNIOR', 'MID', 'SENIOR', 'LEAD', 'UNKNOWN'] as const;
export const SALARY_PERIODS = ['HOUR', 'DAY', 'MONTH', 'YEAR'] as const;
export const LOCALES = ['pl', 'ru', 'en'] as const;
export const FACT_KINDS = ['SKILL', 'PROJECT', 'EXPERIENCE', 'EDUCATION', 'LANGUAGE', 'CERTIFICATE', 'LINK', 'OTHER'] as const;
export const APPLICATION_STATUSES = [
  'SAVED',
  'APPLIED',
  'SCREENING',
  'INTERVIEW',
  'TASK',
  'OFFER',
  'ACCEPTED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export const MAIL_CLASSES = [
  'CONFIRMATION',
  'REJECTION',
  'INTERVIEW_INVITE',
  'TASK',
  'OFFER',
  'QUESTION',
  'JOB_ALERT',
  'OTHER',
] as const;

export type WorkMode = (typeof WORK_MODES)[number];
export type ContractType = (typeof CONTRACT_TYPES)[number];
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];
export type Seniority = (typeof SENIORITIES)[number];
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];
export type Locale = (typeof LOCALES)[number];
export type FactKind = (typeof FACT_KINDS)[number];
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export type MailClass = (typeof MAIL_CLASSES)[number];

export const salarySchema = z.object({
  min: z.number().nonnegative().nullable(),
  max: z.number().nonnegative().nullable(),
  currency: z.string().length(3).toUpperCase(),
  period: z.enum(SALARY_PERIODS),
});
export type Salary = z.infer<typeof salarySchema>;

/** The one shape every source adapter returns. */
export const rawVacancySchema = z.object({
  externalId: z.string().max(300).nullable().default(null),
  url: z.url({ protocol: /^https?$/ }).max(2000),
  title: z.string().trim().min(1).max(300),
  company: z.string().trim().max(200).default(''),
  locations: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
  workMode: z.enum(WORK_MODES).default('UNKNOWN'),
  salary: salarySchema.nullable().default(null),
  contractTypes: z.array(z.enum(CONTRACT_TYPES)).default([]),
  employmentType: z.enum(EMPLOYMENT_TYPES).default('UNKNOWN'),
  description: z.string().max(60_000).default(''),
  tags: z.array(z.string().max(100)).max(100).default([]),
  postedAt: z.coerce.date().nullable().default(null),
  sourceUpdatedAt: z.coerce.date().nullable().default(null),
  /** Names the board when the channel (mail, browser) differs from it. */
  origin: z.string().max(100).nullable().default(null),
});
export type RawVacancy = z.infer<typeof rawVacancySchema>;
export type RawVacancyInput = z.input<typeof rawVacancySchema>;

export const languageLevelSchema = z.object({
  code: z.string().min(2).max(3).toLowerCase(),
  level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'NATIVE']),
});
export type LanguageLevel = z.infer<typeof languageLevelSchema>;

export const profilePreferencesSchema = z.object({
  fullName: z.string().trim().max(200).default(''),
  headline: z.string().trim().max(300).default(''),
  summary: z.string().trim().max(3000).default(''),
  email: z.string().trim().max(200).default(''),
  phone: z.string().trim().max(50).default(''),
  targetRoles: z.array(z.string().trim().min(1).max(120)).max(30).default([]),
  cities: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  workModes: z.array(z.enum(WORK_MODES)).default([]),
  contractTypes: z.array(z.enum(CONTRACT_TYPES)).default([]),
  partTimeOk: z.boolean().default(true),
  minMonthlyPln: z.number().int().nonnegative().nullable().default(null),
  languages: z.array(languageLevelSchema).max(20).default([]),
  maxSeniority: z.enum(SENIORITIES).default('JUNIOR'),
});
export type ProfilePreferences = z.infer<typeof profilePreferencesSchema>;

export const factInputSchema = z.object({
  kind: z.enum(FACT_KINDS),
  title: z.string().trim().min(1).max(300),
  detail: z.string().trim().max(4000).default(''),
  tags: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  level: z.string().trim().max(50).nullable().default(null),
  period: z.string().trim().max(100).nullable().default(null),
  url: z.union([z.url({ protocol: /^https?$/ }), z.literal('')]).nullable().default(null),
});
export type FactInput = z.infer<typeof factInputSchema>;

export interface ProfileFact {
  id: string;
  kind: FactKind;
  title: string;
  detail: string;
  tags: string[];
  level: string | null;
  period: string | null;
  url: string | null;
}

/* ---------- AI contracts ---------- */

export const PROMPT_VERSION = '2026-12-24.1';

const evidenceSchema = z.object({
  text: z.string().min(1).max(400),
  factIds: z.array(z.string()).max(8),
  quote: z.string().max(300),
});

export const aiScoreItemSchema = z.object({
  vacancyId: z.string(),
  score: z.number().int().min(0).max(100),
  summary: z.string().min(1).max(600),
  strengths: z.array(evidenceSchema).max(6),
  gaps: z.array(evidenceSchema).max(6),
  redFlags: z.array(z.object({ text: z.string().max(300), quote: z.string().max(300) })).max(4),
});
export const aiScoreBatchSchema = z.object({ items: z.array(aiScoreItemSchema).max(10) });
export type AiScoreItem = z.infer<typeof aiScoreItemSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;

export const claimSchema = z.object({
  text: z.string().min(1).max(700),
  factIds: z.array(z.string()).max(10),
  about: z.enum(['PROFILE', 'VACANCY', 'NEUTRAL']),
});
export type Claim = z.infer<typeof claimSchema>;

export const cvContentSchema = z.object({
  headline: claimSchema,
  summary: z.array(claimSchema).max(5),
  skills: z.array(z.object({ name: z.string().min(1).max(80), factIds: z.array(z.string()).max(5) })).max(40),
  entries: z
    .array(
      z.object({
        factId: z.string(),
        section: z.enum(['PROJECT', 'EXPERIENCE', 'EDUCATION', 'CERTIFICATE']),
        title: z.string().min(1).max(200),
        period: z.string().max(100),
        bullets: z.array(claimSchema).max(6),
      }),
    )
    .max(15),
  notes: z.array(z.string().max(300)).max(6),
});
export type CvContent = z.infer<typeof cvContentSchema>;

export const letterContentSchema = z.object({
  greeting: z.string().max(200),
  paragraphs: z.array(claimSchema).min(1).max(8),
  closing: z.string().max(200),
  notes: z.array(z.string().max(300)).max(6),
});
export type LetterContent = z.infer<typeof letterContentSchema>;

export const interviewPrepSchema = z.object({
  overview: z.string().max(1200),
  questions: z
    .array(
      z.object({
        question: z.string().max(400),
        why: z.string().max(400),
        answerOutline: z.string().max(1200),
        factIds: z.array(z.string()).max(8),
      }),
    )
    .max(12),
  topicsToReview: z.array(z.object({ topic: z.string().max(200), reason: z.string().max(400) })).max(10),
  questionsToAsk: z.array(z.string().max(300)).max(8),
});
export type InterviewPrep = z.infer<typeof interviewPrepSchema>;

export const cvParseSchema = z.object({
  fullName: z.string().max(200),
  headline: z.string().max(300),
  facts: z
    .array(
      z.object({
        kind: z.enum(FACT_KINDS),
        title: z.string().min(1).max(300),
        detail: z.string().max(2000),
        tags: z.array(z.string().max(80)).max(20),
        level: z.string().max(50),
        period: z.string().max(100),
        url: z.string().max(500),
      }),
    )
    .max(80),
});
export type CvParse = z.infer<typeof cvParseSchema>;

export const mailItemSchema = z.object({
  messageId: z.string().min(1).max(200),
  threadId: z.string().max(200),
  from: z.string().max(300),
  subject: z.string().max(500),
  receivedAt: z.string().max(60),
  snippet: z.string().max(300),
  classification: z.enum(MAIL_CLASSES),
  confidence: z.number().min(0).max(1),
  reason: z.string().max(300),
  company: z.string().max(200),
  role: z.string().max(200),
  interviewAt: z.string().max(60),
  vacancies: z
    .array(
      z.object({
        title: z.string().max(300),
        company: z.string().max(200),
        location: z.string().max(200),
        url: z.string().max(2000),
        salary: z.string().max(200),
      }),
    )
    .max(40),
});
export const mailSyncSchema = z.object({ messages: z.array(mailItemSchema).max(50) });
export type MailItem = z.infer<typeof mailItemSchema>;

/* ---------- Browser-assisted import ---------- */

export const browserImportSchema = z.object({
  site: z.string().min(3).max(100),
  capturedAt: z.coerce.date(),
  items: z.array(rawVacancySchema).min(1).max(10),
});
