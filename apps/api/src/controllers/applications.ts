import { APPLICATION_STATUSES, IMPORT_FIELDS } from '@careerpilot/core';
import { applicationInputSchema, applicationMoveSchema, applicationPatchSchema, interviewInputSchema, reminderInputSchema, type ApplicationInput, type ApplicationMove, type ApplicationPatch, type InterviewInput, type ReminderInput, type Services } from '@careerpilot/services';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res, UploadedFile } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { download, fileFrom, InjectServices, Upload, ZodPipe, type UploadedFileLike } from '../http.js';

const noteSchema = z.object({ note: z.string().trim().min(1).max(2000) });
const mappingSchema = z.partialRecord(z.enum(IMPORT_FIELDS), z.number().int().min(0).max(100));
/** Multipart fields are strings, so the mapping arrives as JSON text. */
const tableSchema = z.object({
  name: z.string().max(300).optional(),
  mapping: z
    .string()
    .max(2000)
    .optional()
    .transform((value, context) => {
      if (!value) return undefined;
      try {
        return mappingSchema.parse(JSON.parse(value));
      } catch {
        context.addIssue({ code: 'custom', message: 'not a mapping' });
        return z.NEVER;
      }
    }),
});
const exportSchema = z.object({ kind: z.enum(['applications', 'vacancies']), format: z.enum(['csv', 'xlsx']) });

@Controller('applications')
export class ApplicationController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  board() {
    return this.services.applications.board();
  }

  @Post()
  create(@Body(new ZodPipe(applicationInputSchema)) body: ApplicationInput) {
    return this.services.applications.create(body);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.services.applications.get(id);
  }

  @Put(':id')
  update(@Param('id') id: string, @Body(new ZodPipe(applicationPatchSchema)) body: ApplicationPatch) {
    return this.services.applications.update(id, body);
  }

  @HttpCode(200)
  @Post(':id/move')
  move(@Param('id') id: string, @Body(new ZodPipe(applicationMoveSchema)) body: ApplicationMove) {
    return this.services.applications.move(id, body);
  }

  @Post(':id/notes')
  async note(@Param('id') id: string, @Body(new ZodPipe(noteSchema)) body: z.infer<typeof noteSchema>) {
    await this.services.applications.addNote(id, body.note);
    return { ok: true };
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.services.applications.remove(id);
    return { ok: true };
  }
}

@Controller('tables')
export class TableController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get('files')
  files() {
    return this.services.files.list('tables');
  }

  @Upload()
  @HttpCode(200)
  @Post('preview')
  async preview(@UploadedFile() file: UploadedFileLike | undefined, @Body(new ZodPipe(tableSchema)) body: z.infer<typeof tableSchema>) {
    const { buffer } = await fileFrom(this.services, 'tables', file, body.name);
    return this.services.tables.preview(buffer, body.mapping);
  }

  @Upload()
  @HttpCode(200)
  @Post('import')
  async commit(@UploadedFile() file: UploadedFileLike | undefined, @Body(new ZodPipe(tableSchema)) body: z.infer<typeof tableSchema>) {
    const { buffer } = await fileFrom(this.services, 'tables', file, body.name);
    return this.services.tables.commit(buffer, body.mapping ?? {});
  }

  @Get('export')
  async export(@Query(new ZodPipe(exportSchema)) query: z.infer<typeof exportSchema>, @Res() response: Response) {
    download(response, await this.services.tables.export(query.kind, query.format));
  }
}

@Controller('analytics')
export class AnalyticsController {
  constructor(@InjectServices() private readonly services: Services) {}
  @Get()
  get() {
    return this.services.applications.analytics();
  }
}

const reminderPatchSchema = z.object({ done: z.boolean().optional(), dueAt: z.coerce.date().optional() });

@Controller('reminders')
export class ReminderController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  list() {
    return this.services.schedule.reminders();
  }
  @Post()
  add(@Body(new ZodPipe(reminderInputSchema)) body: ReminderInput) {
    return this.services.schedule.addReminder(body);
  }
  @Put(':id')
  async update(@Param('id') id: string, @Body(new ZodPipe(reminderPatchSchema)) body: z.infer<typeof reminderPatchSchema>) {
    await this.services.schedule.setReminder(id, body);
    return { ok: true };
  }
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.services.schedule.removeReminder(id);
    return { ok: true };
  }
}

const rangeSchema = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

@Controller('interviews')
export class InterviewController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  list(@Query(new ZodPipe(rangeSchema)) { from, to }: z.infer<typeof rangeSchema>) {
    return this.services.schedule.interviews(from, to);
  }
  @Get('calendar.ics')
  async calendar(@Res() response: Response) {
    download(response, { filename: 'careerpilot.ics', mime: 'text/calendar; charset=utf-8', body: await this.services.schedule.ics() });
  }
  @Get(':id/event.ics')
  async event(@Param('id') id: string, @Res() response: Response) {
    download(response, { filename: 'interview.ics', mime: 'text/calendar; charset=utf-8', body: await this.services.schedule.ics(id) });
  }
  @Post()
  add(@Body(new ZodPipe(interviewInputSchema)) body: InterviewInput) {
    return this.services.schedule.addInterview(body);
  }
  @Put(':id')
  update(@Param('id') id: string, @Body(new ZodPipe(interviewInputSchema)) body: InterviewInput) {
    return this.services.schedule.updateInterview(id, body);
  }
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.services.schedule.removeInterview(id);
    return { ok: true };
  }

  /** Prepares the event for review. Nothing reaches Google until it is confirmed. */
  @Post(':id/google')
  propose(@Param('id') id: string) {
    return this.services.confirmations.proposeCalendarEvent(id);
  }
}

const confirmSchema = z.object({ payloadHash: z.string().length(64) });

@Controller('confirmations')
export class ConfirmationController {
  constructor(@InjectServices() private readonly services: Services) {}

  @HttpCode(200)
  @Post(':id/execute')
  execute(@Param('id') id: string, @Body(new ZodPipe(confirmSchema)) body: z.infer<typeof confirmSchema>) {
    return this.services.confirmations.execute(id, body.payloadHash);
  }
  @HttpCode(200)
  @Post(':id/cancel')
  async cancel(@Param('id') id: string) {
    await this.services.confirmations.cancel(id);
    return { ok: true };
  }
}

const acceptSchema = z.object({ applicationId: z.string(), status: z.enum(APPLICATION_STATUSES).nullable() });

@Controller('mail')
export class MailController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  async list() {
    const [messages, lastSync] = await Promise.all([this.services.mail.list(), this.services.mail.lastSync()]);
    return { messages, lastSync, provider: this.services.ctx.config.MAIL_PROVIDER };
  }
  @HttpCode(202)
  @Post('sync')
  sync() {
    return this.services.ai.syncMail();
  }
  @HttpCode(200)
  @Post(':id/accept')
  async accept(@Param('id') id: string, @Body(new ZodPipe(acceptSchema)) body: z.infer<typeof acceptSchema>) {
    await this.services.mail.accept(id, body);
    return { ok: true };
  }
  @HttpCode(200)
  @Post(':id/dismiss')
  async dismiss(@Param('id') id: string) {
    await this.services.mail.dismiss(id);
    return { ok: true };
  }
}
