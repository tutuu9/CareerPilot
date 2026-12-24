import { createContext, createQueues, createServices, loadConfig } from '@careerpilot/services';
import { createApp } from './app.js';

const config = loadConfig(process.env);
const queues = createQueues(config.REDIS_URL);
const services = createServices(createContext(config, queues));
await services.sources.ensure();

const app = await createApp(services);
/* Inside Docker the port is published on 127.0.0.1 only; outside it listens there directly. */
await app.listen(Number(process.env['PORT'] ?? 4000), process.env['HOST'] ?? '127.0.0.1');
console.info(`API is ready on ${await app.getUrl()}`);

const stop = async () => {
  await app.close();
  await queues.close();
  await services.ctx.db.$disconnect();
  process.exit(0);
};
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
