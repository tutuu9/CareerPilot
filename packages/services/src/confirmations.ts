import { safeEqual, sha256 } from '@careerpilot/core';
import type { Confirmation, Prisma } from '@careerpilot/db';
import type { AuditService } from './audit.js';
import { AppError, notFound, reasonOf, type Ctx } from './context.js';
import type { CalendarEvent, GoogleService } from './google.js';
import { describeInterview, type ScheduleService } from './schedule.js';

const VALID_MINUTES = 15;
const CALENDAR_INSERT = 'google.calendar.insert';

interface CalendarPayload {
  interviewId: string;
  event: CalendarEvent;
}

const hashOf = (action: string, payload: unknown) => sha256(`${action}|${JSON.stringify(payload)}`);

/**
 * The only path to a change outside CareerPilot. The owner sees the exact content,
 * and the hash they send back must match it. Each confirmation works once.
 */
export class ConfirmationService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly google: GoogleService,
    private readonly schedule: ScheduleService,
  ) {}

  async proposeCalendarEvent(interviewId: string): Promise<Confirmation> {
    if (!(await this.google.status()).calendar) throw new AppError('GOOGLE_NOT_CONNECTED', 409, { feature: 'calendar' });
    const interview = await this.schedule.interview(interviewId);
    if (interview.googleEventId) throw new AppError('ALREADY_IN_CALENDAR', 409);
    const at = (date: Date) => ({ dateTime: date.toISOString(), timeZone: interview.timezone });
    const payload: CalendarPayload = { interviewId, event: { ...describeInterview(interview, interview.application), start: at(interview.startsAt), end: at(interview.endsAt) } };
    const now = this.ctx.now();
    const confirmation = await this.ctx.db.confirmation.create({
      data: { action: CALENDAR_INSERT, payload: payload as unknown as Prisma.InputJsonValue, payloadHash: hashOf(CALENDAR_INSERT, payload), createdAt: now, expiresAt: new Date(now.getTime() + VALID_MINUTES * 60_000) },
    });
    await this.audit.log('owner', 'confirmation.proposed', { entity: 'confirmation', id: confirmation.id }, { action: CALENDAR_INSERT });
    return confirmation;
  }

  async execute(id: string, payloadHash: string): Promise<Confirmation> {
    const { db } = this.ctx;
    const confirmation = await db.confirmation.findUnique({ where: { id } });
    if (!confirmation) throw notFound();
    if (!safeEqual(confirmation.payloadHash, payloadHash)) throw new AppError('CONFIRMATION_CHANGED', 409);
    if (confirmation.expiresAt < this.ctx.now()) throw new AppError('CONFIRMATION_EXPIRED', 409);
    /* Claimed before the call: a double click finds nothing left to run. */
    const { count } = await db.confirmation.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'EXECUTED', executedAt: this.ctx.now() } });
    if (count !== 1) throw new AppError('CONFIRMATION_USED', 409);
    const payload = confirmation.payload as unknown as CalendarPayload;
    try {
      const eventId = await this.google.insertEvent(`cp${sha256(confirmation.id).slice(0, 40)}`, payload.event);
      await db.interview.updateMany({ where: { id: payload.interviewId }, data: { googleEventId: eventId } });
      await this.audit.log('owner', 'confirmation.executed', { entity: 'confirmation', id }, { action: confirmation.action });
      return await db.confirmation.update({ where: { id }, data: { result: { eventId } } });
    } catch (error) {
      await db.confirmation.update({ where: { id }, data: { status: 'FAILED', result: { error: reasonOf(error) } } });
      await this.audit.log('owner', 'confirmation.failed', { entity: 'confirmation', id }, { action: confirmation.action });
      throw error instanceof AppError ? error : new AppError('GOOGLE_FAILED', 502);
    }
  }

  async cancel(id: string): Promise<void> {
    await this.ctx.db.confirmation.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    await this.audit.log('owner', 'confirmation.cancelled', { entity: 'confirmation', id });
  }
}
