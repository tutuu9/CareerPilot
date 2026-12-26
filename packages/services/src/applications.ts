import { APPLICATION_STATUSES, buildFunnel, type ApplicationStatus } from '@careerpilot/core';
import { policyOf } from '@careerpilot/sources';
import type { AuditService } from './audit.js';
import { AppError, notFound, type Ctx } from './context.js';
import type { ApplicationInput, ApplicationMove, ApplicationPatch } from './inputs.js';

const RESPONDED: readonly ApplicationStatus[] = ['SCREENING', 'TASK', 'INTERVIEW', 'OFFER', 'ACCEPTED', 'REJECTED'];
const POSITION_STEP = 1000;

export class ApplicationService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
  ) {}

  async board() {
    return this.ctx.db.application.findMany({
      orderBy: [{ position: 'asc' }, { createdAt: 'desc' }],
      include: {
        vacancy: { select: { id: true, score: true, scoreEngine: true, status: true, changedAt: true } },
        interviews: { where: { startsAt: { gt: this.ctx.now() } }, orderBy: { startsAt: 'asc' }, take: 1, select: { id: true, startsAt: true } },
        _count: { select: { reminders: { where: { doneAt: null } }, documents: true } },
      },
    });
  }

  async get(id: string) {
    const application = await this.ctx.db.application.findUnique({
      where: { id },
      include: {
        vacancy: { select: { id: true, title: true, company: true, score: true, scoreEngine: true, sourceKey: true, url: true } },
        events: { orderBy: [{ at: 'desc' }, { id: 'desc' }] },
        reminders: { orderBy: { dueAt: 'asc' } },
        interviews: { orderBy: { startsAt: 'asc' } },
        mails: { orderBy: { receivedAt: 'desc' } },
        documents: { orderBy: { createdAt: 'desc' }, select: { id: true, type: true, locale: true, title: true, createdAt: true } },
      },
    });
    if (!application) throw notFound();
    return application;
  }

  async create(input: ApplicationInput) {
    const { db } = this.ctx;
    const vacancy = input.vacancyId ? await db.vacancy.findUnique({ where: { id: input.vacancyId } }) : null;
    if (input.vacancyId && !vacancy) throw notFound();
    if (vacancy && (await db.application.findFirst({ where: { vacancyId: vacancy.id } }))) throw new AppError('ALREADY_TRACKED', 409);
    const company = input.company || vacancy?.company || '';
    const title = input.title || vacancy?.title || '';
    if (!title || (!company && !vacancy)) throw new AppError('APPLICATION_INCOMPLETE');
    const application = await db.application.create({
      data: {
        ...input,
        company,
        title,
        url: input.url || vacancy?.url || null,
        channel: input.channel || (vacancy ? (vacancy.origin ?? policyOf(vacancy.sourceKey)?.name ?? vacancy.sourceKey) : ''),
        location: input.location || (vacancy?.locations.join(', ').slice(0, 200) ?? ''),
        appliedAt: input.appliedAt ?? (input.status === 'SAVED' ? null : this.ctx.now()),
        position: await this.topPosition(input.status),
        isDemo: vacancy?.isDemo ?? false,
        events: { create: { type: 'CREATED', toStatus: input.status, at: this.ctx.now() } },
      },
    });
    await this.audit.log('owner', 'application.created', { entity: 'application', id: application.id }, { status: input.status });
    return application;
  }

  async update(id: string, patch: ApplicationPatch) {
    const application = await this.ctx.db.application.update({ where: { id }, data: patch }).catch(() => {
      throw notFound();
    });
    await this.audit.log('owner', 'application.updated', { entity: 'application', id }, { fields: Object.keys(patch) });
    return application;
  }

  /** Moves a card. Records in history, sets the application date and closes reminders to follow up. */
  async move(id: string, { status, position, note }: ApplicationMove, at = this.ctx.now()) {
    const { db } = this.ctx;
    const current = await db.application.findUnique({ where: { id } });
    if (!current) throw notFound();
    const changed = current.status !== status;
    const next = position ?? (changed ? await this.topPosition(status) : current.position);
    const appliedAt = current.appliedAt ?? (status === 'SAVED' || status === 'WITHDRAWN' ? null : at);
    const [application] = await db.$transaction([
      db.application.update({ where: { id }, data: { status, position: next, appliedAt } }),
      ...(changed ? [db.applicationEvent.create({ data: { applicationId: id, at, type: 'STATUS', fromStatus: current.status, toStatus: status, note } }), db.reminder.updateMany({ where: { applicationId: id, auto: true, text: 'FOLLOW_UP', doneAt: null }, data: { doneAt: this.ctx.now() } })] : []),
    ]);
    if (changed) await this.audit.log('owner', 'application.moved', { entity: 'application', id }, { from: current.status, to: status });
    return application;
  }

  async addNote(id: string, note: string): Promise<void> {
    await this.ctx.db.applicationEvent.create({ data: { applicationId: id, at: this.ctx.now(), type: 'NOTE', note } }).catch(() => {
      throw notFound();
    });
  }

  async remove(id: string): Promise<void> {
    await this.ctx.db.application.delete({ where: { id } }).catch(() => {
      throw notFound();
    });
    await this.audit.log('owner', 'application.deleted', { entity: 'application', id });
  }

  /** Demo records never count. */
  async analytics() {
    const rows = await this.ctx.db.application.findMany({ where: { isDemo: false }, include: { events: { where: { type: { in: ['STATUS', 'CREATED', 'IMPORTED'] } }, orderBy: { at: 'asc' } } } });
    const funnel = buildFunnel(
      rows.map((row) => ({
        status: row.status,
        history: row.events.flatMap((event) => (event.toStatus ? [event.toStatus] : [])),
        appliedAt: row.appliedAt,
        /* Only a move made here has a real date; imported rows have just the final status. */
        firstResponseAt: row.events.find((event) => event.type === 'STATUS' && event.toStatus !== null && RESPONDED.includes(event.toStatus))?.at ?? null,
        channel: row.channel,
      })),
    );
    const weeks = new Map<string, number>();
    for (const { appliedAt } of rows) {
      if (!appliedAt) continue;
      const monday = new Date(appliedAt);
      monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
      const key = monday.toISOString().slice(0, 10);
      weeks.set(key, (weeks.get(key) ?? 0) + 1);
    }
    const sources = await this.ctx.db.vacancy.groupBy({ by: ['sourceKey'], where: { isDemo: false, duplicateOfId: null }, _count: true, _avg: { score: true } });
    return {
      ...funnel,
      total: rows.length,
      perWeek: [...weeks].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([week, count]) => ({ week, count })),
      sources: sources.map((row) => ({ source: row.sourceKey, vacancies: row._count, averageScore: row._avg.score === null ? null : Math.round(row._avg.score) })).sort((a, b) => b.vacancies - a.vacancies),
    };
  }

  private async topPosition(status: ApplicationStatus): Promise<number> {
    const { _min } = await this.ctx.db.application.aggregate({ where: { status }, _min: { position: true } });
    return (_min.position ?? POSITION_STEP) - POSITION_STEP;
  }
}

export const isStatus = (value: string): value is ApplicationStatus => (APPLICATION_STATUSES as readonly string[]).includes(value);
