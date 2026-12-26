import { AiService } from './ai.js';
import { ApplyService } from './apply.js';
import { ApplicationService } from './applications.js';
import { AuditService } from './audit.js';
import { AuthService } from './auth.js';
import { ConfirmationService } from './confirmations.js';
import type { Ctx, TaskName } from './context.js';
import { DashboardService } from './dashboard.js';
import { DocumentService } from './documents.js';
import { EmbeddingService, type Embedder } from './embeddings.js';
import { EmployerService } from './employers.js';
import { PrivateFiles } from './files.js';
import { GoogleService } from './google.js';
import { InboxService } from './inbox.js';
import { MailService } from './mail.js';
import { OutreachService } from './outreach.js';
import { OwnerDataService } from './owner-data.js';
import { ProfileService } from './profile.js';
import { ReportService } from './report.js';
import { ScheduleService } from './schedule.js';
import { SourceService } from './sources.js';
import { TableService } from './tables.js';
import { VacancyService } from './vacancies.js';

export function createServices(ctx: Ctx) {
  const audit = new AuditService(ctx);
  const auth = new AuthService(ctx, audit);
  const files = new PrivateFiles(ctx);
  const profile = new ProfileService(ctx, audit);
  const vacancies = new VacancyService(ctx, audit, profile);
  const sources = new SourceService(ctx, audit, vacancies);
  const applications = new ApplicationService(ctx, audit);
  const schedule = new ScheduleService(ctx, audit, applications);
  const google = new GoogleService(ctx, audit);
  const ai = new AiService(ctx, audit);
  const outreach = new OutreachService(ctx, audit, applications, vacancies, sources);
  return {
    ctx,
    audit,
    auth,
    files,
    profile,
    vacancies,
    sources,
    applications,
    schedule,
    google,
    inbox: new InboxService(ctx, audit, files, sources, vacancies),
    tables: new TableService(ctx, audit),
    mail: new MailService(ctx, audit, applications, vacancies),
    ai,
    dashboard: new DashboardService(ctx, vacancies, schedule, ai),
    documents: new DocumentService(ctx, audit, profile),
    employers: new EmployerService(ctx, audit),
    confirmations: new ConfirmationService(ctx, audit, google, schedule),
    report: new ReportService(ctx, audit, auth),
    outreach,
    apply: new ApplyService(ctx, audit, files, sources, outreach, ai),
    ownerData: new OwnerDataService(ctx, audit, auth, google),
    embeddings: new EmbeddingService(ctx),
  };
}
export type Services = ReturnType<typeof createServices>;

/** What each background task does. The worker app only connects this to the queue. */
export async function runTask(services: Services, name: TaskName, data: Record<string, unknown>, embedder: Embedder | null): Promise<unknown> {
  const { ctx } = services;
  switch (name) {
    case 'sources.tick': {
      const due = await services.sources.due();
      for (const key of due) await ctx.queues.task('source.run', { key });
      return due;
    }
    case 'source.run': {
      const { ids: _ids, ...result } = await services.sources.run(String(data['key']));
      await services.ai.scoreAutomatically();
      return result;
    }
    case 'inbox': {
      const imported = await services.inbox.process();
      if (imported > 0) await services.ai.scoreAutomatically();
      return imported;
    }
    case 'embed':
      return embedder ? services.embeddings.run(embedder) : 'off';
    case 'rescore':
      return services.vacancies.applyRules();
    case 'score':
      return services.ai.scoreAutomatically();
    case 'mail':
      return services.ai.syncMail({ auto: true });
    case 'reminders':
      return services.schedule.createDueReminders();
    case 'report':
      return services.report.sendDue();
    case 'cleanup': {
      const now = ctx.now();
      const [expired] = [await services.vacancies.expireOld()];
      await ctx.db.session.deleteMany({ where: { expiresAt: { lt: now } } });
      await ctx.db.loginAttempt.deleteMany({ where: { at: { lt: new Date(now.getTime() - 86_400_000) } } });
      await ctx.db.oAuthState.deleteMany({ where: { expiresAt: { lt: now } } });
      await ctx.db.confirmation.updateMany({ where: { status: 'PENDING', expiresAt: { lt: now } }, data: { status: 'CANCELLED' } });
      return { expired };
    }
  }
}
