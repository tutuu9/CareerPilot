import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { AiRequest } from '@careerpilot/services';
import { ClaudeCliProvider } from '../src/claude-cli.js';

const fake = fileURLToPath(new URL('./fake-claude.mjs', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'cp-agent-'));
const schema = z.object({ word: z.string(), count: z.number().int() });
const request: AiRequest<z.infer<typeof schema>> = { task: 'SCORE_BATCH', tier: 'fast', system: 'System "quoted" text', input: 'secret vacancy text ąę', schema };

let counter = 0;
const setup = (mode: string) => {
  const log = join(directory, `${mode}-${(counter += 1)}.json`);
  const provider = new ClaudeCliProvider({ command: [process.execPath, fake, mode, log], models: { fast: 'haiku', smart: 'opus' }, timeoutMs: 8000, retryMs: 10 });
  return { provider, log, seen: () => JSON.parse(readFileSync(log, 'utf8')) as { args: string[]; env: string[]; input: string; cwd: string } };
};

vi.stubEnv('DATABASE_URL', 'postgresql://secret');
vi.stubEnv('ANTHROPIC_API_KEY', 'secret');
vi.stubEnv('CLAUDECODE', '1');
afterAll(() => vi.unstubAllEnvs());

describe('ClaudeCliProvider', () => {
  it('returns checked data, sends the input through stdin and starts in an empty folder', async () => {
    const { provider, seen } = setup('ok');
    expect(await provider.run(request)).toMatchObject({ data: { word: 'zażółć', count: 2 }, model: 'claude-haiku-5-5', costUsd: 0.002 });
    const { args, env, input, cwd } = seen();
    expect(input).toBe(request.input);
    expect(args.join(' ')).not.toContain('secret vacancy text');
    expect(args[args.indexOf('--system-prompt') + 1]).toBe(request.system);
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toEqual(expect.arrayContaining(['--restricted', '--strict-mcp-config', '--no-session-persistence']));
    expect(args).not.toContain('--allowedTools');
    for (const name of ['DATABASE_URL', 'ANTHROPIC_API_KEY', 'CLAUDECODE']) expect(env).not.toContain(name);
    expect(readdirSync(cwd)).toEqual([]);
  });

  it('allows two reading tools for mail and names every writing tool as forbidden', async () => {
    const { provider, seen } = setup('ok');
    const { toolOutput } = await provider.run({ ...request, access: 'gmail-read' });
    expect(toolOutput).toContain('18f0aa11bb22cc33');
    const { args } = seen();
    expect(args[args.indexOf('--allowedTools') + 1]!.split(',')).toEqual(['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__get_thread']);
    const denied = args[args.indexOf('--disallowedTools') + 1]!;
    for (const tool of ['send_message', 'reply', 'forward', 'create_draft', 'trash_thread', 'label_thread', 'Google_Calendar']) expect(denied).toContain(tool);
    expect(args.join(' ')).not.toContain('dangerously');
  });

  it.each([
    ['new-tool', undefined, 'CLAUDE_UNEXPECTED_TOOL Bash'],
    ['new-tool', 'gmail-read' as const, 'CLAUDE_UNEXPECTED_TOOL mcp__claude_ai_Gmail__archive_everything'],
    ['no-connector', 'gmail-read' as const, 'GMAIL_CONNECTOR_MISSING'],
  ])('stops at once when the tool list is not the expected one: %s %s', async (mode, access, message) => {
    const { provider, log } = setup(mode);
    await expect(provider.run({ ...request, ...(access ? { access } : {}) })).rejects.toThrow(message);
    await new Promise((resolve) => setTimeout(resolve, 3300));
    expect(existsSync(`${log}.survived`)).toBe(false);
  });

  it.each([
    ['limit', 'AI usage limit reached'],
    ['signed-out', 'CLAUDE_SIGN_IN'],
    ['wrong-shape', 'CLAUDE_FORMAT word, count'],
    ['silent', 'CLAUDE_NO_ANSWER'],
    ['broken', 'CLAUDE_ERROR 500'],
  ])('names the problem: %s', async (mode, message) => {
    await expect(setup(mode).provider.run(request)).rejects.toThrow(message);
  });

  it('tries once more after a temporary failure', async () => {
    expect(await setup('overloaded-once').provider.run(request)).toMatchObject({ data: { count: 2 } });
  });

  it('reports a missing program', async () => {
    const provider = new ClaudeCliProvider({ command: ['claude-that-does-not-exist'], models: { fast: 'haiku', smart: 'opus' } });
    await expect(provider.version()).rejects.toThrow('CLAUDE_NOT_FOUND');
    await expect(provider.run(request)).rejects.toThrow('CLAUDE_NOT_FOUND');
    expect(await setup('ok').provider.version()).toContain('Fake');
  });
});
