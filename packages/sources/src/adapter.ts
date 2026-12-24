import type { RawVacancyInput, SafeFetchOptions, SafeResponse } from '@careerpilot/core';
import type { ZodType } from 'zod';

export type AccessKind = 'api' | 'rss' | 'email' | 'manual' | 'browser';

/** What the source allows. Shown in the interface next to its vacancies. */
export interface SourcePolicy {
  name: string;
  homepage: string;
  termsUrl: string | null;
  /** When a person or the author last read the terms, ISO date. */
  termsCheckedAt: string | null;
  access: AccessKind;
  maxRequestsPerDay: number;
  minIntervalMs: number;
  /** How often a scheduled run may start. */
  runEveryMinutes: number;
  attribution: string;
  notes: string;
}

export interface SourceEnv {
  ADZUNA_APP_ID?: string | undefined;
  ADZUNA_APP_KEY?: string | undefined;
  JOOBLE_API_KEY?: string | undefined;
  JOOBLE_HOST?: string | undefined;
}

export interface FetchContext<C> {
  config: C;
  env: SourceEnv;
  /** The only way out to the network: it spends the source's request budget first. */
  request(url: string, options?: SafeFetchOptions): Promise<SafeResponse>;
}

export interface SourceAdapter<C = unknown> {
  key: string;
  policy: SourcePolicy;
  configSchema: ZodType<C>;
  enabledByDefault: boolean;
  requiredEnv: ReadonlyArray<keyof SourceEnv>;
  fetch(context: FetchContext<C>): Promise<RawVacancyInput[]>;
}

export class SourceFormatError extends Error {
  constructor(source: string, detail: string) {
    super(`${source} answered in an unexpected format: ${detail}`);
    this.name = 'SourceFormatError';
  }
}

export function parseJson(source: string, text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new SourceFormatError(source, 'not JSON');
  }
}
