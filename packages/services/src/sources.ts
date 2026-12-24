import type { SafeFetch } from '@careerpilot/core';
import type { Prisma, Source } from '@careerpilot/db';
import { ADAPTERS, adapterByKey, BROWSER_SITES, CHANNELS, missingEnv, type SourceAdapter } from '@careerpilot/sources';
import type { AuditService } from './audit.js';
import { AppError, dayKey, notFound, reasonOf, type Ctx } from './context.js';
import type { IngestResult, VacancyService } from './vacancies.js';

const MAX_WAIT_MS = 90_000;
const RUN_LOCK_MS = 10 * 60_000;

export interface RunResult extends IngestResult {
  ok: boolean;
  fetched: number;
  error: string | null;
}

export class SourceService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly vacancies: VacancyService,
  ) {}

  /** Creates missing rows. Sources that need a key or terms stay off until the owner acts. */
  async ensure(): Promise<void> {
    await this.ctx.db.source.createMany({
      data: [...ADAPTERS.map((adapter) => ({ key: adapter.key, enabled: adapter.enabledByDefault })), ...Object.keys(CHANNELS).map((key) => ({ key, enabled: key !== 'browser' }))],
      skipDuplicates: true,
    });
  }

  async list() {
    await this.ensure();
    const rows = await this.ctx.db.source.findMany({ include: { runs: { orderBy: { startedAt: 'desc' }, take: 5 } } });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const today = dayKey(this.ctx);
    const adapters = ADAPTERS.map((adapter) => {
      const row = byKey.get(adapter.key)!;
      const config = adapter.configSchema.safeParse(row.config);
      return {
        key: adapter.key,
        policy: adapter.policy,
        enabled: row.enabled,
        config: (config.success ? config.data : adapter.configSchema.parse({})) as Record<string, unknown>,
        missingEnv: missingEnv(adapter, this.ctx.config) as string[],
        requestsToday: row.requestDay === today ? row.requestCount : 0,
        lastRunAt: row.lastRunAt,
        runs: row.runs,
      };
    });
    const acknowledged = this.browserAcks(byKey.get('browser'));
    return {
      adapters,
      channels: Object.entries(CHANNELS).map(([key, policy]) => ({ key, policy })),
      browserSites: BROWSER_SITES.map((site) => ({ ...site, acknowledgedAt: acknowledged[site.host] ?? null })),
    };
  }

  async update(key: string, change: { enabled?: boolean | undefined; config?: unknown }): Promise<void> {
    const adapter = adapterByKey(key);
    if (!adapter) throw notFound();
    await this.ensure();
    if (change.enabled) {
      const missing = missingEnv(adapter, this.ctx.config);
      if (missing.length > 0) throw new AppError('SOURCE_NEEDS_KEY', 409, { missing });
    }
    const config = change.config === undefined ? undefined : adapter.configSchema.safeParse(change.config);
    if (config && !config.success) throw new AppError('SOURCE_CONFIG', 400, { fields: config.error.issues.map((issue) => issue.path.join('.')) });
    await this.ctx.db.source.update({ where: { key }, data: { ...(change.enabled === undefined ? {} : { enabled: change.enabled }), ...(config ? { config: config.data as Prisma.InputJsonValue } : {}) } });
    await this.audit.log('owner', 'source.updated', { entity: 'source', id: key }, { enabled: change.enabled ?? null });
  }

  /* ---------- Runs ---------- */

  async due(): Promise<string[]> {
    await this.ensure();
    const rows = await this.ctx.db.source.findMany({ where: { enabled: true } });
    return rows
      .filter((row) => {
        const adapter = adapterByKey(row.key);
        if (!adapter || missingEnv(adapter, this.ctx.config).length > 0) return false;
        return !row.lastRunAt || this.ctx.now().getTime() - row.lastRunAt.getTime() >= adapter.policy.runEveryMinutes * 60_000;
      })
      .map((row) => row.key);
  }

  async run(key: string): Promise<RunResult> {
    const adapter = adapterByKey(key);
    if (!adapter) throw notFound();
    await this.ensure();
    const missing = missingEnv(adapter, this.ctx.config);
    if (missing.length > 0) throw new AppError('SOURCE_NEEDS_KEY', 409, { missing });
    const source = await this.ctx.db.source.findUniqueOrThrow({ where: { key } });
    if (!source.enabled) throw new AppError('SOURCE_DISABLED', 409);
    const now = this.ctx.now();
    /* The row lock makes the check and the start one step, so two runs cannot begin together. */
    const run = await this.ctx.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "key" FROM "Source" WHERE "key" = ${key} FOR UPDATE`;
      if (await tx.sourceRun.findFirst({ where: { sourceKey: key, finishedAt: null, startedAt: { gt: new Date(now.getTime() - RUN_LOCK_MS) } } })) throw new AppError('SOURCE_RUNNING', 409);
      await tx.source.update({ where: { key }, data: { lastRunAt: now } });
      return tx.sourceRun.create({ data: { sourceKey: key, startedAt: now } });
    });

    const result: RunResult = { ok: false, fetched: 0, error: null, created: 0, updated: 0, unchanged: 0, duplicates: 0, rejected: 0, ids: [] };
    try {
      const items = await adapter.fetch({ config: adapter.configSchema.parse(source.config), env: this.ctx.config, request: this.requester(adapter) });
      Object.assign(result, await this.vacancies.ingest(key, items), { ok: true, fetched: items.length });
    } catch (error) {
      result.error = reasonOf(error);
      console.warn(`source ${key}: ${result.error}`);
    }
    const { ok, fetched, created, updated, unchanged, duplicates, error } = result;
    await this.ctx.db.sourceRun.update({ where: { id: run.id }, data: { ok, fetched, created, updated, unchanged, duplicates, error, finishedAt: this.ctx.now() } });
    return result;
  }

  /** Waits for the source's minimum interval and spends its daily budget before every request. */
  private requester(adapter: SourceAdapter): SafeFetch {
    const { maxRequestsPerDay, minIntervalMs } = adapter.policy;
    return async (url, options) => {
      const source = await this.ctx.db.source.findUniqueOrThrow({ where: { key: adapter.key } });
      const wait = source.lastRequestAt ? source.lastRequestAt.getTime() + minIntervalMs - this.ctx.now().getTime() : 0;
      if (wait > MAX_WAIT_MS) throw new AppError('SOURCE_TOO_SOON', 429);
      if (wait > 0) await this.ctx.sleep(wait);
      if (!(await this.spend(adapter.key, maxRequestsPerDay))) throw new AppError('SOURCE_BUDGET_SPENT', 429);
      return this.ctx.fetch(url, options);
    };
  }

  /** One atomic statement, so two parallel runs cannot both take the last request of the day. */
  private async spend(key: string, limit: number): Promise<boolean> {
    const day = dayKey(this.ctx);
    const count = await this.ctx.db.$executeRaw`
      UPDATE "Source"
      SET "requestCount" = CASE WHEN "requestDay" = ${day} THEN "requestCount" + 1 ELSE 1 END, "requestDay" = ${day}, "lastRequestAt" = ${this.ctx.now()}
      WHERE "key" = ${key} AND ("requestDay" IS DISTINCT FROM ${day} OR "requestCount" < ${limit})`;
    return count === 1;
  }

  /* ---------- Browser import ---------- */

  /** The owner states they have read the site's terms; until then its files are refused. */
  async acknowledgeSite(host: string, acknowledged: boolean): Promise<void> {
    if (!BROWSER_SITES.some((site) => site.host === host)) throw notFound();
    await this.ensure();
    const row = await this.ctx.db.source.findUniqueOrThrow({ where: { key: 'browser' } });
    const sites = this.browserAcks(row);
    if (acknowledged) sites[host] = this.ctx.now().toISOString();
    else delete sites[host];
    await this.ctx.db.source.update({ where: { key: 'browser' }, data: { config: { sites }, enabled: Object.keys(sites).length > 0 } });
    await this.audit.log('owner', acknowledged ? 'browser_site.allowed' : 'browser_site.blocked', { entity: 'source', id: host });
  }

  async allowedSites(): Promise<string[]> {
    return Object.keys(this.browserAcks((await this.ctx.db.source.findUnique({ where: { key: 'browser' } })) ?? undefined));
  }

  private browserAcks(row: Source | undefined): Record<string, string> {
    return { ...((row?.config as { sites?: Record<string, string> } | undefined)?.sites ?? {}) };
  }
}
