import type { ActionExecutionResult, ActionType } from "@/lib/types/agent";

export interface AgentStep {
  action: ActionType;
  status: "completed" | "awaiting_confirmation" | "blocked";
}

/** A customer-safe activity record, with no tool payload or private identifiers. */
export function executionSteps(
  execution: ActionExecutionResult[],
): AgentStep[] {
  return execution.slice(0, 10).map((entry) => ({
    action: entry.actionType,
    status: entry.executed
      ? "completed"
      : entry.decision === "REQUIRE_CONFIRMATION"
        ? "awaiting_confirmation"
        : "blocked",
  }));
}
