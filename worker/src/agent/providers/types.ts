import type Anthropic from '@anthropic-ai/sdk';

/**
 * The engine talks to models only through this interface. Messages and content
 * blocks use the Anthropic beta Messages shape as the canonical transcript
 * format, because Claude is the primary reasoning and execution model; another
 * provider implements `turn` by translating to and from its own wire format.
 */
export type ModelRole = 'planner' | 'worker' | 'reviewer' | 'reporter';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Anthropic.Beta.BetaTool.InputSchema;
}

export interface TurnRequest {
  role: ModelRole;
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  tools?: ToolSpec[];
  /** Anthropic-hosted web search and fetch; ignored by providers without them. */
  webTools?: boolean;
  effort?: Effort;
  maxTokens?: number;
  /** JSON Schema for a structured final answer (used without tools). */
  outputSchema?: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface UsageDelta {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  web_searches: number;
  cost_usd: number;
}

export interface TurnResult {
  /** Exactly what must be appended to the transcript as the assistant turn. */
  content: Anthropic.Beta.BetaContentBlockParam[];
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'pause_turn' | 'refusal' | 'other';
  toolCalls: ToolCall[];
  text: string;
  usage: UsageDelta;
  model: string;
  /** Present when a server-side refusal fallback served the turn. */
  servedByFallback?: boolean;
}

export type ProviderErrorKind =
  | 'not_configured'
  | 'auth'
  | 'billing'
  | 'rate_limited'
  | 'overloaded'
  | 'bad_request'
  | 'network'
  | 'unsupported';

/** Normalised failure so the engine can wait, back off or block honestly. */
export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }

  get retryable(): boolean {
    return this.kind === 'rate_limited' || this.kind === 'overloaded' || this.kind === 'network';
  }
}

export interface ModelProvider {
  readonly id: string;
  readonly model: string;
  readonly supportsTools: boolean;
  turn(req: TurnRequest): Promise<TurnResult>;
}
