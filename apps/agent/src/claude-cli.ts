import { AiLimitError, AiProviderError, type AiProvider, type AiRequest, type AiResult } from '@careerpilot/services';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

const GMAIL = 'mcp__claude_ai_Gmail__';
/** The two tools a mail sync may use. */
const GMAIL_ALLOWED = ['search_threads', 'get_thread'];
/** Read-only tools that may be listed but are refused when called. */
const GMAIL_READ_ONLY = [...GMAIL_ALLOWED, 'get_draft', 'get_message', 'list_drafts', 'list_labels'];
const GMAIL_DENIED = [
  'apply_sensitive_message_label', 'apply_sensitive_thread_label', 'create_draft', 'create_label', 'delete_draft', 'delete_label', 'download_gmail_attachment', 'forward',
  'label_message', 'label_thread', 'mark_message_spam', 'mark_thread_spam', 'reply', 'send_message', 'trash_message', 'trash_thread', 'unlabel_message', 'unlabel_thread',
  'unmark_message_spam', 'unmark_thread_spam', 'untrash_message', 'untrash_thread', 'update_draft', 'update_label', 'update_message_labels',
];
const OTHER_CONNECTORS = ['mcp__claude_ai_Google_Calendar', 'mcp__claude_ai_Claude_Docs'];
const OUTPUT_TOOL = 'StructuredOutput';

/** The child gets only what a program needs to start: no database password, no keys, no parent session. */
const PASSED_ENV = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'USERNAME', 'USER', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC',
  'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'SHELL', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS',
]);

const eventSchema = z.looseObject({ type: z.string(), subtype: z.string().optional() });
const initSchema = z.looseObject({ tools: z.array(z.string()), model: z.string().default('') });
const contentSchema = z.looseObject({ message: z.looseObject({ content: z.union([z.string(), z.array(z.looseObject({ type: z.string(), content: z.unknown().optional() }))]) }) });
const resultSchema = z.looseObject({ is_error: z.boolean(), result: z.string().optional(), structured_output: z.unknown().optional(), total_cost_usd: z.number().optional(), modelUsage: z.record(z.string(), z.unknown()).optional() });

export interface ClaudeCliOptions {
  /** Program and leading arguments. Tests put a stand-in here. */
  command: string[];
  models: { fast: string; smart: string };
  timeoutMs?: number;
  /** Pause before the only repeated attempt. */
  retryMs?: number;
}

/** Runs the Claude Code installed on this computer, under its owner's own sign-in. */
export class ClaudeCliProvider implements AiProvider {
  readonly name = 'claude-cli';
  readonly canReadMail = true;
  private readonly directory = mkdtempSync(join(tmpdir(), 'careerpilot-ai-'));

  constructor(private readonly options: ClaudeCliOptions) {}

