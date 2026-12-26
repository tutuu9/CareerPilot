import { Queue, type ConnectionOptions } from 'bullmq';
import type { Queues, TaskName } from './context.js';

export const TASK_QUEUE = 'tasks';
export const AI_QUEUE = 'ai';

export function redisOptions(url: string): ConnectionOptions {
  const { hostname, port, username, password, pathname } = new URL(url);
  return {
    host: hostname,
    port: Number(port || 6379),
    ...(username ? { username: decodeURIComponent(username) } : {}),
    ...(password ? { password: decodeURIComponent(password) } : {}),
    db: Number(pathname.slice(1) || 0),
    maxRetriesPerRequest: null,
  };
}

export interface BullQueues extends Queues {
  tasks: Queue;
  aiQueue: Queue;
  close(): Promise<void>;
}

export function createQueues(url: string): BullQueues {
  const connection = redisOptions(url);
  const defaultJobOptions = { removeOnComplete: true, removeOnFail: 200 };
  const tasks = new Queue(TASK_QUEUE, { connection, defaultJobOptions });
  const aiQueue = new Queue(AI_QUEUE, { connection, defaultJobOptions: { ...defaultJobOptions, removeOnFail: true } });
  for (const queue of [tasks, aiQueue]) queue.on('error', (error) => console.error(`queue ${queue.name}: ${error.message}`));
  return {
    tasks,
    aiQueue,
    async task(name: TaskName, data = {}, delayMs = 0) {
      /* The same task waiting twice is one task. */
      const id = `${name}:${JSON.stringify(data)}`;
      await tasks.add(name, data, delayMs > 0 ? { delay: delayMs, deduplication: { id, ttl: delayMs, extend: true, replace: true } } : { deduplication: { id } });
    },
    async ai(jobId, delayMs = 0) {
      await aiQueue.add('run', { jobId }, { jobId: delayMs > 0 ? `${jobId}-retry-${Date.now()}` : jobId, delay: delayMs });
    },
    async close() {
      await Promise.all([tasks.close(), aiQueue.close()]);
    },
  };
}
