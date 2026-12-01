import { ZodError } from 'zod';
import type { ToolSpec } from '../providers/types';
import { CONTROL_TOOLS } from './control';
import { GITHUB_TOOLS } from './github';
import { PLATFORM_TOOLS } from './platform';
import { WEB_TOOLS } from './web';
import { ToolRefusal, type AnyTool, type Gate, type ToolActor, type ToolContext, type ToolOutcome } from './types';

export const ALL_TOOLS: AnyTool[] = [...CONTROL_TOOLS, ...GITHUB_TOOLS, ...WEB_TOOLS, ...PLATFORM_TOOLS];

export interface Toolbox {
  specs: ToolSpec[];
  get(name: string): AnyTool | undefined;
}

export function toolboxFor(actor: ToolActor, tools: AnyTool[] = ALL_TOOLS): Toolbox {
  const allowed = tools.filter((t) => t.roles.includes(actor));
  // Sorted so the tool block is byte-identical across turns and stays cached.
  const specs = allowed.map((t) => t.spec).sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(allowed.map((t) => [t.spec.name, t]));
  return { specs, get: (name) => byName.get(name) };
}

export type Prepared =
  | { kind: 'refused'; outcome: ToolOutcome }
  | { kind: 'gated'; tool: AnyTool; input: unknown; gate: Gate; description: string }
  | { kind: 'ready'; tool: AnyTool; input: unknown; description: string };

/** Validates a model tool call and decides whether it runs, needs approval or is refused. */
export function prepareCall(toolbox: Toolbox, name: string, raw: unknown, ctx: ToolContext): Prepared {
  const tool = toolbox.get(name);
  if (!tool) return { kind: 'refused', outcome: { content: `Tool "${name}" is not available to the ${ctx.actor}.`, isError: true } };
  const parsed = tool.schema.safeParse(raw);
  if (!parsed.success) {
    return { kind: 'refused', outcome: { content: `Invalid input for ${name}: ${formatZod(parsed.error)}`, isError: true } };
  }
  let description = name;
  try {
    description = tool.describe(parsed.data);
    const gate = tool.gate?.(parsed.data, ctx) ?? null;
    if (gate) return { kind: 'gated', tool, input: parsed.data, gate, description };
  } catch (err) {
    if (err instanceof ToolRefusal) return { kind: 'refused', outcome: { content: `Refused: ${err.message}`, isError: true } };
    throw err;
  }
  return { kind: 'ready', tool, input: parsed.data, description };
}

/** Runs a prepared call; tool failures become error results the model can react to. */
export async function executeCall(tool: AnyTool, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  try {
    return await tool.run(input, ctx);
  } catch (err) {
    if (err instanceof ToolRefusal) return { content: `Refused: ${err.message}`, isError: true };
    return { content: `Tool failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
  }
}

function formatZod(error: ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

export { ToolRefusal };
