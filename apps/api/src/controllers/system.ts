import { AppError, applyRunSchema, generateSchema, type ApplyRun, type GenerateInput, type Services } from '@careerpilot/services';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { download, InjectServices, Public, SESSION_COOKIE, ZodPipe } from '../http.js';

const saveSchema = z.object({ content: z.unknown(), attested: z.array(z.string().max(500)).max(200).default([]) });
const exportSchema = z.object({ format: z.enum(['pdf', 'docx']), clause: z.enum(['true', 'false']).default('false') });

@Controller('documents')
export class DocumentController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  list() {
    return this.services.documents.list();
  }
  @HttpCode(202)
  @Post()
  generate(@Body(new ZodPipe(generateSchema)) body: GenerateInput) {
    return this.services.ai.generate(body);
  }
  @Get(':id')
  get(@Param('id') id: string) {
    return this.services.documents.get(id);
  }
  @Put(':id')
  save(@Param('id') id: string, @Body(new ZodPipe(saveSchema)) body: z.infer<typeof saveSchema>) {
    return this.services.documents.save(id, body);
  }
  @Delete(':id')
  async remove(@Param('id') id: string) {
    await this.services.documents.remove(id);
    return { ok: true };
  }
  @Get(':id/export')
  async export(@Param('id') id: string, @Query(new ZodPipe(exportSchema)) query: z.infer<typeof exportSchema>, @Res() response: Response) {
    download(response, await this.services.documents.export(id, query.format, { clause: query.clause === 'true' }));
  }
}

@Controller('ai')
export class AiController {
  constructor(@InjectServices() private readonly services: Services) {}
  @Get()
  status() {
    return this.services.ai.status();
  }
  @Get('jobs/:id')
  job(@Param('id') id: string) {
    return this.services.ai.job(id);
  }
}

@Controller('apply')
export class ApplyController {
  constructor(@InjectServices() private readonly services: Services) {}
  @Get()
  options() {
    return this.services.apply.options();
  }
  @HttpCode(202)
  @Post()
  request(@Body(new ZodPipe(applyRunSchema)) body: ApplyRun) {
    return this.services.apply.request(body);
  }
}

const connectSchema = z.object({ feature: z.enum(['gmail', 'calendar']) });

@Controller('google')
export class GoogleController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  status() {
    return this.services.google.status();
  }
  @HttpCode(200)
  @Post('connect')
  async connect(@Body(new ZodPipe(connectSchema)) body: z.infer<typeof connectSchema>) {
    return { url: await this.services.google.start(body.feature) };
  }

  /** Google sends the browser here. The result is a fixed code, never text from the address. */
  @Get('callback')
  async callback(@Query('code') code: unknown, @Query('state') state: unknown, @Res() response: Response) {
    let outcome = 'connected';
    try {
      if (typeof code !== 'string' || typeof state !== 'string') throw new AppError('OAUTH_DECLINED');
      await this.services.google.finish(code, state);
    } catch (error) {
      outcome = error instanceof AppError ? error.code : 'GOOGLE_FAILED';
    }
    response.redirect(302, `${this.services.ctx.config.APP_ORIGIN}/settings?google=${encodeURIComponent(outcome)}`);
  }
  @HttpCode(200)
  @Post('disconnect')
  disconnect() {
    return this.services.google.disconnect();
  }
}

const wipeSchema = z.object({ password: z.string().min(1).max(200) });

@Controller()
export class SystemController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Public()
  @Get('health')
  async health() {
    await this.services.ctx.db.$queryRaw`SELECT 1`;
    return { ok: true };
  }
  @Get('dashboard')
  dashboard() {
    return this.services.dashboard.get();
  }
  /** Which integrations are configured. Says yes or no, never shows a value. */
  @Get('settings')
  async settings() {
    const { config } = this.services.ctx;
    const [ai, google, reports, audit] = await Promise.all([this.services.ai.status(), this.services.google.status(), this.services.report.latest(), this.services.audit.list(50)]);
    return { ai, google, reports, audit, telegram: this.services.report.telegramConfigured, reportTime: config.REPORT_TIME, timezone: config.APP_TIMEZONE, mailProvider: config.MAIL_PROVIDER };
  }
  @Get('report/preview')
  async preview() {
    return { content: (await this.services.report.build()).content };
  }
  @HttpCode(200)
  @Post('report/test')
  async testReport() {
    await this.services.report.sendTest();
    return { ok: true };
  }
  @Get('data/export')
  async export(@Res() response: Response) {
    download(response, { mime: 'application/json; charset=utf-8', ...(await this.services.ownerData.export()) });
  }
  @HttpCode(200)
  @Post('data/wipe')
  async wipe(@Body(new ZodPipe(wipeSchema)) body: z.infer<typeof wipeSchema>, @Res({ passthrough: true }) response: Response) {
    const result = await this.services.ownerData.wipe(body.password);
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    return result;
  }
}
