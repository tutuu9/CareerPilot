import type { SafeFetch, SecretBox } from '@careerpilot/core';
import type { Db } from '@careerpilot/db';
import { DateTime } from 'luxon';
import type { Config } from './config.js';

export const TASKS = ['sources.tick', 'source.run', 'inbox', 'embed', 'rescore', 'score', 'mail', 'reminders', 'report', 'cleanup'] as const;
export type TaskName = (typeof TASKS)[number];

export interface Queues {
  /** With a delay, a repeated call starts the wait again. */
  task(name: TaskName, data?: Record<string, unknown>, delayMs?: number): Promise<void>;
  ai(jobId: string, delayMs?: number): Promise<void>;
}

/** Everything a service may touch. Tests replace the clock, the network and the queues. */
export interface Ctx {
  db: Db;
  config: Config;
  box: SecretBox;
  fetch: SafeFetch;
  queues: Queues;
  now(): Date;
  sleep(ms: number): Promise<void>;
}

/** `code` is a key the interface translates; `status` is the HTTP answer. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    readonly status = 400,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'AppError';
  }
}
export const notFound = () => new AppError('NOT_FOUND', 404);

export const localTime = (ctx: Pick<Ctx, 'config'>, date: Date) => DateTime.fromJSDate(date, { zone: ctx.config.APP_TIMEZONE });
export const dayKey = (ctx: Pick<Ctx, 'config' | 'now'>, date = ctx.now()): string => localTime(ctx, date).toFormat('yyyy-MM-dd');
export const startOfDay = (ctx: Pick<Ctx, 'config' | 'now'>): Date => localTime(ctx, ctx.now()).startOf('day').toJSDate();

/** Short reason for logs and run history, without URLs that may carry keys. */
export function reasonOf(error: unknown): string {
  if (error instanceof AppError) return error.code;
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return text.replace(/https?:\/\/\S+/g, '[url]').split('\n')[0]!.slice(0, 300);
}