  /** A dropped connection or an overloaded service gets one more try. */
  async run<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    try {
      return await this.attempt(request);
    } catch (error) {
      if (!(error instanceof AiProviderError) || !/^CLAUDE_(ERROR|NO_ANSWER)/.test(error.message)) throw error;
      await sleep(this.options.retryMs ?? 5000);
      return this.attempt(request);
    }
  }

  private async attempt<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const gmail = request.access === 'gmail-read';
    const { $schema: _dialect, ...jsonSchema } = z.toJSONSchema(request.schema, { target: 'draft-7', io: 'input' }) as Record<string, unknown>;
    const args = [
      ...['-p', '--model', this.options.models[request.tier], '--system-prompt', request.system],
      ...['--output-format', 'stream-json', '--verbose', '--json-schema', JSON.stringify(jsonSchema)],
      ...['--no-session-persistence', '--permission-prompts', 'none', '--tools', ''],
      ...(gmail
        ? ['--permission-mode', 'manual', '--setting-sources', '', '--allowedTools', GMAIL_ALLOWED.map((tool) => GMAIL + tool).join(','), '--disallowedTools', [...GMAIL_DENIED.map((tool) => GMAIL + tool), ...OTHER_CONNECTORS].join(',')]
        : ['--restricted', '--strict-mcp-config']),
    ];
    const allowed = new Set([OUTPUT_TOOL, ...(gmail ? GMAIL_READ_ONLY.map((tool) => GMAIL + tool) : [])]);
    /* Connectors load in the background by default and would miss the first turn. */
    const env: Record<string, string> = gmail ? { MCP_CONNECTION_NONBLOCKING: '0', MCP_CONNECT_TIMEOUT_MS: '25000', CLAUDE_CODE_MCP_STARTUP_WAIT_MS: '25000', ENABLE_TOOL_SEARCH: 'false' } : {};
    const { result, model, toolOutput } = await this.execute(args, request.input, env, allowed, gmail);

    if (result.is_error || result.structured_output === undefined) {
      const reason = result.result ?? '';
      if (/\b(usage|session|weekly|daily|opus|rate)\b[^.\n]{0,40}\blimit|limit (reached|resets)|hit your limit/i.test(reason)) throw new AiLimitError();
      if (/\b(log ?in|\/login|authenticat|oauth|credential)/i.test(reason)) throw new AiProviderError('CLAUDE_SIGN_IN');
      /* Only the status code: the rest of the message may quote the input. */
      const status = /API Error:? (\d{3})/.exec(reason)?.[1];
      throw new AiProviderError(result.is_error ? `CLAUDE_ERROR${status ? ` ${status}` : ''}` : 'CLAUDE_NO_ANSWER');
    }
    const parsed = request.schema.safeParse(result.structured_output);
    if (!parsed.success) throw new AiProviderError(`CLAUDE_FORMAT ${parsed.error.issues.slice(0, 3).map((issue) => issue.path.join('.')).join(', ')}`);
    return { data: parsed.data, model, costUsd: result.total_cost_usd ?? null, toolOutput };
  }

  async version(): Promise<string> {
    const [program, ...rest] = this.options.command;
    return new Promise((resolve, reject) => {
      const child = spawn(program!, [...rest, '--version'], { env: childEnv({}), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
      let text = '';
      child.stdout.on('data', (chunk: Buffer) => (text += chunk.toString()));
      child.once('error', () => reject(new AiProviderError('CLAUDE_NOT_FOUND')));
      child.once('close', (code) => (code === 0 ? resolve(text.trim().slice(0, 60)) : reject(new AiProviderError('CLAUDE_NOT_FOUND'))));
    });
  }

  private execute(args: string[], input: string, env: Record<string, string>, allowed: ReadonlySet<string>, gmail: boolean) {
    const [program, ...rest] = this.options.command;
    return new Promise<{ result: z.infer<typeof resultSchema>; model: string; toolOutput: string }>((resolve, reject) => {
      const child = spawn(program!, [...rest, ...args], { cwd: this.directory, env: childEnv(env), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let settled = false;
      let buffer = '';
      let model = '';
      let toolOutput = '';
      let checked = false;
      let result: z.infer<typeof resultSchema> | null = null;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        action();
      };
      const fail = (error: Error) => {
        finish(() => reject(error));
        child.kill();
      };
      const timer = setTimeout(() => fail(new AiProviderError('CLAUDE_TIMEOUT')), this.options.timeoutMs ?? 6 * 60_000);

      const onLine = (line: string) => {
        let json: unknown;
        try {
          json = JSON.parse(line);
        } catch {
          return;
        }
        const event = eventSchema.safeParse(json);
        if (!event.success) return;
        if (event.data.type === 'system' && event.data.subtype === 'init') {
          const init = initSchema.safeParse(json);
          const unknown = init.success ? init.data.tools.filter((tool) => !allowed.has(tool)) : ['?'];
          /* A new version may add tools. An unexpected one ends the run before the model can use it. */
          if (unknown.length > 0) return fail(new AiProviderError(`CLAUDE_UNEXPECTED_TOOL ${unknown[0]}`));
          if (gmail && init.success && !GMAIL_ALLOWED.every((tool) => init.data.tools.includes(GMAIL + tool))) return fail(new AiProviderError('GMAIL_CONNECTOR_MISSING'));
          checked = true;
          model = init.success ? init.data.model : '';
        } else if (event.data.type === 'user') {
          const message = contentSchema.safeParse(json);
          const content = message.success ? message.data.message.content : [];
          if (Array.isArray(content)) toolOutput += content.filter((block) => block.type === 'tool_result').map((block) => JSON.stringify(block.content)).join('\n');
        } else if (event.data.type === 'result') {
          result = resultSchema.safeParse(json).data ?? null;
        }
      };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        lines.forEach(onLine);
      });
      /* Read and dropped: it may quote the input. */
      child.stderr.resume();
      child.once('error', () => fail(new AiProviderError('CLAUDE_NOT_FOUND')));
      child.once('close', () => {
        if (buffer) onLine(buffer);
        finish(() => {
          if (!result) reject(new AiProviderError('CLAUDE_NO_ANSWER'));
          else if (!checked) reject(new AiProviderError('CLAUDE_UNCHECKED_TOOLS'));
          else resolve({ result, model: Object.keys(result.modelUsage ?? {})[0] ?? model, toolOutput });
        });
      });
      /* The input goes through stdin: arguments are visible to other programs. */
      child.stdin.on('error', () => undefined);
      child.stdin.end(input, 'utf8');
    });
  }
}

export function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => PASSED_ENV.has(name.toUpperCase()))), ...extra };
}
