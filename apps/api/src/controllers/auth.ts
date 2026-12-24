import { LOCALES } from '@careerpilot/core';
import type { Services } from '@careerpilot/services';
import { Body, Controller, Get, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { cookieOptions, InjectServices, Public, SESSION_COOKIE, sessionOf, ZodPipe } from '../http.js';

const password = z.string().min(1).max(200);
const setupSchema = z.object({ password, locale: z.enum(LOCALES), starter: z.boolean().default(false) });
const loginSchema = z.object({ password });
const changeSchema = z.object({ current: password, next: password });
const localeSchema = z.object({ locale: z.enum(LOCALES) });

@Controller('auth')
export class AuthController {
  constructor(@InjectServices() private readonly services: Services) {}

  @Public()
  @Get('state')
  state(@Req() request: Request) {
    return this.services.auth.state(sessionOf(request));
  }

  @Public()
  @Post('setup')
  async setup(@Body(new ZodPipe(setupSchema)) body: z.infer<typeof setupSchema>, @Res({ passthrough: true }) response: Response) {
    this.open(response, await this.services.auth.setup(body.password, body.locale, body.starter));
    return { ok: true };
  }

  @Public()
  @HttpCode(200)
  @Post('login')
  async login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Res({ passthrough: true }) response: Response) {
    this.open(response, await this.services.auth.login(body.password));
    return { ok: true };
  }

  @HttpCode(200)
  @Post('logout')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.services.auth.logout(sessionOf(request));
    response.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @HttpCode(200)
  @Post('password')
  async change(@Body(new ZodPipe(changeSchema)) body: z.infer<typeof changeSchema>, @Res({ passthrough: true }) response: Response) {
    this.open(response, await this.services.auth.changePassword(body.current, body.next));
    return { ok: true };
  }

  @Put('locale')
  async locale(@Body(new ZodPipe(localeSchema)) body: z.infer<typeof localeSchema>) {
    await this.services.auth.setLocale(body.locale);
    return { ok: true };
  }

  private open(response: Response, token: string): void {
    response.cookie(SESSION_COOKIE, token, cookieOptions(this.services.ctx.config.APP_ORIGIN));
  }
}
