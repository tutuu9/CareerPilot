import { escapeHtml, renderReport, type Locale, type ReportData } from '@careerpilot/core';
import { policyOf } from '@careerpilot/sources';
import type { AuditService } from './audit.js';
import type { AuthService } from './auth.js';
import { AppError, dayKey, localTime, reasonOf, type Ctx } from './context.js';

const TOP_SCORE = 55;
const MAX_ATTEMPTS = 5;
const DAY = 86_400_000;

const AUTO_TEXT: Record<Locale, Record<string, string>> = {
  ru: { FOLLOW_UP: 'Нет ответа больше недели, можно напомнить о себе', INTERVIEW_SOON: 'Собеседование в ближайшие сутки' },
  pl: { FOLLOW_UP: 'Brak odpowiedzi od tygodnia, warto się przypomnieć', INTERVIEW_SOON: 'Rozmowa w ciągu najbliższej doby' },
  en: { FOLLOW_UP: 'No answer for a week, you may follow up', INTERVIEW_SOON: 'Interview within a day' },
};

export class ReportService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  get telegramConfigured(): boolean {
    return Boolean(this.ctx.config.TELEGRAM_BOT_TOKEN && this.ctx.config.TELEGRAM_CHAT_ID);
  }

  /** Demo records are left out: the report describes the real search only. */
  async build(): Promise<{ data: ReportData; content: string }> {
    const { db } = this.ctx;
    const now = this.ctx.now();
    const previous = await db.dailyReport.findFirst({ where: { date: { lt: dayKey(this.ctx) } }, orderBy: { date: 'desc' } });
    const since = new Date(Math.max(previous?.createdAt.getTime() ?? 0, now.getTime() - 3 * DAY));
    const locale = await this.auth.locale();
    const real = { isDemo: false, duplicateOfId: null, status: 'ACTIVE' as const };
    const [newVacancies, updatedVacancies, top, interviews, reminders, replies, sources] = await Promise.all([
      db.vacancy.count({ where: { ...real, firstSeenAt: { gt: since } } }),
      db.vacancy.count({ where: { ...real, changedAt: { gt: since } } }),
      db.vacancy.findMany({ where: { ...real, OR: [{ firstSeenAt: { gt: since } }, { changedAt: { gt: since } }], score: { gte: TOP_SCORE }, applications: { none: {} } }, orderBy: { score: 'desc' }, take: 7 }),
      db.interview.findMany({ where: { startsAt: { gt: now, lt: new Date(now.getTime() + 2 * DAY) }, application: { isDemo: false } }, include: { application: true }, orderBy: { startsAt: 'asc' } }),
      db.reminder.findMany({ where: { doneAt: null, dueAt: { lt: new Date(now.getTime() + DAY) }, OR: [{ applicationId: null }, { application: { isDemo: false } }] }, include: { application: true }, orderBy: { dueAt: 'asc' }, take: 10 }),
      db.mailMessage.count({ where: { createdAt: { gt: since }, classification: { notIn: ['JOB_ALERT', 'OTHER'] } } }),
      db.source.findMany({ where: { enabled: true }, include: { runs: { orderBy: { startedAt: 'desc' }, take: 1 } } }),
    ]);
    const data: ReportData = {
      date: localTime(this.ctx, now).toFormat('dd.MM.yyyy'),
      newVacancies,
      updatedVacancies,
      replies,
      top: top.map((item) => ({ title: item.title, company: item.company, place: item.cities.join(', ') || (item.workMode === 'REMOTE' ? 'remote' : (item.locations[0] ?? '')), score: item.score ?? 0, engine: item.scoreEngine ?? 'RULES', url: item.url, source: item.origin ?? policyOf(item.sourceKey)?.attribution ?? item.sourceKey })),
      interviews: interviews.map((item) => ({ when: localTime(this.ctx, item.startsAt).toFormat('dd.MM HH:mm'), company: item.application.company, title: item.application.title })),
      reminders: reminders.map((item) => ({ text: [item.application ? `${item.application.company}, ${item.application.title}` : '', AUTO_TEXT[locale][item.text] ?? item.text].filter(Boolean).join(': ') })),
      failedSources: sources.filter((source) => source.runs[0]?.ok === false).map((source) => policyOf(source.key)?.name ?? source.key),
    };
    return { data, content: renderReport(data, locale) };
  }

  /**
   * Runs every few minutes. If the computer was off at the set time, the report goes out
   * at the first run after it. The row is claimed before sending, so it goes out once.
   */
  async sendDue(): Promise<'sent' | 'stored' | 'not-due' | 'failed'> {
    if (localTime(this.ctx, this.ctx.now()).toFormat('HH:mm') < this.ctx.config.REPORT_TIME) return 'not-due';
    if (!(await this.ctx.db.owner.findFirst())) return 'not-due';
    const date = dayKey(this.ctx);
    const existing = await this.ctx.db.dailyReport.findUnique({ where: { date } });
    if (existing && (existing.sentAt || !this.telegramConfigured || existing.attempts >= MAX_ATTEMPTS)) return 'not-due';
    const { content } = existing ?? (await this.build());
    if (!existing) await this.ctx.db.dailyReport.create({ data: { date, content, createdAt: this.ctx.now() } });
    if (!this.telegramConfigured) return 'stored';
    const attempts = existing?.attempts ?? 0;
    const { count } = await this.ctx.db.dailyReport.updateMany({ where: { date, sentAt: null, attempts }, data: { attempts: attempts + 1 } });
    if (count !== 1) return 'not-due';
    try {
      await this.telegram(content);
      await this.ctx.db.dailyReport.update({ where: { date }, data: { sentAt: this.ctx.now(), error: null } });
      await this.audit.log('system', 'report.sent');
      return 'sent';
    } catch (error) {
      await this.ctx.db.dailyReport.update({ where: { date }, data: { error: reasonOf(error) } });
      return 'failed';
    }
  }

  async latest() {
    return this.ctx.db.dailyReport.findMany({ orderBy: { date: 'desc' }, take: 14 });
  }

  /** Lets the owner check the bot from the settings page. */
  async sendTest(): Promise<void> {
    if (!this.telegramConfigured) throw new AppError('TELEGRAM_NOT_CONFIGURED', 409);
    await this.telegram(`<b>${escapeHtml('CareerPilot')}</b> ✓`);
    await this.audit.log('owner', 'report.test_sent');
  }

  /** The chat is fixed in the configuration, so a report can reach only the owner. */
  private async telegram(text: string): Promise<void> {
    const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chat } = this.ctx.config;
    try {
      await this.ctx.fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } }),
        maxRedirects: 0,
      });
    } catch (error) {
      throw new AppError('TELEGRAM_FAILED', 502, { reason: reasonOf(error) });
    }
  }
}
