import { createContext, createQueues, createServices, loadConfig, removeDemo, seedDemo } from '@careerpilot/services';

const action = process.argv[2] ?? 'add';
if (!['add', 'remove'].includes(action)) {
  console.error('Use: demo, or demo remove');
  process.exit(1);
}

/** `node demo.js` adds invented vacancies marked DEMO, `node demo.js remove` deletes them. */
const config = loadConfig(process.env);
const queues = createQueues(config.REDIS_URL);
const services = createServices(createContext(config, queues));
if (action === 'remove') console.info(`Removed demo vacancies: ${await removeDemo(services.ctx)}`);
else console.info(`Added demo vacancies: ${await seedDemo(services.ctx, services.vacancies, services.applications)}`);
await queues.close();
await services.ctx.db.$disconnect();
