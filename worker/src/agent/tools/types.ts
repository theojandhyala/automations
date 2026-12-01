import type { z } from 'zod';
import type { AgentStore } from '../store';
import type { AgentEnv, AgentRun, ApprovalCategory, EventType, ReviewResult } from '../types';
import type { ToolSpec } from '../providers/types';

export type ToolActor = 'worker' | 'reviewer';

export interface ToolContext {
  env: AgentEnv;
  store: AgentStore;
  run: AgentRun;
  actor: ToolActor;
}

export interface AuditEntry {
  type: EventType;
  title: string;
  data?: unknown;
}

/** Signals a tool can send back to the engine besides its text result. */
export interface ToolControl {
  finishPass?: { summary: string; changes: string[]; evidence: string[]; open_issues: string[] };
  askOwner?: string;
  review?: Omit<ReviewResult, 'round'>;
}

export interface ToolOutcome {
  content: string;
  isError?: boolean;
  audit?: AuditEntry[];
  control?: ToolControl;
}

export interface Gate {
  category: ApprovalCategory;
  summary: string;
}

export interface AgentTool<I = Record<string, unknown>> {
  spec: ToolSpec;
  roles: ToolActor[];
  schema: z.ZodType<I>;
  /** One-line description for the live activity feed. */
  describe(input: I): string;
  /**
   * Returns a reason when this specific call needs explicit owner approval.
   * Throwing here refuses the call outright (never executable).
   */
  gate?(input: I, ctx: ToolContext): Gate | null;
  run(input: I, ctx: ToolContext): Promise<ToolOutcome>;
}

export class ToolRefusal extends Error {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = AgentTool<any>;
