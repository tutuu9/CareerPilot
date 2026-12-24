import { AI_QUEUE, AiRunner, redisOptions, reasonOf, type AiProvider, type Services } from '@careerpilot/services';
import { Worker } from 'bullmq';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HEARTBEAT_MS = 30_000;

export interface Agent {
  close(): Promise<void>;
}

/** Takes AI jobs one at a time, so the shared usage limit is spent slowly and in order. */
export async function startAgent(services: Services, provider: AiProvider, version: string, problem: string | null = null): Promise<Agent> {
  const runner = new AiRunner(services.ctx, provider, services);
  const beat = async () => {
    await services.ai.beat({ provider: provider.name, version, problem });
    await writeAllowedSites(services);
  };
  await beat();
  const timer = setInterval(() => void beat().catch((error: unknown) => console.warn(`heartbeat: ${reasonOf(error)}`)), HEARTBEAT_MS);
  if (problem) {
    return {
      close: async () => clearInterval(timer),
    };
  }
  const waiting = await runner.recover();
  if (waiting > 0) console.info(`Waiting AI jobs: ${waiting}`);
  const worker = new Worker(
    AI_QUEUE,
    async (job) => {
      const { jobId } = job.data as { jobId: string };
      const outcome = await runner.process(jobId);
      if (outcome !== 'ignored') console.info(`AI job ${jobId}: ${outcome}`);
    },
    { connection: redisOptions(services.ctx.config.REDIS_URL), concurrency: 1, lockDuration: 10 * 60_000 },
  );
  worker.on('error', (error) => console.error(`agent: ${reasonOf(error)}`));
  return {
    async close() {
      clearInterval(timer);
      await worker.close();
    },
  };
}

/** Tells the browser import which sites the owner has allowed. The containers cannot write here. */
async function writeAllowedSites(services: Services): Promise<void> {
  const directory = services.ctx.config.PRIVATE_DIR;
  const path = join(directory, 'allowed-sites.json');
  const content = `${JSON.stringify({ sites: await services.sources.allowedSites() }, null, 2)}\n`;
  if ((await readFile(path, 'utf8').catch(() => '')) === content) return;
  await mkdir(directory, { recursive: true });
  await writeFile(path, content);
}
