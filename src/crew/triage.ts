/** The Triage agent: an Omega agent that writes the incident note and hands off to fixer or human. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  agent,
  OMEGA_HANDOFF_TOOL_NAME,
  OmegaRuntime,
  ProviderRegistry,
  type HandoffRequest,
  type ModelResponse,
} from '@future-agi/omega-core';
import { DATA_RULE, TirionModelProvider, type ModelReply } from '../adapters/model-provider.ts';
import { safeText } from '../log/mask.ts';
import { handoff, incidentOf, needsHuman, type Crew } from './context.ts';
import { triageBrief } from './prompts.ts';

const NOTE_FIELDS = ['what', 'since', 'impact', 'suspectedFile', 'confidence', 'severity'];
const TARGETS = ['fixer', 'human'];

export const triageAgent = agent({
  id: 'triage',
  name: 'Triage',
  model: 'tirion',
  instructions: [
    'You triage an error from a small web shop.',
    DATA_RULE,
    `Answer with an incident note as a JSON object with these keys: ${NOTE_FIELDS.join(', ')}.`,
    'severity is low, medium, high or critical. confidence is low, medium or high.',
    `Then decide: call ${OMEGA_HANDOFF_TOOL_NAME} with agent "fixer" for a code bug a small change can fix, else "human", and give a reason.`,
  ].join(' '),
  handoffs: TARGETS,
}).spec;

function noteProblem(content: string): string | undefined {
  let note: Record<string, unknown>;
  try {
    note = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return 'content must be the incident note as JSON';
  }
  const missing = NOTE_FIELDS.filter((field) => typeof note?.[field] !== 'string' || note[field] === '');
  return missing.length > 0 ? `the note needs these text fields: ${missing.join(', ')}` : undefined;
}

export function triageProblem({ content, toolCalls }: ModelReply): string | undefined {
  const [call] = toolCalls;
  const handsOff = toolCalls.length === 1 && call?.name === OMEGA_HANDOFF_TOOL_NAME;
  if (!handsOff || !TARGETS.includes(String(call.arguments.agent)) || typeof call.arguments.reason !== 'string') {
    return `toolCalls must be one ${OMEGA_HANDOFF_TOOL_NAME} call with agent fixer or human and a reason`;
  }
  return noteProblem(content);
}

function toHuman(problem: string): ModelResponse {
  const args = { agent: 'human', reason: `triage gave no usable answer: ${problem}` };
  return { content: '', toolCalls: [{ id: 'call_fallback', name: OMEGA_HANDOFF_TOOL_NAME, arguments: args }] };
}

export function triageProvider(crew: Crew): TirionModelProvider {
  const cwd = join(crew.config.worktreesDir, 'thinking');
  mkdirSync(cwd, { recursive: true });
  return new TirionModelProvider({
    runner: crew.tirion,
    cwd,
    timeoutMs: crew.config.thinkTimeoutMs,
    check: triageProblem,
    fallback: toHuman,
    takeCall: () => crew.budget.take('thinkingCalls'),
  });
}

function save(crew: Crew, id: string, note: string, asked: HandoffRequest | undefined): void {
  const decision = {
    to: asked?.toAgentId === 'fixer' ? ('fixer' as const) : ('human' as const),
    reason: safeText(asked?.reason ?? 'triage did not hand off', 500),
  };
  crew.ledger.update(id, (incident) => {
    Object.assign(incident, { status: 'triaged', note: safeText(note), decision });
  });
}

async function ask(crew: Crew, id: string): Promise<void> {
  const runtime = new OmegaRuntime({ providers: new ProviderRegistry().register(triageProvider(crew)) });
  const run = await runtime.run(triageAgent, { input: triageBrief(incidentOf(crew, id)) });
  save(crew, id, typeof run.content === 'string' ? run.content : JSON.stringify(run.content), run.handoff);
}

/**
 * Runs the agent here rather than as a workflow agent step, which drops a handoff unless it routes to
 * a following agent step. A saved decision is reused, so a resume does not ask again.
 */
export async function triage(crew: Crew, id: string): Promise<void> {
  if (!incidentOf(crew, id).decision) await ask(crew, id);
  const { decision, history } = incidentOf(crew, id);
  if (history.some((entry) => entry.from === 'triage')) return;
  if (decision!.to === 'fixer') handoff(crew, id, 'triage', 'fixer', decision!.reason);
  else needsHuman(crew, id, 'triage', [decision!.reason]);
}
