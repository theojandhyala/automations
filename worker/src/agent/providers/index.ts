import type { AgentEnv } from '../types';
import { ClaudeProvider } from './claude';
import { WorkersAiProvider } from './workers-ai';
import { ProviderError, type ModelProvider, type ModelRole } from './types';

export const DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * Resolves the model for a role. Model ids come from Worker vars so switching
 * (for example AGENT_REVIEWER_MODEL=claude-sonnet-5-5, or a `workers-ai:` model
 * for tool-free roles) needs no code change. A new provider plugs in here.
 */
export function modelFor(env: AgentEnv, role: ModelRole): string {
  if (role === 'reviewer') return env.AGENT_REVIEWER_MODEL || env.AGENT_MODEL || DEFAULT_MODEL;
  return env.AGENT_MODEL || DEFAULT_MODEL;
}

export type ProviderFactory = (env: AgentEnv, role: ModelRole) => ModelProvider;

export const defaultProviderFactory: ProviderFactory = (env, role) => {
  const model = modelFor(env, role);
  if (model.startsWith('workers-ai:')) {
    if (!env.AI) throw new ProviderError('not_configured', 'The Workers AI binding is not configured.');
    return new WorkersAiProvider(env.AI, model.slice('workers-ai:'.length));
  }
  if (!env.ANTHROPIC_API_KEY) {
    throw new ProviderError(
      'not_configured',
      'Claude is not configured. Set the ANTHROPIC_API_KEY Worker secret (wrangler secret put ANTHROPIC_API_KEY), then resume.',
    );
  }
  return new ClaudeProvider(env.ANTHROPIC_API_KEY, model);
};

export * from './types';
