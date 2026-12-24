import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { AiLimitError, AiProviderError, type AiProvider, type AiRequest, type AiResult } from '@careerpilot/services';

const ALIASES: Record<string, string> = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6' };

/** The API with a key, for anyone who is not the owner of the Claude subscription on this computer. */
export class AnthropicApiProvider implements AiProvider {
  readonly name = 'anthropic-api';
  readonly canReadMail = false;
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly models: { fast: string; smart: string },
    options: { baseURL?: string } = {},
  ) {
    this.client = new Anthropic({ apiKey, ...options });
  }

  async run<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    if (request.access) throw new AiProviderError('MAIL_NEEDS_GOOGLE');
    const name = this.models[request.tier];
    const model = ALIASES[name] ?? name;
    /* The newest models may answer with schema_enforcement_failed; the same request can then succeed. */
    for (let attempt = 1; ; attempt += 1) {
      try {
        const response = await this.client.messages.parse({
          model,
          max_tokens: 16_000,
          system: request.system,
          messages: [{ role: 'user', content: request.input }],
          output_config: { format: zodOutputFormat(request.schema), effort: request.tier === 'smart' ? 'medium' : 'low' },
        });
        if (response.stop_reason === 'end_turn' && response.parsed_output !== null) return { data: response.parsed_output as T, model: response.model, costUsd: null };
        if (response.stop_reason === 'refusal') throw new AiProviderError('AI_REFUSED');
        if (attempt >= 2) throw new AiProviderError(`AI_STOPPED ${response.stop_reason ?? ''}`);
      } catch (error) {
        if (error instanceof AiProviderError) throw error;
        if (error instanceof Anthropic.RateLimitError) throw new AiLimitError(5 * 60_000);
        if (error instanceof Anthropic.AuthenticationError) throw new AiProviderError('AI_KEY_REJECTED');
        if (error instanceof Anthropic.APIError) throw new AiProviderError(`AI_HTTP ${error.status ?? 'connection'}`);
        /* parse() raises on JSON that was cut short. */
        if (attempt >= 2) throw new AiProviderError('AI_FORMAT');
      }
    }
  }
}
