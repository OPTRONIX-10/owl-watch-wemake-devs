import { join } from 'node:path';
import {
  FileOmegaDurableTaskJournalStore,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowStreamEventHandler,
  type RuntimeJournalOptions,
} from '@future-agi/omega-core';
import { readJson, writeJson } from './atomic.ts';
import type { Ledger } from './ledger.ts';

export type SavedCheckpoint = { workflowRunId: string; checkpoint: AgentWorkflowCheckpoint };

function checkpointFile(dataDir: string, incidentId: string): string {
  return join(dataDir, 'checkpoints', `${incidentId}.json`);
}

/** An `onEvent` for the incident's workflow. The runner awaits it, so the save precedes the next step. */
export function checkpointSaver(dataDir: string, incidentId: string): AgentWorkflowStreamEventHandler {
  return (event) => {
    if (event.kind !== 'workflow.checkpointed' || !event.checkpoint) return;
    const saved: SavedCheckpoint = { workflowRunId: event.workflowRunId, checkpoint: event.checkpoint };
    writeJson(checkpointFile(dataDir, incidentId), saved);
  };
}

export function loadCheckpoint(dataDir: string, incidentId: string): SavedCheckpoint | undefined {
  return readJson<SavedCheckpoint>(checkpointFile(dataDir, incidentId));
}

/**
 * Starts the next attempt and returns its journal under run id `<incident>-r<n>`. Omega refuses to
 * repeat an interrupted tool call under the same id, so call this only after checking the real state.
 */
export function startAttempt(dataDir: string, ledger: Ledger, incidentId: string): RuntimeJournalOptions {
  const incident = ledger.update(incidentId, (entry) => {
    entry.attempts += 1;
  });
  return {
    store: new FileOmegaDurableTaskJournalStore(join(dataDir, 'journal', `${incidentId}.jsonl`)),
    runId: `${incidentId}-r${incident.attempts}`,
  };
}
