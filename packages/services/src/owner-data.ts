import { Prisma } from '@careerpilot/db';
import type { AuditService } from './audit.js';
import type { AuthService } from './auth.js';
import { dayKey, type Ctx } from './context.js';
import type { GoogleService } from './google.js';

/** The owner can take everything out and delete everything. */
export class OwnerDataService {
  constructor(
    private readonly ctx: Ctx,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly google: GoogleService,
  ) {}

  /** All records as JSON. Password hash, sessions and tokens stay out: they are keys, not data. */
  async export(): Promise<{ filename: string; body: string }> {
    const { db } = this.ctx;
    const [profile, facts, cvs, vacancies, scores, applications, reminders, interviews, mails, documents, employers, reports, sources, settings] = await Promise.all([
      db.profile.findMany(),
      db.fact.findMany(),
      db.document.findMany(),
      db.vacancy.findMany(),
      db.matchScore.findMany(),
      db.application.findMany({ include: { events: true } }),
      db.reminder.findMany(),
      db.interview.findMany(),
      db.mailMessage.findMany(),
      db.generatedDocument.findMany(),
      db.employer.findMany({ include: { checks: true } }),
      db.dailyReport.findMany(),
      db.source.findMany(),
      db.setting.findMany(),
    ]);
    await this.audit.log('owner', 'data.exported', {}, { kind: 'all', format: 'json' });
    const body = JSON.stringify({ exportedAt: this.ctx.now(), profile, facts, cvs, vacancies, scores, applications, reminders, interviews, mails, documents, employers, reports, sources, settings }, null, 2);
    return { filename: `careerpilot-data-${dayKey(this.ctx)}.json`, body };
  }

  /** Deletes everything, the account included, and gives back access to Google. */
  async wipe(password: string): Promise<{ googleRevoked: boolean | null }> {
    await this.auth.requirePassword(password);
    const connected = (await this.google.status()).connected;
    const revoked = connected ? (await this.google.disconnect()).revoked : null;
    const tables = await this.ctx.db.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await this.ctx.db.$executeRaw(Prisma.raw(`TRUNCATE ${tables.map(({ tablename }) => `"${tablename}"`).join(', ')} RESTART IDENTITY CASCADE`));
    return { googleRevoked: revoked };
  }
}
