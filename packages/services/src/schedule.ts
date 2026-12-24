import ical, { ICalCalendarMethod } from 'ical-generator';
import type { Interview } from '@careerpilot/db';
import type { ApplicationService } from './applications.js';
import type { AuditService } from './audit.js';
import { notFound, type Ctx } from './context.js';
import type { InterviewInput, ReminderInput } from './inputs.js';

const DAY = 86_400_000;
export const FOLLOW_UP_DAYS = 7;
const EARLY = ['SAVED', 'APPLIED', 'SCREENING', 'TASK'];

/** Automatic reminders store a key in `text`; the interface and the report translate it. */
export class ScheduleService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly applications: ApplicationService,
  ) {}

  /* ---------- Reminders ---------- */

  async reminders(includeDone = false) {
    return this.ctx.db.reminder.findMany({
      where: includeDone ? {} : { doneAt: null },
      orderBy: { dueAt: 'asc' },
      take: 300,
      include: { application: { select: { id: true, company: true, title: true, isDemo: true } } },
    });
  }

  async addReminder(input: ReminderInput) {
    const reminder = await this.ctx.db.reminder.create({ data: input });
    await this.audit.log('owner', 'reminder.created', { entity: 'reminder', id: reminder.id });
    return reminder;
  }

  async setReminder(id: string, change: { done?: boolean | undefined; dueAt?: Date | undefined }): Promise<void> {
    await this.ctx.db.reminder
      .update({ where: { id }, data: { ...(change.done === undefined ? {} : { doneAt: change.done ? this.ctx.now() : null }), ...(change.dueAt ? { dueAt: change.dueAt } : {}) } })
      .catch(() => {
        throw notFound();
      });
  }

  async removeReminder(id: string): Promise<void> {
    await this.ctx.db.reminder.deleteMany({ where: { id } });
  }

  /** Suggests following up after a week of silence and preparing the day before an interview. Imported history is left alone: one table would bring hundreds of reminders. */
  async createDueReminders(): Promise<number> {
    const { db } = this.ctx;
    const now = this.ctx.now();
    const silent = await db.application.findMany({
      where: { status: 'APPLIED', isDemo: false, importKey: null, appliedAt: { lt: new Date(now.getTime() - FOLLOW_UP_DAYS * DAY), gt: new Date(now.getTime() - 45 * DAY) }, reminders: { none: { auto: true, text: 'FOLLOW_UP' } } },
      select: { id: true },
    });
    const soon = await db.interview.findMany({
      where: { startsAt: { gt: now, lt: new Date(now.getTime() + DAY) }, application: { isDemo: false, reminders: { none: { auto: true, text: 'INTERVIEW_SOON', createdAt: { gt: new Date(now.getTime() - DAY) } } } } },
      select: { applicationId: true, startsAt: true },
    });
    const { count } = await db.reminder.createMany({
      data: [
        ...silent.map(({ id }) => ({ applicationId: id, dueAt: now, text: 'FOLLOW_UP', auto: true, createdAt: now })),
        ...soon.map(({ applicationId }) => ({ applicationId, dueAt: now, text: 'INTERVIEW_SOON', auto: true, createdAt: now })),
      ],
    });
    return count;
  }

  /* ---------- Interviews ---------- */

  async interviews(from?: Date, to?: Date) {
    return this.ctx.db.interview.findMany({
      where: { startsAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } },
      orderBy: { startsAt: 'asc' },
      take: 500,
      include: { application: { select: { id: true, company: true, title: true, url: true, isDemo: true, vacancyId: true } } },
    });
  }

  async interview(id: string) {
    const interview = await this.ctx.db.interview.findUnique({ where: { id }, include: { application: true } });
    if (!interview) throw notFound();
    return interview;
  }

  async addInterview(input: InterviewInput) {
    const application = await this.ctx.db.application.findUnique({ where: { id: input.applicationId } });
    if (!application) throw notFound();
    const interview = await this.ctx.db.interview.create({ data: { ...input, timezone: this.ctx.config.APP_TIMEZONE } });
    if (EARLY.includes(application.status)) await this.applications.move(application.id, { status: 'INTERVIEW', note: '' });
    await this.audit.log('owner', 'interview.created', { entity: 'interview', id: interview.id });
    return interview;
  }

  async updateInterview(id: string, input: InterviewInput) {
    const { applicationId: _fixed, ...data } = input;
    const interview = await this.ctx.db.interview.update({ where: { id }, data }).catch(() => {
      throw notFound();
    });
    await this.audit.log('owner', 'interview.updated', { entity: 'interview', id });
    return interview;
  }

  async removeInterview(id: string): Promise<void> {
    await this.ctx.db.interview.deleteMany({ where: { id } });
    await this.audit.log('owner', 'interview.deleted', { entity: 'interview', id });
  }

  /** An .ics file for any calendar program. Works without a Google account. */
  async ics(id?: string): Promise<string> {
    const interviews = id ? [await this.interview(id)] : await this.interviews(new Date(this.ctx.now().getTime() - 30 * DAY));
    const calendar = ical({ name: 'CareerPilot', prodId: { company: 'CareerPilot', product: 'Interviews' }, method: ICalCalendarMethod.PUBLISH });
    for (const interview of interviews) calendar.createEvent({ id: `${interview.id}@careerpilot.local`, stamp: interview.updatedAt, start: interview.startsAt, end: interview.endsAt, ...describeInterview(interview, interview.application) });
    return calendar.toString();
  }
}

export function describeInterview(interview: Pick<Interview, 'location' | 'notes' | 'format'>, application: { company: string; title: string; url: string | null }) {
  return {
    summary: `${application.company}: ${application.title}`,
    location: interview.location,
    description: [interview.format, application.url, interview.notes].filter(Boolean).join('\n'),
  };
}
