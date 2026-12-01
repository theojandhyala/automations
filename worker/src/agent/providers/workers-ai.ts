import { ProviderError, type ModelProvider, type TurnRequest, type TurnResult } from './types';

/**
 * The existing Workers AI binding as a secondary provider. It has no reliable
 * tool calling, so the engine only routes tool-free roles to it (for example
 * the final report when explicitly configured). Free-plan allowance limits
 * surface as `rate_limited`, never as a fabricated answer.
 */
export class WorkersAiProvider implements ModelProvider {
  readonly id = 'workers-ai';
  readonly supportsTools = false;

  constructor(private ai: Ai, readonly model: string) {}

  async turn(req: TurnRequest): Promise<TurnResult> {
    if (req.tools?.length) throw new ProviderError('unsupported', `${this.model} cannot run tool-using ${req.role} passes.`);
    const messages = [
      { role: 'system', content: req.system },
      ...req.messages.map((m) => ({
        role: m.role,
        content: typeof m.content === 'string'
          ? m.content
          : (m.content ?? []).map((b) => ('text' in b && typeof b.text === 'string' ? b.text : '')).join('\n'),
      })),
    ];
    let result: { response?: unknown };
    try {
      result = (await this.ai.run(this.model as Parameters<Ai['run']>[0], {
        messages,
        max_tokens: Math.min(req.maxTokens ?? 2000, 4000),
        ...(req.outputSchema ? { response_format: { type: 'json_schema', json_schema: req.outputSchema } } : {}),
      } as never)) as { response?: unknown };
    } catch (err) {
      throw new ProviderError('rate_limited', `Workers AI unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
    const payload = result.response ?? result;
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return {
      content: [{ type: 'text', text }],
      stopReason: 'end_turn',
      toolCalls: [],
      text,
      usage: { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, web_searches: 0, cost_usd: 0 },
      model: this.model,
    };
  }
}
