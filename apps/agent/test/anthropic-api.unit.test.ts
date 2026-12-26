import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { AiRequest } from '@careerpilot/services';
import { AnthropicApiProvider } from '../src/anthropic-api.js';

let server: Server;
let provider: AnthropicApiProvider;
let bodies: Array<{ model: string; output_config?: { format?: { type: string } } }> = [];
let answers: Array<{ status: number; body: object }> = [];

const schema = z.object({ word: z.string().max(20) });
const request: AiRequest<z.infer<typeof schema>> = { task: 'CV', tier: 'smart', system: 's', input: 'i', schema };
const message = (text: string, stop_reason = 'end_turn') => ({ status: 200, body: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: text ? [{ type: 'text', text }] : [] } });

beforeAll(async () => {
  server = createServer((incoming, response) => {
    let body = '';
    incoming.on('data', (chunk: Buffer) => (body += chunk.toString()));
    incoming.on('end', () => {
      bodies.push(JSON.parse(body));
      const answer = answers.shift() ?? { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'no answer' } } };
      response.writeHead(answer.status, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  provider = new AnthropicApiProvider('test-key', { fast: 'haiku', smart: 'opus' }, { baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
});
beforeEach(() => {
  bodies = [];
  answers = [];
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

describe('AnthropicApiProvider', () => {
  it('asks for structured output and turns aliases into model ids', async () => {
    answers.push(message('{"word":"ok"}'));
    expect(await provider.run(request)).toEqual({ data: { word: 'ok' }, model: 'claude-opus-5-6', costUsd: null });
    expect(bodies[0]).toMatchObject({ model: 'claude-opus-5-6', output_config: { format: { type: 'json_schema' }, effort: 'medium' } });
    expect(bodies[0]).not.toHaveProperty('temperature');
  });
  it('tries once more when the answer broke the schema, then gives up', async () => {
    answers.push(message('', 'schema_enforcement_failed'), message('{"word":"second"}'));
    expect((await provider.run(request)).data).toEqual({ word: 'second' });
    answers.push(message('', 'schema_enforcement_failed'), message('', 'schema_enforcement_failed'));
    await expect(provider.run(request)).rejects.toThrow('AI_STOPPED schema_enforcement_failed');
  });
  it('names refusals, limits and a wrong key', async () => {
    answers.push(message('', 'refusal'));
    await expect(provider.run(request)).rejects.toThrow('AI_REFUSED');
    const error = (status: number, type: string) => ({ status, body: { type: 'error', error: { type, message: 'x' } } });
    answers.push(error(429, 'rate_limit_error'));
    await expect(provider.run(request)).rejects.toThrow('AI usage limit reached');
    answers.push(error(401, 'authentication_error'));
    await expect(provider.run(request)).rejects.toThrow('AI_KEY_REJECTED');
  });
  it('does not read mail', async () => {
    await expect(provider.run({ ...request, access: 'gmail-read' })).rejects.toThrow('MAIL_NEEDS_GOOGLE');
    expect(bodies).toEqual([]);
  });
});
