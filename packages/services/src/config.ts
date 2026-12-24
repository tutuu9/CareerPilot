import { IANAZone } from 'luxon';
import { z } from 'zod';

const list = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values);

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ENCRYPTION_KEY: z.string().refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes in base64, run `pnpm run setup`'),
  APP_ORIGIN: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  APP_TIMEZONE: z.string().default('Europe/Warsaw').refine((zone) => IANAZone.isValidZone(zone), 'unknown time zone'),
  AI_PROVIDER: list(['claude-cli', 'anthropic-api']).default('claude-cli'),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL_FAST: z.string().default('haiku'),
  AI_MODEL_SMART: z.string().default('opus'),
  AI_DAILY_JOBS: z.coerce.number().int().min(0).max(1000).default(60),
  AI_BATCH_SIZE: z.coerce.number().int().min(1).max(10).default(5),
  AI_MIN_RULE_SCORE: z.coerce.number().int().min(0).max(100).default(45),
  CLAUDE_BIN: z.string().optional(),
  EMBEDDINGS_ENABLED: list(['true', 'false']).default('true').transform((value) => value === 'true'),
  EMBEDDINGS_CACHE: z.string().optional(),
  ADZUNA_APP_ID: z.string().optional(),
  ADZUNA_APP_KEY: z.string().optional(),
  JOOBLE_API_KEY: z.string().optional(),
  JOOBLE_HOST: z.string().optional(),
  MAIL_PROVIDER: list(['off', 'claude-cli', 'google-oauth']).default('off'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  REPORT_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('08:30'),
  PRIVATE_DIR: z.string().default('private'),
});
export type Config = z.infer<typeof schema>;

/** Compose passes unset variables as empty strings, so those count as missing. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim())));
  if (parsed.success) return parsed.data;
  /* Names and reasons only: a rejected value may be a secret. */
  throw new Error(`Wrong configuration: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
}
