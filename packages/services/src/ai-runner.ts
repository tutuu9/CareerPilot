import {
  aiScoreBatchSchema,
  cvContentSchema,
  cvParseSchema,
  guardCv,
  guardLetter,
  interviewPrepSchema,
  letterContentSchema,
  LOCALES,
  mailSyncSchema,
  PROMPT_VERSION,
  verifyAiScore,
  type GuardContext,
  type GuardReport,
  type Locale,
  type MailItem,
  type ProfileFact,
  type ProfilePreferences,
} from '@careerpilot/core';
import type { AiJob, Prisma, Vacancy } from '@careerpilot/db';
import type { ZodType } from 'zod';
import type { AiJobType } from './ai.js';
import type { AuthService } from './auth.js';
import { AppError, notFound, reasonOf, type Ctx } from './context.js';
import type { DocumentService } from './documents.js';
import type { GoogleService } from './google.js';
import type { MailService } from './mail.js';
import type { ProfileService } from './profile.js';
import { cvParsePrompt, cvPrompt, interviewPrompt, letterPrompt, mailSystemPrompt, repairPrompt, scorePrompt } from './prompts.js';
import { AiLimitError, type AiProvider, type AiRequest, type AiResult } from './provider.js';
import type { VacancyService } from './vacancies.js';

const MAX_VACANCY_TEXT = 8000;
const MAX_MAILS = 25;
const CONTACTS = /[\w.+-]+@[\w-]+\.[\w.-]+|(?:\+|00)?\d(?:[\s().-]?\d){8,14}/g;

interface Services {
  auth: AuthService;
  profile: ProfileService;
  vacancies: VacancyService;
  documents: DocumentService;
  mail: MailService;
  google: GoogleService;
}

/** Short ids for the model: cheaper than database ids and impossible to confuse with them. */
class Aliases {
  private readonly toId = new Map<string, string>();
  private readonly toAlias = new Map<string, string>();
  constructor(prefix: string, ids: readonly string[]) {
    ids.forEach((id, index) => {
      this.toId.set(`${prefix}${index + 1}`, id);
      this.toAlias.set(id, `${prefix}${index + 1}`);
    });
  }
  alias(id: string): string {
    return this.toAlias.get(id) ?? id;
  }
  id(alias: string): string {
    /* An unknown alias stays as it is, and the fact check reports it. */
    return this.toId.get(alias) ?? alias;
  }
}

export class AiRunner {
  private spent = { model: '', cost: 0, known: false };

  constructor(
    private readonly ctx: Ctx,
    private readonly provider: AiProvider,
    private readonly services: Services,
  ) {}

  /** Runs one queued job. The database row, not the queue, decides whether there is work. */
  async process(jobId: string): Promise<'done' | 'failed' | 'postponed' | 'ignored'> {
    const { db } = this.ctx;
    const claimed = await db.aiJob.updateMany({ where: { id: jobId, status: 'QUEUED' }, data: { status: 'RUNNING' } });
    if (claimed.count !== 1) return 'ignored';
    const job = await db.aiJob.findUniqueOrThrow({ where: { id: jobId } });
    const started = this.ctx.now().getTime();
    this.spent = { model: '', cost: 0, known: false };
    const usage = () => ({ model: this.spent.model || null, costUsd: this.spent.known ? this.spent.cost : null, durationMs: this.ctx.now().getTime() - started, finishedAt: this.ctx.now() });
    try {
      const resultId = await this.dispatch(job);
      await db.aiJob.update({ where: { id: jobId }, data: { status: 'DONE', resultId, error: null, ...usage() } });
      return 'done';
    } catch (error) {
      if (error instanceof AiLimitError) {
        await db.aiJob.update({ where: { id: jobId }, data: { status: 'QUEUED', error: 'USAGE_LIMIT' } });
        await this.ctx.queues.ai(jobId, error.retryAfterMs);
        return 'postponed';
      }
      await db.aiJob.update({ where: { id: jobId }, data: { status: 'FAILED', error: reasonOf(error), ...usage() } });
      return 'failed';
    }
  }

