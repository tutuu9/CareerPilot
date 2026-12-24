import { safeEqual } from '@careerpilot/core';
import { AppError, MAX_FILE_BYTES, reasonOf, SESSION_MAX_AGE_MS, type Services } from '@careerpilot/services';
import { applyDecorators, Catch, HttpException, Inject, Injectable, SetMetadata, UseInterceptors, type ArgumentsHost, type CanActivate, type ExceptionFilter, type ExecutionContext, type PipeTransform } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';
import type { CookieOptions, Request, Response } from 'express';
import { ZodError, type ZodType } from 'zod';

export const SERVICES = Symbol('SERVICES');
export const InjectServices = () => Inject(SERVICES);

export const SESSION_COOKIE = 'cp_session';
export const cookieOptions = (origin: string): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/', maxAge: SESSION_MAX_AGE_MS });
export const sessionOf = (request: Request): string | undefined => {
  const value: unknown = (request.cookies as Record<string, unknown> | undefined)?.[SESSION_COOKIE];
  return typeof value === 'string' ? value : undefined;
};

const PUBLIC = 'careerpilot:public';
/** Works without a session. Everything else needs one. */
export const Public = () => SetMetadata(PUBLIC, true);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** One guard for every route, so a new controller is closed until someone opens it on purpose. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @InjectServices() private readonly services: Services,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!SAFE_METHODS.has(request.method)) {
      /* Another site can neither set this header nor fake the origin. */
      const trusted = safeEqual(request.headers.origin ?? '', this.services.ctx.config.APP_ORIGIN) && request.headers['x-careerpilot'] === '1';
      if (!trusted) throw new AppError('FORBIDDEN_ORIGIN', 403);
    }
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [context.getHandler(), context.getClass()])) return true;
    if (!(await this.services.auth.isValid(sessionOf(request)))) throw new AppError('UNAUTHENTICATED', 401);
    return true;
  }
}

@Injectable()
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}
  transform(value: unknown): T {
    return this.schema.parse(value ?? {});
  }
}

/** Answers with a code the interface translates. Internal messages stay in the log. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    if (error instanceof AppError) {
      response.status(error.status).json({ code: error.code, details: error.details });
    } else if (error instanceof ZodError) {
      response.status(400).json({ code: 'VALIDATION', details: { fields: error.issues.map((issue) => issue.path.join('.')) } });
    } else if (error instanceof HttpException) {
      const status = error.getStatus();
      response.status(status).json({ code: status === 404 ? 'NOT_FOUND' : status === 413 ? 'FILE_TOO_LARGE' : 'BAD_REQUEST', details: {} });
    } else {
      console.error(`api: ${reasonOf(error)}`);
      response.status(500).json({ code: 'INTERNAL', details: {} });
    }
  }
}

/** One file kept in memory: nothing personal is written to the container's disk. */
export const Upload = () => applyDecorators(UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5, fieldSize: 10_000 } })));

export interface UploadedFileLike {
  originalname: string;
  buffer: Buffer;
}
/** Browsers send UTF-8 names, the multipart parser reads them as Latin-1. */
export const fileName = (file: UploadedFileLike): string => Buffer.from(file.originalname, 'latin1').toString('utf8');

/** Either an uploaded file or one from the private folder. */
export async function fileFrom(services: Services, folder: 'cv' | 'tables', file: UploadedFileLike | undefined, name: string | undefined): Promise<{ name: string; buffer: Buffer }> {
  if (file) return { name: fileName(file), buffer: file.buffer };
  if (name) return { name, buffer: await services.files.read(folder, name) };
  throw new AppError('FILE_MISSING');
}

export function download(response: Response, file: { filename: string; mime: string; body: Buffer | string }): void {
  response
    .set({ 'content-type': file.mime, 'content-disposition': `attachment; filename="${file.filename}"`, 'cache-control': 'no-store' })
    .send(file.body);
}
