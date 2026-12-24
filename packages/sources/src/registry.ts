import { adzuna } from './adzuna.js';
import type { AccessKind, SourceAdapter, SourceEnv, SourcePolicy } from './adapter.js';
import { arbeitnow } from './arbeitnow.js';
import { jooble } from './jooble.js';
import { remoteok } from './remoteok.js';
import { remotive } from './remotive.js';
import { rss } from './rss.js';

/** Adapters the worker runs on a schedule. */
export const ADAPTERS = [remotive, remoteok, arbeitnow, adzuna, jooble, rss] as unknown as readonly SourceAdapter[];
export const adapterByKey = (key: string): SourceAdapter | undefined => ADAPTERS.find((adapter) => adapter.key === key);

const channel = (name: string, access: AccessKind, notes: string): SourcePolicy => ({
  name,
  homepage: '',
  termsUrl: null,
  termsCheckedAt: null,
  access,
  maxRequestsPerDay: access === 'manual' ? 100 : 0,
  minIntervalMs: 0,
  runEveryMinutes: 0,
  attribution: name,
  notes,
});

/** Channels without an adapter: vacancies arrive through the owner. */
export const CHANNELS: Record<string, SourcePolicy> = {
  manual: channel('Manual import', 'manual', 'One request for a link you paste. If the site refuses, paste the text.'),
  gmail: channel('Job alert mails', 'email', 'Mails you subscribed to yourself, read from your own mailbox.'),
  browser: channel('Browser import', 'browser', 'Pages you opened yourself. Started by hand only.'),
  demo: channel('DEMO', 'manual', 'Invented vacancies for trying the interface.'),
};

export const policyOf = (key: string): SourcePolicy | undefined => adapterByKey(key)?.policy ?? CHANNELS[key];

export const missingEnv = (adapter: SourceAdapter, env: SourceEnv): string[] => adapter.requiredEnv.filter((name) => !env[name]);

/**
 * Sites the browser import may be allowed for, after the owner has read their terms.
 * LinkedIn is left out on purpose: its user agreement forbids automated access.
 */
export const BROWSER_SITES = [
  { host: 'pracuj.pl', name: 'Pracuj.pl', termsUrl: 'https://www.pracuj.pl', note: 'robots.txt (24.12.2026) disallows ClaudeBot. The terms could not be opened automatically.' },
  { host: 'justjoin.it', name: 'JustJoin.it', termsUrl: 'https://justjoin.it', note: 'robots.txt (24.12.2026) disallows /api/. The terms could not be opened automatically.' },
  { host: 'nofluffjobs.com', name: 'No Fluff Jobs', termsUrl: 'https://nofluffjobs.com', note: 'The rules have not been checked.' },
  { host: 'olx.pl', name: 'OLX', termsUrl: 'https://www.olx.pl', note: 'robots.txt (24.12.2026) disallows search query addresses (?q=).' },
] as const;