  /** After a restart: work that was interrupted or lost from Redis goes back to the queue. */
  async recover(): Promise<number> {
    await this.ctx.db.aiJob.updateMany({ where: { status: 'RUNNING' }, data: { status: 'QUEUED' } });
    const waiting = await this.ctx.db.aiJob.findMany({ where: { status: 'QUEUED' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    for (const { id } of waiting) await this.ctx.queues.ai(id);
    return waiting.length;
  }

  private async dispatch(job: AiJob): Promise<string | null> {
    const payload = job.payload as { vacancyIds?: string[]; vacancyId?: string; documentId?: string; locale?: string };
    const locale = LOCALES.find((entry) => entry === payload.locale) ?? (await this.services.auth.locale());
    switch (job.type as AiJobType) {
      case 'SCORE_BATCH':
        return this.score(payload.vacancyIds ?? [], locale);
      case 'MAIL_SYNC':
        return this.syncMail(locale);
      case 'CV_PARSE':
        return this.parseCv(payload.documentId ?? '');
      case 'CV':
      case 'LETTER':
        return this.write(job.type as 'CV' | 'LETTER', payload.vacancyId ?? '', locale);
      case 'INTERVIEW_PREP':
        return this.prepare(payload.vacancyId ?? '', locale);
      default:
        throw new AppError('AI_JOB_UNKNOWN');
    }
  }

  private async ask<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const result = await this.provider.run(request);
    this.spent.model = result.model;
    if (result.costUsd !== null) this.spent = { ...this.spent, cost: this.spent.cost + result.costUsd, known: true };
    return result;
  }

  /* ---------- What the model gets to see ---------- */

  private async candidate() {
    const [preferences, facts] = await Promise.all([this.services.profile.preferences(), this.services.profile.confirmedFacts()]);
    if (facts.length === 0) throw new AppError('PROFILE_EMPTY');
    const aliases = new Aliases('F', facts.map((fact) => fact.id));
    const hide = this.redactor(preferences);
    const view = {
      targetRoles: preferences.targetRoles,
      cities: preferences.cities,
      workModes: preferences.workModes,
      contractTypes: preferences.contractTypes,
      partTimeOk: preferences.partTimeOk,
      minMonthlyPln: preferences.minMonthlyPln,
      languages: preferences.languages,
      maxSeniority: preferences.maxSeniority,
      facts: facts.map((fact) => ({ id: aliases.alias(fact.id), kind: fact.kind, title: hide(fact.title), detail: hide(fact.detail), tags: fact.tags, level: fact.level ?? '', period: fact.period ?? '' })),
    };
    return { preferences, facts, aliases, view };
  }

  /** Name, mail and phone never leave this computer: the program prints them itself. */
  private redactor(preferences: ProfilePreferences): (text: string) => string {
    const names = [preferences.fullName, ...preferences.fullName.split(/\s+/)].filter((name) => name.length >= 3);
    return (text) => names.reduce((result, name) => result.replaceAll(name, '[name]'), text.replace(CONTACTS, '[contact]'));
  }

  private vacancyView(vacancy: Vacancy) {
    const text = vacancy.description.slice(0, MAX_VACANCY_TEXT);
    return {
      title: vacancy.title,
      company: vacancy.company,
      locations: vacancy.locations,
      workMode: vacancy.workMode,
      salary: vacancy.salary,
      contractTypes: vacancy.contractTypes,
      employmentType: vacancy.employmentType,
      /* Aggregators cut texts and end them with dots. */
      truncated: vacancy.description.length > MAX_VACANCY_TEXT || /(…|\.\.\.)\s*$/.test(vacancy.description),
      text,
    };
  }

  private async vacancy(id: string): Promise<Vacancy> {
    const vacancy = await this.ctx.db.vacancy.findUnique({ where: { id } });
    if (!vacancy) throw notFound();
    return vacancy;
  }

  /* ---------- Jobs ---------- */

  private async score(ids: string[], locale: Locale): Promise<null> {
    const vacancies = await this.ctx.db.vacancy.findMany({ where: { id: { in: ids } } });
    if (vacancies.length === 0) throw notFound();
    const { view, facts, aliases } = await this.candidate();
    const profileHash = await this.services.profile.fingerprint();
    const names = new Aliases('V', vacancies.map((vacancy) => vacancy.id));
    const { data, model } = await this.ask({
      task: 'SCORE_BATCH',
      tier: 'fast',
      system: scorePrompt(locale),
      input: JSON.stringify({ candidate: view, vacancies: vacancies.map((vacancy) => ({ id: names.alias(vacancy.id), ...this.vacancyView(vacancy) })) }),
      schema: aiScoreBatchSchema,
    });
    const known = new Set(facts.map((fact) => fact.id));
    let saved = 0;
    for (const item of data.items) {
      const vacancy = vacancies.find((entry) => entry.id === names.id(item.vacancyId));
      if (!vacancy) continue;
      const real = <E extends { factIds: string[] }>(entries: E[]) => entries.map((entry) => ({ ...entry, factIds: entry.factIds.map((alias) => aliases.id(alias)) }));
      const source = [vacancy.title, vacancy.company, vacancy.locations.join('\n'), vacancy.workMode, vacancy.employmentType, vacancy.description].join('\n');
      const { item: checked, dropped } = verifyAiScore({ ...item, strengths: real(item.strengths), gaps: real(item.gaps) }, source, known);
      await this.services.vacancies.saveAiScore(vacancy.id, {
        score: checked.score,
        summary: checked.summary,
        details: { strengths: checked.strengths, gaps: checked.gaps, redFlags: checked.redFlags, dropped, truncated: this.vacancyView(vacancy).truncated },
        model,
        version: PROMPT_VERSION,
        inputHash: `${vacancy.contentHash}:${profileHash}`,
      });
      saved += 1;
    }
    if (saved === 0) throw new AppError('AI_ANSWER_UNUSABLE');
    return null;
  }

  /** Writes a CV or a letter, checks it against the facts and gives the model one chance to correct it. */
  private async write(type: 'CV' | 'LETTER', vacancyId: string, locale: Locale): Promise<string> {
    const vacancy = await this.vacancy(vacancyId);
    const { view, facts, aliases, preferences } = await this.candidate();
    const context: GuardContext = { facts, profile: preferences, company: vacancy.company, vacancyText: [vacancy.title, vacancy.company, vacancy.locations.join('\n'), vacancy.description].join('\n') };
    const input = { candidate: view, vacancy: this.vacancyView(vacancy) };
    const draft = type === 'CV' ? await this.draft('CV', cvPrompt(locale), cvContentSchema, input, (content) => guardCv(content, context), aliases, facts) : await this.draft('LETTER', letterPrompt(locale), letterContentSchema, input, (content) => guardLetter(content, context), aliases, facts);
    const document = await this.services.documents.create({ type, locale, vacancyId, title: vacancy.title, content: draft.content as Prisma.InputJsonValue, guard: draft.report, model: draft.model, version: PROMPT_VERSION });
    return document.id;
  }

  private async draft<T>(task: 'CV' | 'LETTER', system: string, schema: ZodType<T>, input: object, check: (content: T) => GuardReport, aliases: Aliases, facts: readonly ProfileFact[]) {
    const swap = (content: T, translate: (id: string) => string): T => mapFactIds(content, translate) as T;
    let { data, model } = await this.ask({ task, tier: 'smart', system, input: JSON.stringify(input), schema });
    let content = swap(data, (alias) => aliases.id(alias));
    let report = check(content);
    if (!report.ok) {
      const issues = report.issues.filter((issue) => issue.severity === 'error').map(({ code, path, value }) => ({ code, path, value: facts.some((fact) => fact.id === value) ? aliases.alias(value) : value }));
      ({ data, model } = await this.ask({ task, tier: 'smart', system: `${system}\n\n${repairPrompt}`, input: JSON.stringify({ ...input, previous: data, issues }), schema }));
      const second = swap(data, (alias) => aliases.id(alias));
      const secondReport = check(second);
      const errors = (entry: GuardReport) => entry.issues.filter((issue) => issue.severity === 'error').length;
      /* Whatever is left is shown to the owner and blocks the export. */
      if (errors(secondReport) <= errors(report)) [content, report] = [second, secondReport];
    }
    return { content, report, model };
  }

  private async prepare(vacancyId: string, locale: Locale): Promise<string> {
    const vacancy = await this.vacancy(vacancyId);
    const { view, facts, aliases } = await this.candidate();
    const { data, model } = await this.ask({ task: 'INTERVIEW_PREP', tier: 'smart', system: interviewPrompt(locale), input: JSON.stringify({ candidate: view, vacancy: this.vacancyView(vacancy) }), schema: interviewPrepSchema });
    const known = new Set(facts.map((fact) => fact.id));
    const content = { ...data, questions: data.questions.map((entry) => ({ ...entry, factIds: entry.factIds.map((alias) => aliases.id(alias)).filter((id) => known.has(id)) })) };
    const document = await this.services.documents.create({ type: 'INTERVIEW_PREP', locale, vacancyId, title: vacancy.title, content: content as unknown as Prisma.InputJsonValue, guard: null, model, version: PROMPT_VERSION });
    return document.id;
  }

  private async parseCv(documentId: string): Promise<string> {
    const document = await this.ctx.db.document.findUnique({ where: { id: documentId } });
    if (!document) throw notFound();
    const preferences = await this.services.profile.preferences();
    const { data } = await this.ask({ task: 'CV_PARSE', tier: 'fast', system: cvParsePrompt, input: JSON.stringify({ cv: this.redactor(preferences)(document.text).slice(0, 30_000) }), schema: cvParseSchema });
    await this.services.profile.applyCvParse(documentId, data);
    return documentId;
  }

  private async syncMail(locale: Locale): Promise<null> {
    const { mail, google } = this.services;
    const query = await mail.query(await mail.windowDays());
    const known = await mail.knownIds();
    if (this.ctx.config.MAIL_PROVIDER === 'google-oauth') {
      const messages = await google.readMail(query, MAX_MAILS, known);
      if (messages.length === 0) await mail.store([], 'RULES');
      else {
        let items: MailItem[];
        try {
          const { data } = await this.ask({ task: 'MAIL_SYNC', tier: 'fast', system: mailSystemPrompt('given', locale), input: JSON.stringify({ messages: messages.map(({ receivedAt, ...message }) => ({ ...message, receivedAt: receivedAt.toISOString() })) }), schema: mailSyncSchema });
          /* Facts about a message come from Gmail, only the judgement comes from the model. */
          items = data.messages.flatMap((item) => {
            const original = messages.find((message) => message.id === item.messageId);
            return original ? [{ ...item, threadId: original.threadId, from: original.from, subject: original.subject, receivedAt: original.receivedAt.toISOString() }] : [];
          });
        } catch (error) {
          if (error instanceof AiLimitError) throw error;
          await mail.store(messages.map((message) => mail.classifyByRules(message)), 'RULES');
          return null;
        }
        await mail.store(items, 'AI');
      }
      return null;
    }
    if (!this.provider.canReadMail) throw new AppError('MAIL_NEEDS_GOOGLE');
    const { data, toolOutput = '' } = await this.ask({
      task: 'MAIL_SYNC',
      tier: 'fast',
      system: mailSystemPrompt('search', locale),
      input: JSON.stringify({ query, max: MAX_MAILS, maxThreads: 8, known: [...known].slice(0, 100) }),
      schema: mailSyncSchema,
      access: 'gmail-read',
    });
    /* A message the mailbox never returned was made up by the model. */
    await mail.store(data.messages.filter((item) => item.messageId.length >= 8 && toolOutput.includes(item.messageId)), 'AI');
    return null;
  }
}

/** Replaces every fact id in a document, wherever it is nested. */
export function mapFactIds(value: unknown, translate: (id: string) => string): unknown {
  if (Array.isArray(value)) return value.map((entry) => mapFactIds(entry, translate));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (key === 'factIds' && Array.isArray(entry)) return [key, entry.map((id) => translate(String(id)))];
      if (key === 'factId') return [key, translate(String(entry))];
      return [key, mapFactIds(entry, translate)];
    }),
  );
}
