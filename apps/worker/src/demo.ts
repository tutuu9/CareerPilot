import { createContext, createQueues, createServices, loadConfig, removeDemo, seedDemo } from '@careerpilot/services';

/** `node demo.js` adds invented vacancies marked DEMO, `node demo.js remove` deletes them. */
const config = loadConfig(process.env);
const queues = createQueues(config.REDIS_URL);
const services = createServices(createContext(config, queues));
if (process.argv[2] === 'remove') console.info(`Removed demo vacancies: ${await removeDemo(services.ctx)}`);
else console.info(`Added demo vacancies: ${await seedDemo(services.ctx, services.vacancies, services.applications)}`);
await queues.close();
await services.ctx.db.$disconnect();
