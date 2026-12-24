import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer } from '@testcontainers/redis';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}

/** One PostgreSQL and one Redis for the run. The migrated database is a template each test file copies. */
export default async function setup(project: TestProject) {
  const [postgres, redis] = await Promise.all([
    new PostgreSqlContainer('pgvector/pgvector:pg18').withDatabase('template_app').withTmpFs({ '/var/lib/postgresql': 'rw' }).withCommand(['postgres', '-c', 'fsync=off', '-c', 'max_connections=300']).start(),
    new RedisContainer('redis:8-alpine').start(),
  ]);
  const databaseUrl = postgres.getConnectionUri();
  const db = fileURLToPath(new URL('../packages/db', import.meta.url));
  execFileSync(process.execPath, [fileURLToPath(new URL('../packages/db/node_modules/prisma/build/index.js', import.meta.url)), 'migrate', 'deploy'], { cwd: db, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: 'pipe' });
  project.provide('databaseUrl', databaseUrl);
  project.provide('redisUrl', redis.getConnectionUrl());
  return async () => {
    await Promise.all([postgres.stop(), redis.stop()]);
  };
}
