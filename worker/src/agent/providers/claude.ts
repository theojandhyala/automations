import Anthropic from '@anthropic-ai/sdk';
import { ProviderError, type ModelProvider, type ToolCall, type TurnRequest, type TurnResult, type UsageDelta } from './types';

/** USD per million tokens. Cache reads bill at 0.05× input, cache writes at 1.25×. */
const PRICING: Record<string, { input: number; output: number }> = {
  'claude-fable-5-2': { input: 8, output: 40 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
const WEB_SEARCH_USD = 0.01;

export function priceUsage(model: string, usage: Omit<UsageDelta, 'cost_usd'>): number {
  // Unknown or fallback models are priced at the most expensive Opus-tier rate
  // rather than at zero, so limits err on the side of stopping early.
  const rate = PRICING[model] ?? { input: 5, output: 25 };
  const perToken = (usd: number) => usd / 1_000_000;
  return (
    usage.input_tokens * perToken(rate.input) +
    usage.output_tokens * perToken(rate.output) +
    usage.cache_read_tokens * perToken(rate.input * 0.05) +
    usage.cache_write_tokens * perToken(rate.input * 1.25) +
    usage.web_searches * WEB_SEARCH_USD
  );
}

export class ClaudeProvider implements ModelProvider {
  readonly id = 'anthropic';
  readonly supportsTools = true;
  private client: Anthropic;

  constructor(apiKey: string, readonly model: string, client?: Anthropic) {
    this.client = client ?? new Anthropic({ apiKey, maxRetries: 2, timeout: 10 * 60 * 1000 });
  }

  async turn(req: TurnRequest): Promise<TurnResult> {
    const tools: Anthropic.Beta.BetaToolUnion[] = (req.tools ?? []).map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema,
    }));
    if (req.webTools) {
      tools.push({ type: 'web_search_20260209', name: 'web_search', max_uses: 5 });
      tools.push({ type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 5 });
    }

    const params: Anthropic.Beta.MessageCreateParamsNonStreaming = {
      model: this.model,
      max_tokens: req.maxTokens ?? 32_000,
      system: req.system,
      messages: req.messages,
      // Caches the stable prefix (system + tools + earlier turns) across a pass.
      cache_control: { type: 'ephemeral' },
      output_config: {
        effort: req.effort ?? 'high',
        ...(req.outputSchema ? { format: { type: 'json_schema', schema: req.outputSchema } } : {}),
      },
      // On a safety decline the API re-runs the request on a suitable model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      ...(tools.length ? { tools, tool_choice: { type: 'auto' } } : {}),
    };

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await this.client.beta.messages.stream(params).finalMessage();
    } catch (err) {
      throw classify(err);
    }

    const toolCalls: ToolCall[] = [];
    let text = '';
    for (const block of message.content) {
      if (block.type === 'tool_use') toolCalls.push({ id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> });
      else if (block.type === 'text') text += block.text;
    }

    const u = message.usage;
    const usage = {
      input_tokens: u.input_tokens ?? 0,
      output_tokens: u.output_tokens ?? 0,
      cache_read_tokens: u.cache_read_input_tokens ?? 0,
      cache_write_tokens: u.cache_creation_input_tokens ?? 0,
      web_searches: u.server_tool_use?.web_search_requests ?? 0,
    };
    const servedByFallback = message.content.some((b) => (b as { type: string }).type === 'fallback');

    const stop = message.stop_reason;
    return {
      // Appended unchanged so thinking and compaction blocks stay valid.
      content: message.content as unknown as Anthropic.Beta.BetaContentBlockParam[],
      stopReason:
        stop === 'end_turn' || stop === 'tool_use' || stop === 'max_tokens' || stop === 'pause_turn' || stop === 'refusal'
          ? stop
          : 'other',
      toolCalls,
      text,
      usage: { ...usage, cost_usd: priceUsage(message.model, usage) },
      model: message.model,
      servedByFallback,
    };
  }
}

function retryAfter(err: InstanceType<typeof Anthropic.APIError>): number | undefined {
  const value = err.headers?.get('retry-after');
  const seconds = value ? Number(value) : NaN;
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

export function classify(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    return new ProviderError('auth', 'Anthropic rejected the API key. Check the ANTHROPIC_API_KEY Worker secret.');
  }
  if (err instanceof Anthropic.PaymentRequiredError) {
    return new ProviderError('billing', 'Anthropic reports a billing or credit limit. Top up or raise the limit, then resume.');
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new ProviderError('rate_limited', 'Anthropic rate limit reached; the run will retry automatically.', retryAfter(err));
  }
  if (err instanceof Anthropic.BadRequestError) {
    const detail = err.message ?? '';
    // Credit exhaustion is reported as a 400 invalid_request_error.
    if (/credit balance|billing/i.test(detail)) {
      return new ProviderError('billing', 'Anthropic credit balance is too low. Top up, then resume the run.');
    }
    return new ProviderError('bad_request', `Anthropic rejected the request: ${detail.slice(0, 400)}`);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new ProviderError('network', 'Could not reach Anthropic; retrying.');
  }
  if (err instanceof Anthropic.APIError) {
    if (err.status === 529 || (err.status ?? 0) >= 500) {
      return new ProviderError('overloaded', `Anthropic is temporarily unavailable (${err.status}); retrying.`, retryAfter(err));
    }
    return new ProviderError('bad_request', `Anthropic error ${err.status}: ${err.message.slice(0, 300)}`);
  }
  return new ProviderError('network', err instanceof Error ? err.message : String(err));
}
