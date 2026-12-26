import type { ZodType } from 'zod';
import type { AiJobType } from './ai.js';

export interface AiRequest<T> {
  task: AiJobType;
  /** fast: scoring and mail. smart: documents and interview preparation. */
  tier: 'fast' | 'smart';
  system: string;
  input: string;
  schema: ZodType<T>;
  /** Lets the model search and read mail, and nothing else. Every other request gets no tools. */
  access?: 'gmail-read';
}

export interface AiResult<T> {
  data: T;
  model: string;
  costUsd: number | null;
  /** Raw answers of the read-only tools, used to verify what the model reports. */
  toolOutput?: string;
}

export interface AiProvider {
  readonly name: string;
  readonly canReadMail: boolean;
  run<T>(request: AiRequest<T>): Promise<AiResult<T>>;
}

/** The account's usage limit is reached: the job goes back to the queue for later. */
export class AiLimitError extends Error {
  constructor(readonly retryAfterMs = 30 * 60_000) {
    super('AI usage limit reached');
    this.name = 'AiLimitError';
  }
}
export class AiProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiProviderError';
  }
}
