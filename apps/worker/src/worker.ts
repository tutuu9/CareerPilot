import { redisOptions, reasonOf, runTask, TASK_QUEUE, type BullQueues, type Embedder, type Services, type TaskName } from '@careerpilot/services';
import { Worker } from 'bullmq';

const MINUTE = 60_000;
/** How often each check runs. The checks themselves decide whether anything is due. */
const SCHEDULE: ReadonlyArray<[TaskName, number]> = [
  ['sources.tick', 10 * MINUTE],
  ['inbox', MINUTE],
  ['mail', 30 * MINUTE],
  ['reminders', 15 * MINUTE],
  ['report', 5 * MINUTE],
  ['embed', 30 * MINUTE],
  ['cleanup', 6 * 60 * MINUTE],
];

export async function startWorker(services: Services, queues: BullQueues, embedder: Embedder | null): Promise<Worker> {
  for (const [name, every] of SCHEDULE) await queues.tasks.upsertJobScheduler(name, { every }, { name });
  const worker = new Worker(TASK_QUEUE, (job) => runTask(services, job.name as TaskName, job.data as Record<string, unknown>, embedder), {
    connection: redisOptions(services.ctx.config.REDIS_URL),
    concurrency: 3,
    /* A source run may wait for the source's minimum interval. */
    lockDuration: 5 * MINUTE,
  });
  worker.on('failed', (job, error) => console.warn(`task ${job?.name ?? '?'}: ${reasonOf(error)}`));
  worker.on('error', (error) => console.error(`worker: ${reasonOf(error)}`));
  return worker;
}
