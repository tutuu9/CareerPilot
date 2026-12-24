import { employerCheckSchema, manualImportSchema, vacancyFilterSchema, type EmployerCheckInput, type ManualImport, type Services, type VacancyFilter } from '@careerpilot/services';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { InjectServices, ZodPipe } from '../http.js';

const hiddenSchema = z.object({ hidden: z.boolean() });
const resolveSchema = z.object({ same: z.boolean() });

@Controller('vacancies')
export class VacancyController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  list(@Query(new ZodPipe(vacancyFilterSchema)) filter: VacancyFilter) {
    return this.services.vacancies.list(filter);
  }

  @Post('import')
  importOne(@Body(new ZodPipe(manualImportSchema)) body: ManualImport) {
    return this.services.vacancies.importManually(body);
  }

  @Get('duplicates')
  duplicates() {
    return this.services.vacancies.duplicateCandidates();
  }

  @HttpCode(200)
  @Post('duplicates/:id')
  async resolve(@Param('id') id: string, @Body(new ZodPipe(resolveSchema)) body: z.infer<typeof resolveSchema>) {
    await this.services.vacancies.resolveDuplicate(id, body.same);
    return { ok: true };
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.services.vacancies.get(id, { markViewed: true });
  }

  @Put(':id/hidden')
  async hide(@Param('id') id: string, @Body(new ZodPipe(hiddenSchema)) body: z.infer<typeof hiddenSchema>) {
    await this.services.vacancies.setHidden(id, body.hidden);
    return { ok: true };
  }

  @HttpCode(200)
  @Post(':id/unlink')
  async unlink(@Param('id') id: string) {
    await this.services.vacancies.unlink(id);
    return { ok: true };
  }

  @HttpCode(202)
  @Post(':id/score')
  score(@Param('id') id: string) {
    return this.services.ai.scoreOne(id);
  }
}

@Controller('employers')
export class EmployerController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  async find(@Query('name') name = '') {
    return { employer: await this.services.employers.find(String(name).slice(0, 200)) };
  }

  @HttpCode(200)
  @Post('check')
  check(@Body(new ZodPipe(employerCheckSchema)) body: EmployerCheckInput) {
    return this.services.employers.check(body);
  }
}

const updateSchema = z.object({ enabled: z.boolean().optional(), config: z.record(z.string(), z.unknown()).optional() });
const ackSchema = z.object({ acknowledged: z.boolean() });

@Controller('sources')
export class SourceController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  async list() {
    const [sources, inbox] = await Promise.all([this.services.sources.list(), this.services.inbox.history()]);
    return { ...sources, inbox };
  }

  @Put('browser/:host')
  async acknowledge(@Param('host') host: string, @Body(new ZodPipe(ackSchema)) body: z.infer<typeof ackSchema>) {
    await this.services.sources.acknowledgeSite(host, body.acknowledged);
    return { ok: true };
  }

  @Put(':key')
  async update(@Param('key') key: string, @Body(new ZodPipe(updateSchema)) body: z.infer<typeof updateSchema>) {
    await this.services.sources.update(key, body);
    return { ok: true };
  }

  /** The worker does the run; it may wait for the source's minimum interval. */
  @HttpCode(202)
  @Post(':key/run')
  async run(@Param('key') key: string) {
    await this.services.ctx.queues.task('source.run', { key });
    return { ok: true };
  }
}
