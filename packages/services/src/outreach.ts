import { canonicalizeUrl, normalizeCompany, normalizeTitle, sha256 } from '@careerpilot/core';
import { z } from 'zod';
import type { ApplicationService } from './applications.js';
import type { AuditService } from './audit.js';
import { AppError, dayKey, type Ctx } from './context.js';
import { applicationInputSchema } from './inputs.js';
import type { SourceService } from './sources.js';
import type { VacancyService } from './vacancies.js';

/** More letters a day than this and a private mailbox starts to look like a spam source. */
export const DAILY_LIMIT = 40;
const SKIPPED = 'outreach.skipped';
/** Mailboxes anyone can have: a shared domain says nothing about the company. */
const PUBLIC_MAIL = new Set(['gmail.com', 'wp.pl', 'o2.pl', 'onet.pl', 'op.pl', 'vp.pl', 'interia.pl', 'interia.eu', 'poczta.fm', 'tlen.pl', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com']);

const link = z.union([z.url({ protocol: /^https?$/ }).max(2000), z.literal('')]).default('');
const text = (max: number) => z.string().trim().max(max);

export const candidateSchema = z.object({
  company: text(200).min(1),
  /** Empty for a company without a posting. */
  title: text(300).default(''),
  /** The posting, or the company's own site. */
  url: link,
  email: z.union([z.email(), z.literal('')]).default(''),
});
export type Candidate = z.infer<typeof candidateSchema>;

export const outreachEntrySchema = candidateSchema
  .extend({
    /** `owner`: the form needs something only the owner can give. */
    outcome: z.enum(['sent', 'owner', 'skipped']),
    channel: text(100).default(''),
    location: text(200).default(''),
    cv: text(200).default(''),
    /** Why it was skipped, or what the owner has to do. */
    reason: text(1000).default(''),
    /** What the page or the mailbox said after sending. */
    confirmation: text(1000).default(''),
    description: z.string().max(60_000).default(''),
    letter: z.object({ subject: text(300), body: text(10_000), link }).nullable().default(null),
    sentAt: z.coerce.date().nullable().default(null),
  })
  .refine((entry) => entry.outcome !== 'sent' || (entry.confirmation !== '' && entry.channel !== ''), { error: 'A sent application needs a channel and a confirmation' })
  .refine((entry) => entry.outcome === 'sent' || entry.reason !== '', { error: 'Say why' });
export type OutreachEntry = z.infer<typeof outreachEntrySchema>;

/** SAME: this very application. COMPANY: the company is known, the job is another one. SKIPPED: rejected earlier. */
export type Verdict = 'NEW' | 'SAME' | 'COMPANY' | 'SKIPPED';
interface SkippedCompany {
  company: string;
  site: string;
  reason: string;
}

/** "Silky Coders (LPP)" and "Silky Coders" are one company. */
const companyKey = (name: string) => normalizeCompany(name.replace(/\([^)]*\)/g, ' ')) || normalizeCompany(name);
const canonical = (url: string) => (URL.canParse(url) ? canonicalizeUrl(url) : '');
const siteOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '');
const mailDomain = (email: string) => {
  const domain = /@([^@\s;,]+)$/.exec(email.trim().toLowerCase())?.[1] ?? '';
  return PUBLIC_MAIL.has(domain) ? '' : domain;
};

/**
 * Keeps the books while the owner's Claude session applies in the browser: who is already known, what was sent.
 * Nothing here sends anything.
 */
