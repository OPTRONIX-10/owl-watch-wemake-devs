/** One Omega workflow per incident: triage, reproduce, fix, verify, publish, gate, record. */
import {
  AgentWorkflowRunner,
  defineWorkflow,
  inputStep,
  OmegaRuntime,
  outputStep,
  type AgentWorkflowRunOutput,
  type AgentWorkflowStreamEventHandler,
  tool,
  ToolRegistry,
  toolStep,
} from '@future-agi/omega-core';
import { checkpointSaver, loadCheckpoint, startAttempt } from '../state/checkpoints.ts';
import type { Step } from '../state/ledger.ts';
import { incidentOf, isDone, needsHuman, type Crew } from './context.ts';
import { fix, reproduce } from './fixer.ts';
import { gate, publish, record, verifyStep } from './gatekeeper.ts';
import { triage } from './triage.ts';

const CODE_STEPS: Record<Step, (crew: Crew, id: string) => Promise<unknown>> = {
  triage,
  reproduce,
  fix,
  verify: verifyStep,
  publish,
  gate,
  record,
};
const STEP_NAMES = Object.keys(CODE_STEPS) as Step[];

export const incidentWorkflow = defineWorkflow({
  id: 'incident',
  name: 'Incident',
  steps: [
    inputStep(),
    ...STEP_NAMES.map((name) => toolStep(name, name, { arguments: { incidentId: '{{input.incidentId}}' } })),
    outputStep('result', { inputFrom: 'nodes.record.content' }),
  ],
}).workflow;

/** A finished incident passes through the remaining steps untouched. */
function stepTools(crew: Crew): ToolRegistry {
  const tools = new ToolRegistry();
  for (const name of STEP_NAMES) {
    tools.register(
      tool({
        name,
        description: `Owlwatch step ${name}`,
        inputSchema: { incidentId: 'string' },
        async execute({ incidentId }) {
          const id = incidentId as string;
          if (isDone(incidentOf(crew, id))) return { status: incidentOf(crew, id).status };
          crew.ledger.update(id, (incident) => void (incident.step = name));
          await crew.onStep?.(name, 'start');
          await CODE_STEPS[name](crew, id);
          await crew.onStep?.(name, 'done');
          return { status: incidentOf(crew, id).status };
        },
      }),
    );
  }
  return tools;
}

function onEvent(crew: Crew, incidentId: string): AgentWorkflowStreamEventHandler {
  const save = checkpointSaver(crew.config.dataDir, incidentId);
  return async (event) => {
    await save(event);
    if (event.kind === 'workflow.checkpointed') await crew.afterCheckpoint?.();
  };
}

export function createIncidentRunner(crew: Crew, incidentId: string): AgentWorkflowRunner {
  return new AgentWorkflowRunner({
    runtime: new OmegaRuntime({ tools: stepTools(crew) }),
    journal: startAttempt(crew.config.dataDir, crew.ledger, incidentId),
    onEvent: onEvent(crew, incidentId),
  });
}

/** A failed step is reported, never swallowed. */
function settle(crew: Crew, id: string, run: AgentWorkflowRunOutput): void {
  if (run.status === 'succeeded' && isDone(incidentOf(crew, id))) return;
  const failed = run.steps.find((step) => step.status === 'failed');
  const why = failed ? `step ${failed.nodeId} failed: ${String(failed.error)}` : `the workflow ended ${run.status}`;
  needsHuman(crew, id, 'owlwatch', [why]);
}

/** Runs one new incident to `ready` or `needs-human`. */
export async function runIncident(crew: Crew, id: string): Promise<void> {
  settle(crew, id, await createIncidentRunner(crew, id).run(incidentWorkflow, { input: { incidentId: id } }));
}

/** Continues an interrupted incident from its checkpoint. Only after its real state has been checked. */
export async function resumeIncident(crew: Crew, id: string): Promise<void> {
  const saved = loadCheckpoint(crew.config.dataDir, id);
  if (!saved) return runIncident(crew, id);
  const input = { input: { incidentId: id } };
  const { checkpoint } = saved;
  settle(crew, id, await createIncidentRunner(crew, id).resume(incidentWorkflow, input, { checkpoint }));
}
