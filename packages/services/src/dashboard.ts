import type { AiService } from './ai.js';
import type { Ctx } from './context.js';
import { vacancyFilterSchema } from './inputs.js';
import type { ScheduleService } from './schedule.js';
import type { VacancyService } from './vacancies.js';

const DAY = 86_400_000;

export class DashboardService {
  constructor(
    private readonly ctx: Ctx,
    private readonly vacancies: VacancyService,
    private readonly schedule: ScheduleService,
    private readonly ai: AiService,
  ) {}

  async get() {
    const { db } = this.ctx;
    const now = this.ctx.now();
    const filter = (extra: object) => vacancyFilterSchema.parse({ includeDemo: false, ...extra });
    const [fresh, updated, interviews, reminders, mails, active, duplicates, unconfirmedFacts, confirmedFacts, demo, ai] = await Promise.all([
      this.vacancies.list(filter({ state: 'new' })),
      this.vacancies.list(filter({ state: 'updated' })),
      this.schedule.interviews(now, new Date(now.getTime() + 14 * DAY)),
      this.schedule.reminders(),
      db.mailMessage.count({ where: { accepted: null, suggestedStatus: { not: null } } }),
      db.application.count({ where: { isDemo: false, status: { in: ['APPLIED', 'SCREENING', 'TASK', 'INTERVIEW', 'OFFER'] } } }),
      this.vacancies.duplicateCandidates(),
      db.fact.count({ where: { confirmed: false } }),
      db.fact.count({ where: { confirmed: true } }),
      db.vacancy.count({ where: { isDemo: true } }),
      this.ai.status(),
    ]);
    return {
      newVacancies: fresh.total,
      updatedVacancies: updated.total,
      top: fresh.items.slice(0, 6),
      interviews: interviews.slice(0, 5),
      reminders: reminders.filter((reminder) => reminder.dueAt.getTime() < now.getTime() + DAY).slice(0, 8),
      mailToReview: mails,
      activeApplications: active,
      duplicatesToReview: duplicates.length,
      unconfirmedFacts,
      confirmedFacts,
      demo: demo > 0,
      ai: { online: ai.online, problem: ai.heartbeat?.problem ?? null, usedToday: ai.usedToday, dailyLimit: ai.dailyLimit, queued: ai.queued },
    };
  }
}
