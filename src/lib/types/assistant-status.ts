export type ChatFailureCode =
  | "AI_DAILY_LIMIT"
  | "AI_DISABLED"
  | "AI_UNAVAILABLE";

export interface AssistantUsage {
  provider: "bedrock" | "mock";
  state:
    | "budget_available"
    | "limit_reached"
    | "disabled"
    | "unavailable"
    | "mock";
  limit: number | null;
  used: number | null;
  remaining: number | null;
  resetsAt: string | null;
}