export class OutreachService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly applications: ApplicationService,
    private readonly vacancies: VacancyService,
    private readonly sources: SourceService,
  ) {}

  async start() {
    const sent = await this.sentToday();
    return { date: dayKey(this.ctx), sentToday: sent.length, leftToday: Math.max(0, DAILY_LIMIT - sent.length), allowedSites: await this.sources.allowedSites() };
  }

  async check(candidates: readonly Candidate[]) {
    const book = await this.book();
    return candidates.map((candidate) => ({ ...candidate, ...this.judge(candidate, book) }));
  }

  /** Stores one result right after it happened, so an interrupted run loses nothing and repeats nothing. */
  async record(entry: OutreachEntry): Promise<{ outcome: 'recorded' | 'duplicate'; id: string | null }> {
    if (entry.outcome === 'skipped') return this.skip(entry);
    const { verdict, application } = this.judge(entry, await this.book());
    const sent = entry.outcome === 'sent';
    const at = entry.sentAt ?? this.ctx.now();
    const { letter } = entry;
    const notes = [entry.confirmation, letter ? [letter.subject, '', letter.body, '', letter.link].join('\n').trim() : ''].filter(Boolean).map((note, index) => ({ type: 'NOTE', at: new Date(at.getTime() + index + 1), note }));
    if (verdict === 'SAME' && application) {
      if (!sent || application.status !== 'SAVED') return { outcome: 'duplicate', id: application.id };
      /* It waited for the owner and has gone out now. */
      await this.applications.move(application.id, { status: 'APPLIED', note: entry.cv ? `CV: ${entry.cv}` : '' }, at);
      await this.ctx.db.application.update({ where: { id: application.id }, data: { events: { create: notes } } });
      return { outcome: 'recorded', id: application.id };
    }

    const vacancyId = entry.title && entry.url && entry.description ? await this.keepPosting(entry) : null;
    const input = applicationInputSchema.parse({
      vacancyId,
      company: entry.company,
      title: entry.title || entry.letter?.subject || entry.company,
      status: sent ? 'APPLIED' : 'SAVED',
      appliedAt: sent ? at : null,
      url: entry.url,
      channel: entry.channel,
      location: entry.location,
      contact: entry.email,
      notes: [entry.reason, entry.cv ? `CV: ${entry.cv}` : ''].filter(Boolean).join('\n'),
    });
    const { id } = await this.applications.create(input);
    await this.ctx.db.application.update({
      where: { id },
      data: {
        /* Letters to companies without a posting get no automatic follow-up: there may be dozens a day. */
        ...(entry.title ? {} : { importKey: `letter:${sha256([entry.company, entry.email, at.toISOString()].join('|'))}` }),
        events: { create: notes },
        ...(sent ? {} : { reminders: { create: { dueAt: this.ctx.now(), text: `${entry.company}: ${entry.reason}`.slice(0, 500) } } }),
      },
    });
    return { outcome: 'recorded', id };
  }

  async sentToday() {
    const today = dayKey(this.ctx);
    const rows = await this.ctx.db.application.findMany({
      where: { isDemo: false, appliedAt: { gt: new Date(this.ctx.now().getTime() - 2 * 86_400_000) } },
      orderBy: { appliedAt: 'asc' },
      select: { id: true, company: true, title: true, channel: true, contact: true, url: true, appliedAt: true },
    });
    return rows.filter((row) => dayKey(this.ctx, row.appliedAt!) === today);
  }

  /* ---------- Known companies ---------- */

  private async book() {
    const [applications, hidden, setting] = await Promise.all([
      this.ctx.db.application.findMany({ where: { isDemo: false }, select: { id: true, company: true, title: true, status: true, appliedAt: true, url: true, contact: true, vacancy: { select: { canonicalUrl: true } } } }),
      this.ctx.db.vacancy.findMany({ where: { status: 'HIDDEN', isDemo: false, applications: { none: {} } }, select: { company: true, title: true, canonicalUrl: true, description: true } }),
      this.ctx.db.setting.findUnique({ where: { key: SKIPPED } }),
    ]);
    return { applications, hidden, skipped: (setting?.value ?? []) as unknown as SkippedCompany[] };
  }

  private judge(candidate: Candidate, book: Awaited<ReturnType<OutreachService['book']>>) {
    const company = companyKey(candidate.company);
    const title = normalizeTitle(candidate.title);
    const url = canonical(candidate.url);
    const email = candidate.email.toLowerCase();
    /* The address of a posting belongs to the job board, so only a letter compares sites. */
    const sites = [mailDomain(email), candidate.title ? '' : siteOf(candidate.url)].filter(Boolean);
    const sameCompany = (name: string) => company !== '' && companyKey(name) === company;
    const samePosting = (row: { company: string; title: string }, address: string) => (url !== '' && candidate.title !== '' && address === url) || (title !== '' && sameCompany(row.company) && normalizeTitle(row.title) === title);

    const same = book.applications.find((row) => samePosting(row, row.vacancy?.canonicalUrl || canonical(row.url ?? '')) || (email !== '' && title === '' && row.contact.toLowerCase() === email));
    const known = same ?? book.applications.find((row) => sameCompany(row.company) || sites.some((site) => site === mailDomain(row.contact)));
    if (known) {
      /* One unasked letter per company is enough. */
      const verdict: Verdict = same || title === '' ? 'SAME' : 'COMPANY';
      if (verdict === 'SAME') return { verdict, application: { id: known.id, company: known.company, title: known.title, status: known.status, appliedAt: known.appliedAt }, reason: '' };
    }
    const posting = book.hidden.find((row) => samePosting(row, row.canonicalUrl));
    if (posting) return { verdict: 'SKIPPED' as Verdict, application: null, reason: posting.description.split('\n')[0]!.slice(0, 200) };
    const firm = title === '' ? book.skipped.find((row) => sameCompany(row.company) || (row.site !== '' && sites.includes(row.site))) : undefined;
    if (firm) return { verdict: 'SKIPPED' as Verdict, application: null, reason: firm.reason };
    if (known) return { verdict: 'COMPANY' as Verdict, application: { id: known.id, company: known.company, title: known.title, status: known.status, appliedAt: known.appliedAt }, reason: '' };
    return { verdict: 'NEW' as Verdict, application: null, reason: '' };
  }

  private async skip(entry: OutreachEntry): Promise<{ outcome: 'recorded' | 'duplicate'; id: string | null }> {
    if (this.judge(entry, await this.book()).verdict === 'SKIPPED') return { outcome: 'duplicate', id: null };
    if (entry.title && entry.url) {
      const id = await this.keepPosting(entry);
      const { description } = await this.ctx.db.vacancy.findUniqueOrThrow({ where: { id }, select: { description: true } });
      await this.ctx.db.vacancy.update({ where: { id }, data: { status: 'HIDDEN', viewedAt: this.ctx.now(), description: `${entry.reason}\n\n${description}`.trim() } });
      return { outcome: 'recorded', id };
    }
    await this.skipCompanies([{ company: entry.company, site: siteOf(entry.url) || mailDomain(entry.email), reason: entry.reason }]);
    return { outcome: 'recorded', id: null };
  }

  /** Companies that are not worth a letter. They have no posting, so they live in a list of their own. */
  async skipCompanies(companies: readonly SkippedCompany[]): Promise<number> {
    const { skipped } = await this.book();
    const known = new Set(skipped.map((row) => normalizeCompany(row.company)));
    const fresh = companies.filter((row) => !known.has(normalizeCompany(row.company)));
    const value = [...skipped, ...fresh].map((row) => ({ ...row }));
    await this.ctx.db.setting.upsert({ where: { key: SKIPPED }, create: { key: SKIPPED, value }, update: { value } });
    await this.audit.log('owner', 'outreach.skipped', {}, { count: fresh.length });
    return fresh.length;
  }

  private async keepPosting(entry: OutreachEntry): Promise<string> {
    const { rejected } = await this.vacancies.ingest('browser', [{ url: entry.url, title: entry.title, company: entry.company, locations: entry.location ? [entry.location] : [], description: entry.description, origin: entry.channel || null }]);
    const row = rejected ? null : await this.ctx.db.vacancy.findFirst({ where: { sourceKey: 'browser', canonicalUrl: canonicalizeUrl(entry.url) }, select: { id: true, duplicateOfId: true } });
    if (!row) throw new AppError('IMPORT_INCOMPLETE');
    return row.duplicateOfId ?? row.id;
  }
}
