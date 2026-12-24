import type { Prisma } from '@careerpilot/db';
import type { AuditService } from './audit.js';
import { AppError, notFound, startOfDay, type Ctx } from './context.js';
import type { GenerateInput } from './inputs.js';

export const AI_JOB_TYPES = ['SCORE_BATCH', 'MAIL_SYNC', 'CV_PARSE', 'CV', 'LETTER', 'INTERVIEW_PREP'] as const;
export type AiJobType = (typeof AI_JOB_TYPES)[number];

export const HEARTBEAT = 'agent.heartbeat';
const HEARTBEAT_FRESH_MS = 90_000;
/** Background work stops here, so there is room left for what the owner asks for. */
const AUTO_SHARE = 0.75;
const MAIL_EVERY_MS = 3 * 3_600_000;

export interface Heartbeat {
  at: string;
  provider: string;
  version: string;
  problem: string | null;
}

/** Puts AI work into the queue and shows its state. The agent on the host does the work. */
export class AiService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  private usedToday(): Promise<number> {
    return this.ctx.db.aiJob.count({ where: { createdAt: { gte: startOfDay(this.ctx) }, status: { not: 'SKIPPED' } } });
  }

  async enqueue(type: AiJobType, payload: Prisma.InputJsonObject, options: { auto?: boolean } = {}) {
    const limit = Math.floor(this.ctx.config.AI_DAILY_JOBS * (options.auto ? AUTO_SHARE : 1));
    if ((await this.usedToday()) >= limit) throw new AppError('AI_DAILY_LIMIT', 429, { limit });
    const job = await this.ctx.db.aiJob.create({ data: { type, payload, createdAt: this.ctx.now() } });
    await this.ctx.queues.ai(job.id);
    await this.audit.log(options.auto ? 'system' : 'owner', 'ai.requested', { entity: 'aiJob', id: job.id }, { type });
    return { jobId: job.id };
  }

  async generate(input: GenerateInput) {
    if (!(await this.ctx.db.vacancy.findUnique({ where: { id: input.vacancyId }, select: { id: true } }))) throw notFound();
    if (!(await this.ctx.db.fact.findFirst({ where: { confirmed: true } }))) throw new AppError('PROFILE_EMPTY', 409);
    return this.enqueue(input.type, { vacancyId: input.vacancyId, locale: input.locale });
  }

  async scoreOne(vacancyId: string) {
    if (!(await this.ctx.db.vacancy.findUnique({ where: { id: vacancyId }, select: { id: true } }))) throw notFound();
    return this.enqueue('SCORE_BATCH', { vacancyIds: [vacancyId] });
  }

  /** Sends the best rule matches to AI, several per request, until today's share is used. */
  async scoreAutomatically(): Promise<number> {
    const { AI_BATCH_SIZE: size, AI_MIN_RULE_SCORE: minScore, AI_DAILY_JOBS } = this.ctx.config;
    if (!(await this.ctx.db.fact.findFirst({ where: { confirmed: true } }))) return 0;
    const free = Math.floor(AI_DAILY_JOBS * AUTO_SHARE) - (await this.usedToday());
    if (free <= 0) return 0;
    const since = new Date(this.ctx.now().getTime() - 86_400_000);
    const recent = await this.ctx.db.aiJob.findMany({ where: { type: 'SCORE_BATCH', createdAt: { gt: since } }, select: { payload: true } });
    const asked = recent.flatMap((job) => (job.payload as { vacancyIds?: string[] }).vacancyIds ?? []);
    const rows = await this.ctx.db.vacancy.findMany({
      /* scoreEngine is RULES when AI has not seen the posting or the posting has changed since. */
      where: { status: 'ACTIVE', isDemo: false, duplicateOfId: null, scoreEngine: 'RULES', score: { gte: minScore }, id: { notIn: asked } },
      orderBy: { score: 'desc' },
      take: free * size,
      select: { id: true },
    });
    let queued = 0;
    for (let start = 0; start < rows.length; start += size) {
      await this.enqueue('SCORE_BATCH', { vacancyIds: rows.slice(start, start + size).map((row) => row.id) }, { auto: true });
      queued += 1;
    }
    return queued;
  }

  /** Asks the agent to read job mail, unless a sync is waiting or has just run. */
  async syncMail(options: { auto?: boolean } = {}): Promise<{ jobId: string } | null> {
    if (this.ctx.config.MAIL_PROVIDER === 'off') {
      if (options.auto) return null;
      throw new AppError('MAIL_OFF', 409);
    }
    const last = await this.ctx.db.aiJob.findFirst({ where: { type: 'MAIL_SYNC' }, orderBy: { createdAt: 'desc' } });
    if (last && ['QUEUED', 'RUNNING'].includes(last.status)) return { jobId: last.id };
    if (options.auto && last && this.ctx.now().getTime() - last.createdAt.getTime() < MAIL_EVERY_MS) return null;
    return this.enqueue('MAIL_SYNC', {}, options);
  }

  async job(id: string) {
    const job = await this.ctx.db.aiJob.findUnique({ where: { id } });
    if (!job) throw notFound();
    const { payload: _payload, ...view } = job;
    return view;
  }

  async status() {
    const [beat, used, queued, recent] = await Promise.all([
      this.ctx.db.setting.findUnique({ where: { key: HEARTBEAT } }),
      this.usedToday(),
      this.ctx.db.aiJob.count({ where: { status: { in: ['QUEUED', 'RUNNING'] } } }),
      this.ctx.db.aiJob.findMany({ orderBy: { createdAt: 'desc' }, take: 15, select: { id: true, type: true, status: true, error: true, model: true, costUsd: true, durationMs: true, createdAt: true, finishedAt: true } }),
    ]);
    const heartbeat = (beat?.value ?? null) as Heartbeat | null;
    const online = heartbeat !== null && this.ctx.now().getTime() - new Date(heartbeat.at).getTime() < HEARTBEAT_FRESH_MS;
    return { online, heartbeat, usedToday: used, dailyLimit: this.ctx.config.AI_DAILY_JOBS, queued, recent, provider: this.ctx.config.AI_PROVIDER, models: { fast: this.ctx.config.AI_MODEL_FAST, smart: this.ctx.config.AI_MODEL_SMART } };
  }

  async beat(heartbeat: Omit<Heartbeat, 'at'>): Promise<void> {
    const value = { ...heartbeat, at: this.ctx.now().toISOString() };
    await this.ctx.db.setting.upsert({ where: { key: HEARTBEAT }, create: { key: HEARTBEAT, value }, update: { value } });
  }
}
