import { factInputSchema, profilePreferencesSchema, type FactInput, type ProfilePreferences } from '@careerpilot/core';
import type { Services } from '@careerpilot/services';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UploadedFile } from '@nestjs/common';
import { z } from 'zod';
import { fileFrom, InjectServices, Upload, ZodPipe, type UploadedFileLike } from '../http.js';

const idsSchema = z.object({ ids: z.array(z.string().max(60)).min(1).max(500) });
const importSchema = z.object({ name: z.string().max(300).optional(), useAi: z.preprocess((value) => value === true || value === 'true', z.boolean()) });

@Controller('profile')
export class ProfileController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Get()
  async get() {
    const [preferences, facts, documents, files] = await Promise.all([this.services.profile.preferences(), this.services.profile.facts(), this.services.profile.documents(), this.services.files.list('cv')]);
    return { preferences, facts, documents, files };
  }

  @Put()
  update(@Body(new ZodPipe(profilePreferencesSchema)) body: ProfilePreferences) {
    return this.services.profile.updatePreferences(body);
  }

  @Post('facts')
  add(@Body(new ZodPipe(factInputSchema)) body: FactInput) {
    return this.services.profile.addFact(body);
  }

  @HttpCode(200)
  @Post('facts/confirm')
  async confirm(@Body(new ZodPipe(idsSchema)) { ids }: z.infer<typeof idsSchema>) {
    return { count: await this.services.profile.confirmFacts(ids) };
  }

  @HttpCode(200)
  @Post('facts/delete')
  async remove(@Body(new ZodPipe(idsSchema)) { ids }: z.infer<typeof idsSchema>) {
    return { count: await this.services.profile.deleteFacts(ids) };
  }

  @Put('facts/:id')
  edit(@Param('id') id: string, @Body(new ZodPipe(factInputSchema)) body: FactInput) {
    return this.services.profile.updateFact(id, body);
  }

  /** Reads a CV. The AI step is separate, because it sends the text to Anthropic. */
  @Upload()
  @Post('cv')
  async importCv(@UploadedFile() file: UploadedFileLike | undefined, @Body(new ZodPipe(importSchema)) body: z.infer<typeof importSchema>) {
    const source = await fileFrom(this.services, 'cv', file, body.name);
    const result = await this.services.profile.importCv(source.name, source.buffer);
    const job = body.useAi ? await this.services.ai.enqueue('CV_PARSE', { documentId: result.documentId }) : null;
    return { ...result, jobId: job?.jobId ?? null };
  }

  @Delete('cv/:id')
  async removeCv(@Param('id') id: string) {
    await this.services.profile.deleteDocument(id);
    return { ok: true };
  }
}
