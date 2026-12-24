import type { ApplicationStatus } from './schemas.js';

export const FUNNEL_STAGES = ['APPLIED', 'RESPONDED', 'INTERVIEW', 'OFFER', 'ACCEPTED'] as const;
export type FunnelStage = (typeof FUNNEL_STAGES)[number];

export interface FunnelInput {
  status: ApplicationStatus;
  /** Every status the application has ever had, the current one included. */
  history: readonly ApplicationStatus[];
  appliedAt: Date | null;
  firstResponseAt: Date | null;
  channel: string;
}

const REACHED: Record<FunnelStage, readonly ApplicationStatus[]> = {
  APPLIED: ['APPLIED', 'SCREENING', 'TASK', 'INTERVIEW', 'OFFER', 'ACCEPTED', 'REJECTED'],
  RESPONDED: ['SCREENING', 'TASK', 'INTERVIEW', 'OFFER', 'ACCEPTED', 'REJECTED'],
  INTERVIEW: ['INTERVIEW', 'OFFER', 'ACCEPTED'],
  OFFER: ['OFFER', 'ACCEPTED'],
  ACCEPTED: ['ACCEPTED'],
};

export interface Funnel {
  stages: Array<{ stage: FunnelStage; count: number; fromPrevious: number | null }>;
  byStatus: Record<string, number>;
  byChannel: Array<{ channel: string; applied: number; responded: number; interviews: number }>;
  medianResponseDays: number | null;
  waiting: number;
}

export function buildFunnel(applications: readonly FunnelInput[]): Funnel {
  const reached = (application: FunnelInput, stage: FunnelStage) =>
    [application.status, ...application.history].some((status) => REACHED[stage].includes(status)) ||
    (stage === 'APPLIED' && application.appliedAt !== null);

  const counts = FUNNEL_STAGES.map((stage) => applications.filter((application) => reached(application, stage)).length);
  const channels = new Map<string, { applied: number; responded: number; interviews: number }>();
  const byStatus: Record<string, number> = {};
  const delays: number[] = [];
  for (const application of applications) {
    byStatus[application.status] = (byStatus[application.status] ?? 0) + 1;
    if (!reached(application, 'APPLIED')) continue;
    const row = channels.get(application.channel) ?? { applied: 0, responded: 0, interviews: 0 };
    row.applied += 1;
    if (reached(application, 'RESPONDED')) row.responded += 1;
    if (reached(application, 'INTERVIEW')) row.interviews += 1;
    channels.set(application.channel, row);
    if (application.appliedAt && application.firstResponseAt) {
      const days = (application.firstResponseAt.getTime() - application.appliedAt.getTime()) / 86_400_000;
      if (days >= 0) delays.push(days);
    }
  }
  delays.sort((a, b) => a - b);
  const middle = Math.floor(delays.length / 2);
  const median = delays.length === 0 ? null : delays.length % 2 ? delays[middle]! : (delays[middle - 1]! + delays[middle]!) / 2;
  return {
    stages: FUNNEL_STAGES.map((stage, index) => {
      const previous = index === 0 ? null : counts[index - 1]!;
      return { stage, count: counts[index]!, fromPrevious: previous ? counts[index]! / previous : null };
    }),
    byStatus,
    byChannel: [...channels].map(([channel, row]) => ({ channel, ...row })).sort((a, b) => b.applied - a.applied),
    medianResponseDays: median === null ? null : Math.round(median * 10) / 10,
    waiting: applications.filter((application) => application.status === 'APPLIED').length,
  };
}
