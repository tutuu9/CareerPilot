import { safeFetch, SecretBox } from '@careerpilot/core';
import { createDb } from '@careerpilot/db';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Config } from './config.js';
import type { Ctx, Queues } from './context.js';

/** The real clock, network and database. */
export function createContext(config: Config, queues: Queues): Ctx {
  return {
    config,
    queues,
    db: createDb(config.DATABASE_URL),
    box: new SecretBox(config.ENCRYPTION_KEY),
    fetch: safeFetch,
    now: () => new Date(),
    sleep: async (ms) => {
      await sleep(ms);
    },
  };
}
