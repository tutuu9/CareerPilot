/**
 * The books for /apply. Sends nothing.
 *   start           the date, how many went out today and how many are left, allowed sites
 *   check  <file>   which companies and postings are already known
 *   record <file>   stores results: one object or a list
 *   report          everything that went out today
 */
import { readFileSync } from 'node:fs';
import { candidateSchema, createContext, createQueues, createServices, loadConfig, outreachEntrySchema } from '../packages/services/dist/index.js';

const [command, path] = process.argv.slice(2);
if (!['start', 'check', 'record', 'report'].includes(command) || (['check', 'record'].includes(command) && !path)) {
  console.error('Use: outreach start | check <file> | record <file> | report');
  process.exit(1);
}
/** Every entry is checked before the first one is stored. */
function read(schema) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  return (Array.isArray(data) ? data : [data]).map((item, index) => {
    const parsed = schema.safeParse(item);
    if (parsed.success) return parsed.data;
    console.error(`Entry ${index + 1}: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
    process.exit(1);
  });
}
const input = command === 'check' ? read(candidateSchema) : command === 'record' ? read(outreachEntrySchema) : [];

const config = loadConfig(process.env);
const queues = createQueues(config.REDIS_URL);
const { ctx, outreach } = createServices(createContext(config, queues));
const show = (value) => console.log(JSON.stringify(value, null, 2));
try {
  if (command === 'start') show(await outreach.start());
  if (command === 'check') show(await outreach.check(input));
  if (command === 'record') for (const entry of input) show({ company: entry.company, ...(await outreach.record(entry)) });
  if (command === 'report') {
    const sent = await outreach.sentToday();
    show({ count: sent.length, sent });
  }
} catch (error) {
  console.error(`Not done: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await queues.close();
  await ctx.db.$disconnect();
}
