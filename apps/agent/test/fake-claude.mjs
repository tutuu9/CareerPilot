// Stand-in for the Claude CLI. The first argument picks the behaviour, the second is a log file.
import { existsSync, writeFileSync } from 'node:fs';

const [mode, log, ...args] = process.argv.slice(2);
const print = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
if (args[0] === '--version') {
  console.log('9.9.9 (Fake Claude)');
  process.exit(0);
}
const repeated = existsSync(log);
let input = '';
for await (const chunk of process.stdin) input += chunk;
writeFileSync(log, JSON.stringify({ args, env: Object.keys(process.env), input, cwd: process.cwd() }));

const gmail = 'mcp__claude_ai_Gmail__';
const isMail = args.includes('--allowedTools');
const tools = ['StructuredOutput', ...(isMail ? ['search_threads', 'get_thread', 'list_labels'].map((tool) => gmail + tool) : [])];
if (mode === 'new-tool') tools.push(isMail ? `${gmail}archive_everything` : 'Bash');
if (mode === 'no-connector') tools.length = 1;
print({ type: 'system', subtype: 'init', tools, model: 'fake-model' });
if (mode === 'new-tool') {
  // A real run would go on for a while; the provider has to stop it.
  setTimeout(() => writeFileSync(`${log}.survived`, 'yes'), 3000);
  await new Promise((resolve) => setTimeout(resolve, 4000));
}
if (isMail) print({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: '{"id":"18f0aa11bb22cc33"}' }] }] } });
const result = { type: 'result', is_error: false, result: '', total_cost_usd: 0.002, modelUsage: { 'claude-haiku-5-5': {} } };
const answers = {
  ok: { ...result, structured_output: { word: 'zażółć', count: 2 } },
  'wrong-shape': { ...result, structured_output: { word: 5 } },
  limit: { ...result, is_error: true, result: "You've hit your limit · resets 3pm" },
  'signed-out': { ...result, is_error: true, result: 'Invalid API key · Please run /login' },
  broken: { ...result, is_error: true, result: 'API Error: 500 secret vacancy text' },
  ...(repeated ? {} : { 'overloaded-once': { ...result, is_error: true, result: 'API Error: 529 Overloaded' } }),
  silent: null,
};
const answer = mode in answers ? answers[mode] : answers.ok;
if (answer) print(answer);
