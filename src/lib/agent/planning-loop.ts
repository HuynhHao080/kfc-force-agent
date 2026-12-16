import { randomUUID } from "node:crypto";
import {
  validateAgentResponse,
  type AgentResponse,
  type ProposedAction,
  type ActionExecutionResult,
} from "@/lib/types/agent";
import type { LLMError, LLMResult } from "./providers/llm-provider";

const readTypes = new Set([
  "SEARCH_MENU",
  "LIST_MENU",
  "GET_MENU_ITEM",
  "VIEW_CART",
]);

/** Only public product data and cart amounts may be returned to the model. */
export function toolObservations(execution: ActionExecutionResult[]) {
  return execution.map((entry) => {
    const data =
      entry.executed &&
      readTypes.has(entry.actionType) &&
      entry.data &&
      typeof entry.data === "object"
        ? (entry.data as {
            items?: unknown[];
            item?: unknown;
            cart?: { total?: unknown };
          })
        : {};
    const products = [
      ...(Array.isArray(data.items) ? data.items : []),
      data.item,
    ]
      .filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === "object",
      )
      .slice(0, 6)
      .map((item) => ({
        itemId:
          typeof item.menuItemId === "string"
            ? item.menuItemId
            : entry.actionType !== "VIEW_CART" && typeof item.id === "string"
              ? item.id
              : undefined,
        name: (typeof item.nameSnapshot === "string"
          ? item.nameSnapshot
          : typeof item.name === "string"
            ? item.name
            : ""
        ).slice(0, 200),
        priceVnd:
          typeof item.unitPrice === "number"
            ? item.unitPrice
            : typeof item.price === "number"
              ? item.price
              : undefined,
        quantity: typeof item.quantity === "number" ? item.quantity : undefined,
        subtotalVnd:
          typeof item.subtotal === "number" ? item.subtotal : undefined,
      }));
    return {
      action: entry.actionType,
      executed: entry.executed,
      decision: entry.decision,
      products,
      resultCount: Array.isArray(data.items)
        ? data.items.length
        : products.length,
      cartTotalVnd:
        typeof data.cart?.total === "number" ? data.cart.total : undefined,
    };
  });
}

interface PlanningResult {
  response: AgentResponse;
  execution: ActionExecutionResult[];
  remainingActions: ProposedAction[];
  error?: LLMError;
  stopped?: string;
}

/** Observe read tools, then ask the model for its next action. Writes return to
 * the normal policy/confirmation path and are never executed by this loop. */
export async function runPlanningLoop({
  initial,
  executeReads,
  next,
  deadline,
}: {
  initial: AgentResponse;
  executeReads: (actions: ProposedAction[]) => Promise<ActionExecutionResult[]>;
  next: (
    observations: ReturnType<typeof toolObservations>,
    timeoutMs: number,
  ) => Promise<LLMResult>;
  deadline: number;
}): Promise<PlanningResult> {
  let current = initial;
  const actions: ProposedAction[] = [];
  const execution: ActionExecutionResult[] = [];
  const seen = new Set<string>();
  const finish = (
    remainingActions: ProposedAction[] = [],
    stopped?: string,
  ): PlanningResult => ({
    response: { ...current, actions: [...actions, ...remainingActions] },
    execution,
    remainingActions,
    stopped,
  });

  for (let modelCalls = 1; modelCalls <= 3; modelCalls++) {
    // Every step gets server-generated IDs, independent of model-chosen IDs.
    let proposed = current.actions.map((action) => ({
      ...action,
      id: randomUUID(),
    }));
    // A plan that mixes reads and writes must observe the reads first. The
    // model proposes writes again after receiving those actual tool results.
    const reads = proposed.filter((action) => readTypes.has(action.type));
    if (current.intent === "SHOPPING_PLAN" && reads.length) proposed = reads;
    if (
      !proposed.length ||
      proposed.some((action) => !readTypes.has(action.type))
    )
      return finish(proposed);
    const fingerprints = proposed.map((action) =>
      JSON.stringify([
        action.type,
        Object.entries(action.parameters).sort(([a], [b]) =>
          a.localeCompare(b),
        ),
      ]),
    );
    if (
      fingerprints.some((key) => seen.has(key)) ||
      new Set(fingerprints).size !== fingerprints.length
    )
      return finish(
        [],
        "Agent đã dừng vì bước tra cứu bị lặp. Bạn có thể xem các kết quả đã tìm được.",
      );
    if (actions.length + proposed.length > 6 || Date.now() >= deadline)
      return finish(
        [],
        "Agent đã đạt giới hạn xử lý của lượt này. Bạn hãy xem kết quả hoặc bổ sung yêu cầu để tiếp tục.",
      );
    fingerprints.forEach((key) => seen.add(key));
    const observed = await executeReads(proposed);
    actions.push(...proposed);
    execution.push(...observed);
    if (observed.some((entry) => !entry.executed || entry.decision !== "ALLOW"))
      return finish(
        [],
        "Một bước tra cứu chưa thành công. Agent đã dừng để bạn kiểm tra kết quả.",
      );
    if (current.intent !== "SHOPPING_PLAN") return finish();
    const remainingTime = deadline - Date.now();
    if (modelCalls === 3 || remainingTime < 500)
      return finish(
        [],
        "Agent đã đạt giới hạn xử lý của lượt này. Bạn hãy xem kết quả hoặc bổ sung yêu cầu để tiếp tục.",
      );
    let result: LLMResult;
    try {
      result = await next(
        toolObservations(execution),
        Math.min(15000, remainingTime),
      );
    } catch {
      return {
        ...finish(),
        error: { type: "planning_error", message: "Planning provider failed." },
      };
    }
    if (!result.success) return { ...finish(), error: result.error };
    try {
      current = validateAgentResponse(result.response);
    } catch {
      return {
        ...finish(),
        error: {
          type: "validation_error",
          message: "Invalid planning response.",
        },
      };
    }
  }
  return finish();
}
