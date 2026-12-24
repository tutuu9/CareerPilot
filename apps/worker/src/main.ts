import { createContext, createQueues, createServices, loadConfig } from '@careerpilot/services';
import { startWorker } from './worker.js';

const config = loadConfig(process.env);
const queues = createQueues(config.REDIS_URL);
const services = createServices(createContext(config, queues));
await services.sources.ensure();

const embedder = config.EMBEDDINGS_ENABLED ? (await import('./embedder.js')).createEmbedder(config.EMBEDDINGS_CACHE) : null;
const worker = await startWorker(services, queues, embedder);
console.info('Worker is ready');

const stop = async () => {
  await worker.close();
  await queues.close();
  await services.ctx.db.$disconnect();
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
