import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type AiService } from './ai.js';
import type { AuditService } from './audit.js';
import { AppError, reasonOf, type Ctx } from './context.js';
import type { PrivateFiles } from './files.js';
import type { OutreachService } from './outreach.js';
import type { SourceService } from './sources.js';

const RUN = 'apply.run';
/** An old click must not open anything: the owner may be away by then. */
const FRESH_MS = 60_000;

export const applyRunSchema = z.object({
  /** A folder in private/cv with one PDF in it. */
  cv: z.string().min(1).max(40),
  way: z.enum(['letters', 'jobs', 'shops']),
  sites: z.array(z.string().max(100)).max(10).default([]),
  send: z.enum(['cv', 'cv-message']).default('cv-message'),
  count: z.number().int().min(1).max(20),
});
export type ApplyRun = z.infer<typeof applyRunSchema>;

interface StoredRun extends ApplyRun {
  id: string;
  requestedAt: string;
  openedAt: string | null;
  error: string | null;
}

/** The arguments of the /apply command. Every part comes from a fixed list. */
export const applyCommand = (run: ApplyRun): string =>
  ['/apply', String(run.count), run.way, `cv=${run.cv}`, ...(run.way === 'letters' ? [] : [`sites=${run.sites.join(',')}`, `send=${run.send}`])].join(' ');

/**
 * Hands the owner's choice to the agent, which opens Claude Code in a window of its own.
 * Claude shows its list there and sends nothing before the owner's "yes".
 */
export class ApplyService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly files: PrivateFiles,
    private readonly sources: SourceService,
    private readonly outreach: OutreachService,
    private readonly ai: AiService,
  ) {}

  async options() {
    const [cvs, sources, day, ai, last] = await Promise.all([this.files.cvSets(), this.sources.list(), this.outreach.start(), this.ai.status(), this.stored()]);
    return {
      cvs,
      sites: sources.browserSites.map(({ host, name, acknowledgedAt }) => ({ host, name, allowed: acknowledgedAt !== null })),
      sentToday: day.sentToday,
      leftToday: day.leftToday,
      agentOnline: ai.online,
      last: last && { ...last, command: applyCommand(last), expired: last.openedAt === null && last.error === null && !this.fresh(last) },
    };
  }

  async request(run: ApplyRun): Promise<{ id: string }> {
    const options = await this.options();
    if (!options.agentOnline) throw new AppError('APPLY_AGENT_OFF', 409);
    if (!options.cvs.some((cv) => cv.name === run.cv)) throw new AppError('APPLY_NO_CV');
    if (run.count > options.leftToday) throw new AppError('APPLY_DAY_LIMIT', 409);
    const sites = run.way === 'letters' ? [] : [...new Set(run.sites)];
    if (run.way !== 'letters' && sites.length === 0) throw new AppError('APPLY_NO_SITE');
    if (!sites.every((host) => options.sites.some((site) => site.host === host && site.allowed))) throw new AppError('SITE_NOT_ALLOWED', 403);
    const last = await this.stored();
    if (last && last.openedAt === null && last.error === null && this.fresh(last)) throw new AppError('APPLY_WAITING', 409);

    const stored: StoredRun = { ...run, sites, id: randomUUID(), requestedAt: this.ctx.now().toISOString(), openedAt: null, error: null };
    await this.save(stored);
    await this.audit.log('owner', 'apply.requested', { entity: 'apply', id: stored.id }, { way: run.way, sites: sites.join(','), count: run.count });
    return { id: stored.id };
  }

  /** Called by the agent. Marks the request first, so one click never opens two windows. */
  async open(launch: (command: string) => Promise<void>): Promise<boolean> {
    const run = await this.stored();
    if (!run || run.openedAt !== null || run.error !== null || !this.fresh(run)) return false;
    const opened = { ...run, openedAt: this.ctx.now().toISOString() };
    await this.save(opened);
    try {
      await launch(applyCommand(run));
      return true;
    } catch (error) {
      await this.save({ ...opened, openedAt: null, error: reasonOf(error).replace(/^\w+: /, '') });
      return false;
    }
  }

  private fresh(run: StoredRun): boolean {
    return this.ctx.now().getTime() - new Date(run.requestedAt).getTime() < FRESH_MS;
  }
  private async stored(): Promise<StoredRun | null> {
    const row = await this.ctx.db.setting.findUnique({ where: { key: RUN } });
    return (row?.value ?? null) as unknown as StoredRun | null;
  }
  private async save(run: StoredRun): Promise<void> {
    const value = { ...run };
    await this.ctx.db.setting.upsert({ where: { key: RUN }, create: { key: RUN, value }, update: { value } });
  }
}
