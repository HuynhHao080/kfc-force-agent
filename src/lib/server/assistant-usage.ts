import { readBedrockBudget } from "@/lib/aws/invocation-budget";
import type { AssistantUsage } from "@/lib/types/assistant-status";

export function assistantUsage(): AssistantUsage {
  if ((process.env.AI_PROVIDER || "mock").toLowerCase() !== "bedrock")
    return {
      provider: "mock",
      state: "mock",
      limit: null,
      used: null,
      remaining: null,
      resetsAt: null,
    };
  try {
    const store = (process.env.BEDROCK_BUDGET_STORE || process.env.PERSISTENCE_DRIVER || "local").toLowerCase();
    if (store === "dynamodb") {
      return { provider: "bedrock", state: "unavailable", limit: null, used: null, remaining: null, resetsAt: null };
    }
    const budget = readBedrockBudget();
    return {
      provider: "bedrock",
      state:
        budget.limit === 0
          ? "disabled"
          : budget.remaining === 0
            ? "limit_reached"
            : "budget_available",
      limit: budget.limit,
      used: budget.used,
      remaining: budget.remaining,
      resetsAt: budget.resetsAt,
    };
  } catch {
    return {
      provider: "bedrock",
      state: "unavailable",
      limit: null,
      used: null,
      remaining: null,
      resetsAt: null,
    };
  }
}
