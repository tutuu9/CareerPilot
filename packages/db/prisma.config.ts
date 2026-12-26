import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  /* `generate` runs without a database, so the variable may be missing there. */
  datasource: { url: process.env['DATABASE_URL'] ?? 'postgresql://unset' },
});
