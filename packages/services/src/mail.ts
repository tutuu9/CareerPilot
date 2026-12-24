import { classifyMail, fold, matchApplication, parseSalary, suggestStatus, tidy, type ApplicationStatus, type MailItem, type RawVacancyInput } from '@careerpilot/core';
import type { Engine } from '@careerpilot/db';
import type { ApplicationService } from './applications.js';
import type { AuditService } from './audit.js';
import { AppError, notFound, type Ctx } from './context.js';
import type { MailText } from './google.js';
import type { VacancyService } from './vacancies.js';

const LAST_SYNC = 'mail.lastSync';
const CLOSED: ApplicationStatus[] = ['ACCEPTED', 'WITHDRAWN'];
const WORDS = ['aplikacja', 'aplikację', 'aplikacji', 'rekrutacja', 'rekrutacji', 'rekrutacyjne', '"rozmowa kwalifikacyjna"', '"oferty pracy"', '"job application"', '"your application"', 'recruitment', 'interview', 'recruiter'];
const BOARDS = ['pracuj.pl', 'justjoin.it', 'nofluffjobs.com', 'olx.pl', 'rocketjobs.pl', 'theprotocol.it', 'erecruiter.pl', 'traffit.com'];

export interface StoredMail {
  stored: number;
  vacancies: number;
}

export class MailService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly applications: ApplicationService,
    private readonly vacancies: VacancyService,
  ) {}

  /** A narrow search, so unrelated private mail never leaves the mailbox. */
  async query(days: number): Promise<string> {
    const rows = await this.ctx.db.application.findMany({ where: { isDemo: false, status: { notIn: CLOSED } }, orderBy: { updatedAt: 'desc' }, take: 25, select: { company: true } });
    const companies = [...new Set(rows.map((row) => row.company.replace(/["\\(){}]/g, ' ').trim()).filter((name) => name.length >= 3))].map((name) => `"${name}"`);
    return `newer_than:${days}d -in:sent -in:chats -in:drafts {${[...WORDS, ...BOARDS.map((board) => `from:${board}`), ...companies].join(' ')}}`;
  }

  async lastSync(): Promise<Date | null> {
    const row = await this.ctx.db.setting.findUnique({ where: { key: LAST_SYNC } });
    return typeof row?.value === 'string' ? new Date(row.value) : null;
  }

  /** Covers the gap since the last sync plus a day, at most a month. */
  async windowDays(): Promise<number> {
    const last = await this.lastSync();
    return last ? Math.min(30, Math.ceil((this.ctx.now().getTime() - last.getTime()) / 86_400_000) + 1) : 30;
  }

  async knownIds(): Promise<Set<string>> {
    const rows = await this.ctx.db.mailMessage.findMany({ orderBy: { receivedAt: 'desc' }, take: 1000, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }

  /** Keyword classification for when AI is off or failed. */
  classifyByRules(mail: MailText): MailItem {
    const { classification, confidence, matched } = classifyMail(mail.subject, mail.text || mail.snippet);
    return { messageId: mail.id, threadId: mail.threadId, from: mail.from, subject: mail.subject, receivedAt: mail.receivedAt.toISOString(), snippet: mail.snippet, classification, confidence, reason: matched, company: '', role: '', interviewAt: '', vacancies: [] };
  }

  /** Stores metadata and a short fragment. Suggests a status; the owner accepts or dismisses it. */
  async store(items: readonly MailItem[], engine: Engine): Promise<StoredMail> {
    const { db } = this.ctx;
    const known = await this.knownIds();
    const candidates = await db.application.findMany({ where: { isDemo: false }, select: { id: true, company: true, title: true, status: true } });
    const result: StoredMail = { stored: 0, vacancies: 0 };
    for (const item of items) {
      const receivedAt = new Date(item.receivedAt);
      if (known.has(item.messageId) || Number.isNaN(receivedAt.getTime()) || receivedAt.getTime() > this.ctx.now().getTime() + 86_400_000) continue;
      known.add(item.messageId);
      const alert = item.classification === 'JOB_ALERT';
      const applicationId = alert ? null : matchApplication({ from: item.from, subject: item.subject, company: item.company, role: item.role }, candidates);
      const application = candidates.find((entry) => entry.id === applicationId);
      const interviewAt = new Date(item.interviewAt);
      await db.mailMessage.create({
        data: {
          id: item.messageId,
          threadId: item.threadId,
          fromText: item.from.slice(0, 300),
          subject: item.subject.slice(0, 500),
          receivedAt,
          snippet: tidy(item.snippet).slice(0, 200),
          classification: item.classification,
          confidence: item.confidence,
          reason: item.reason,
          engine,
          company: item.company,
          interviewAt: item.interviewAt && !Number.isNaN(interviewAt.getTime()) ? interviewAt : null,
          applicationId,
          suggestedStatus: application ? suggestStatus(item.classification, application.status) : null,
        },
      });
      result.stored += 1;
      if (alert) result.vacancies += await this.takeVacancies(item);
    }
    await db.setting.upsert({ where: { key: LAST_SYNC }, create: { key: LAST_SYNC, value: this.ctx.now().toISOString() }, update: { value: this.ctx.now().toISOString() } });
    await this.audit.log('agent', 'mail.synced', {}, { stored: result.stored, vacancies: result.vacancies });
    return result;
  }

  private async takeVacancies(item: MailItem): Promise<number> {
    const board = BOARDS.find((name) => fold(item.from).includes(name)) ?? null;
    const raws = item.vacancies.flatMap((entry): RawVacancyInput[] => {
      if (!/^https?:\/\//.test(entry.url)) return [];
      return [{ url: entry.url, title: entry.title, company: entry.company, locations: entry.location ? [entry.location] : [], salary: entry.salary ? parseSalary(entry.salary) : null, postedAt: item.receivedAt, origin: board }];
    });
    const { created, updated, duplicates } = await this.vacancies.ingest('gmail', raws);
    return created + updated + duplicates;
  }

  async list() {
    return this.ctx.db.mailMessage.findMany({ orderBy: { receivedAt: 'desc' }, take: 200, include: { application: { select: { id: true, company: true, title: true, status: true } } } });
  }

  async accept(id: string, input: { applicationId: string; status: ApplicationStatus | null }): Promise<void> {
    const mail = await this.ctx.db.mailMessage.findUnique({ where: { id } });
    if (!mail) throw notFound();
    if (!(await this.ctx.db.application.findUnique({ where: { id: input.applicationId }, select: { id: true } }))) throw new AppError('NOT_FOUND', 404);
    if (input.status) await this.applications.move(input.applicationId, { status: input.status, note: mail.subject.slice(0, 200) }, mail.receivedAt);
    await this.ctx.db.mailMessage.update({ where: { id }, data: { applicationId: input.applicationId, accepted: true } });
    await this.audit.log('owner', 'mail.accepted', { entity: 'mail', id });
  }

  async dismiss(id: string): Promise<void> {
    await this.ctx.db.mailMessage.updateMany({ where: { id }, data: { accepted: false } });
    await this.audit.log('owner', 'mail.dismissed', { entity: 'mail', id });
  }
}
