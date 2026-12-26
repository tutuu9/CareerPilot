import { createContext, createQueues, createServices, loadConfig, reasonOf, type AiProvider } from '@careerpilot/services';
import { startAgent } from './agent.js';
import { AnthropicApiProvider } from './anthropic-api.js';
import { ClaudeCliProvider } from './claude-cli.js';
import { windowLauncher } from './launch.js';

const config = loadConfig(process.env);
const queues = createQueues(config.REDIS_URL);
const services = createServices(createContext(config, queues));
const models = { fast: config.AI_MODEL_FAST, smart: config.AI_MODEL_SMART };

let provider: AiProvider;
let version = '';
let problem: string | null = null;
if (config.AI_PROVIDER === 'anthropic-api') {
  if (!config.ANTHROPIC_API_KEY) problem = 'AI_KEY_MISSING';
  provider = new AnthropicApiProvider(config.ANTHROPIC_API_KEY ?? 'missing', models);
} else {
  const cli = new ClaudeCliProvider({ command: [config.CLAUDE_BIN ?? 'claude'], models });
  provider = cli;
  try {
    version = await cli.version();
  } catch (error) {
    problem = reasonOf(error).replace(/^\w+: /, '');
  }
}

/* The button always uses Claude Code, whatever provider scores the jobs. */
const program = config.CLAUDE_BIN ?? 'claude';
const launch = windowLauncher({ program, directory: process.cwd(), check: () => new ClaudeCliProvider({ command: [program], models }).version() });
const agent = await startAgent(services, provider, version, problem, launch);
console.info(problem ? `AI agent cannot work: ${problem}` : `AI agent is ready (${provider.name} ${version}). Stop it with Ctrl+C.`);

const stop = async () => {
  await agent.close();
  await queues.close();
  await services.ctx.db.$disconnect();
  process.exit(0);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
