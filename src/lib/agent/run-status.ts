import { randomUUID } from "node:crypto";
import { executionSteps, type AgentStep } from "./execution-steps";
import type { ActionExecutionResult } from "@/lib/types/agent";

export interface AgentRunStatus {
  id: string;
  phase:
    | "interpreting"
    | "reading"
    | "planning"
    | "applying"
    | "awaiting_confirmation"
    | "completed"
    | "failed";
  steps: AgentStep[];
  updatedAt: number;
}
const shared = globalThis as typeof globalThis & {
  kfcAgentRuns?: Map<string, AgentRunStatus>;
};
const runs: Map<string, AgentRunStatus> = (shared.kfcAgentRuns ??= new Map<
  string,
  AgentRunStatus
>());
const ttl = 5 * 60 * 1000;

function expire() {
  const now = Date.now();
  for (const [owner, run] of runs)
    if (now - run.updatedAt > ttl) runs.delete(owner);
}
export function startAgentRun(owner: string, applying = false): string {
  expire();
  if (runs.size >= 500 && !runs.has(owner))
    runs.delete(runs.keys().next().value!);
  const id = randomUUID();
  runs.set(owner, {
    id,
    phase: applying ? "applying" : "interpreting",
    steps: [],
    updatedAt: Date.now(),
  });
  return id;
}
export function updateAgentRun(
  owner: string,
  id: string,
  phase: AgentRunStatus["phase"],
  results: ActionExecutionResult[] = [],
) {
  const current = runs.get(owner);
  if (!current || current.id !== id) return;
  runs.set(owner, {
    ...current,
    phase,
    steps: [...current.steps, ...executionSteps(results)].slice(-10),
    updatedAt: Date.now(),
  });
}
export function readAgentRun(owner: string): AgentRunStatus | null {
  expire();
  const run = runs.get(owner);
  return run ? { ...run, steps: run.steps.map((step) => ({ ...step })) } : null;
}
