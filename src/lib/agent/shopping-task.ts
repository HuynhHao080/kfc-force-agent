import { randomUUID } from "node:crypto";
import { z } from "zod";
import { normalizeVietnamese } from "@/lib/menu-search";
import { calculateCartTotals, type CartItem } from "@/lib/types/cart";
import type { AgentResponse, ProposedAction } from "@/lib/types/agent";
import type { MenuItem } from "@/lib/types/menu";
import { writtenNumber } from "./providers/mock-message";
import { COUNT_WORD_VALUES } from "@/lib/semantic/vocabulary";

const taskSchema = z.object({
  id: z.string().uuid(),
  maxCartTotalVnd: z.number().int().positive().max(1000000000).nullable(),
  status: z.enum(["planning", "proposed", "approved", "needs_input"]),
  selection: z
    .array(
      z.object({
        itemId: z.string().min(1),
        quantity: z.number().int().min(1).max(100),
      }),
    )
    .max(20),
  updatedAt: z.string().datetime(),
});
export type ShoppingTask = z.infer<typeof taskSchema>;
export function readShoppingTask(value: unknown): ShoppingTask | null {
  return value == null ? null : taskSchema.parse(value);
}

/** Validate the model's budget interpretation against an exact user quote. */
export function budgetEvidenceMatches(
  message: string,
  evidence: string | undefined,
  amount: number,
): boolean {
  if (
    !evidence ||
    !message.normalize("NFC").includes(evidence.normalize("NFC"))
  )
    return false;
  const text = normalizeVietnamese(evidence);
  const amounts: number[] = [];
  const raw = evidence.normalize("NFC").toLowerCase();
  for (const match of raw.matchAll(
    /(?<![\p{L}\p{N}])([0-9]{1,3}(?:\s+[0-9]{3})+|[0-9]+(?:[.,][0-9]+)*)\s*(triệu|trieu|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnd|đ)?(?![\p{L}\p{N}])/gu,
  )) {
    const unit = normalizeVietnamese(match[2] ?? "");
    const multiplier =
      unit === "trieu"
        ? 1000000
        : ["k", "nghin", "ngan"].includes(unit)
          ? 1000
          : 1;
    const digits = match[1].replace(/\s/g, "");
    const grouped = /^[0-9]{1,3}(?:[.,][0-9]{3})+$/.test(digits);
    const value =
      Number(grouped ? digits.replace(/[.,]/g, "") : digits.replace(",", ".")) *
      multiplier;
    if (Number.isSafeInteger(value)) amounts.push(value);
  }
  const words = [...COUNT_WORD_VALUES.keys(), "tram", "linh", "le"].join("|");
  const wordMoney = new RegExp(
    "\\b((?:" + words + ")(?: (?:" + words + "))*) (nghin|ngan|trieu|dong)\\b",
    "g",
  );
  for (const match of text.matchAll(wordMoney)) {
    const value = writtenNumber(match[1]);
    if (value !== undefined)
      amounts.push(
        value *
          (match[2] === "trieu" ? 1000000 : match[2] === "dong" ? 1 : 1000),
      );
  }
  return (
    amounts.length === 1 &&
    amounts[0] === amount &&
    !/[-−–]\s*[0-9]/u.test(raw) &&
    !/\bam\b/.test(text)
  );
}
export function updateShoppingTask(
  current: ShoppingTask | null,
  response: AgentResponse,
  message: string,
): ShoppingTask {
  let budget = current?.maxCartTotalVnd ?? null;
  if (
    response.taskBudgetVnd !== undefined &&
    response.taskBudgetVnd !== budget
  ) {
    if (
      !budgetEvidenceMatches(
        message,
        response.budgetEvidence,
        response.taskBudgetVnd,
      )
    )
      throw new Error("TASK_BUDGET_NEEDS_CLARIFICATION");
    budget = response.taskBudgetVnd;
  }
  return {
    id: current?.id ?? randomUUID(),
    maxCartTotalVnd: budget,
    selection: current?.selection ?? [],
    status: "planning",
    updatedAt: new Date().toISOString(),
  };
}
export function shoppingTaskContext(
  task: ShoppingTask | null,
  menu: MenuItem[],
): string {
  if (!task) return "SHOPPING_TASK_JSON:null";
  return (
    "SHOPPING_TASK_JSON:" +
    JSON.stringify({
      maxCartTotalVnd: task.maxCartTotalVnd,
      status: task.status,
      previousSelection: task.selection.map((selected) => {
        const item = menu.find(
          (item) =>
            item.id === selected.itemId && item.isActive && item.isAvailable,
        );
        return item
          ? {
              itemId: item.id,
              name: item.name,
              priceVnd: item.price,
              quantity: selected.quantity,
            }
          : { itemId: selected.itemId, available: false };
      }),
    })
  );
}

/** Simulate supported cart actions using current prices and owned line IDs. */
export function projectedCartTotal(
  actions: ProposedAction[],
  cart: CartItem[],
  menu: MenuItem[],
): number | null {
  const lines = cart.map((item) => ({
    id: item.id,
    menuItemId: item.menuItemId,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    options: item.options ?? {},
  }));
  for (const action of actions) {
    const id = String(
      action.parameters.itemId ?? action.parameters.menuItemId ?? "",
    );
    if (action.type === "CLEAR_CART") {
      lines.length = 0;
      continue;
    }
    if (action.type === "ADD_TO_CART") {
      const item = menu.find(
        (item) => item.id === id && item.isActive && item.isAvailable,
      );
      const quantity = action.parameters.quantity ?? 1;
      if (
        !item ||
        typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 100 ||
        Object.keys(action.parameters.options ?? {}).length
      )
        return null;
      const line = lines.find(
        (line) => line.menuItemId === id && !Object.keys(line.options).length,
      );
      if (line) {
        if (line.quantity + quantity > 100) return null;
        line.quantity += quantity;
      } else
        lines.push({
          id: `projected_${lines.length}`,
          menuItemId: id,
          unitPrice: item.price,
          quantity,
          options: {},
        });
      continue;
    }
    const index = lines.findIndex((line) => line.id === id);
    if (action.type === "REMOVE_FROM_CART") {
      if (index < 0) return null;
      lines.splice(index, 1);
      continue;
    }
    if (action.type === "UPDATE_CART") {
      const quantity = action.parameters.quantity;
      if (
        index < 0 ||
        typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 100
      )
        return null;
      lines[index].quantity = quantity;
      continue;
    }
    return null;
  }
  return calculateCartTotals(lines).total;
}

/**
 * An edit may name the menu item instead of the cart line; the policy engine accepts either. Map it to the one cart line
 * holding that item so the projection reads the same line the policy would change.
 */
function onCartLines(actions: ProposedAction[], cart: CartItem[]): ProposedAction[] {
  return actions.map((action) => {
    if (action.type !== "REMOVE_FROM_CART" && action.type !== "UPDATE_CART") return action;
    const id = String(action.parameters.itemId ?? "");
    if (cart.some((line) => line.id === id)) return action;
    const lines = cart.filter((line) => line.menuItemId === id);
    return lines.length === 1 ? { ...action, parameters: { ...action.parameters, itemId: lines[0].id } } : action;
  });
}

/** Cart total once the customer confirms these changes; undefined when it cannot be computed. */
export function totalAfterChanges(actions: ProposedAction[], cart: CartItem[], menu: MenuItem[]): number | undefined {
  return projectedCartTotal(onCartLines(actions, cart), cart, menu) ?? undefined;
}

/**
 * R-BUDGET-01 (docs/business-rules.md): a proposal may not raise the cart total above the customer's explicit budget.
 * A change that does not raise the total (removing a line, lowering a count) is always allowed, even when the cart is
 * already over budget. `raises` says whether the change raises the total, so a confirmation can be bound to the budget.
 */
export function budgetIncreaseCheck(
  budget: number,
  actions: ProposedAction[],
  cart: CartItem[],
  menu: MenuItem[],
): { violation: string | null; raises: boolean } {
  const mapped = onCartLines(actions, cart);
  const before = projectedCartTotal([], cart, menu) ?? 0;
  const after = projectedCartTotal(mapped, cart, menu);
  if (after === null) {
    const adds = mapped.some((action) => action.type === "ADD_TO_CART");
    return { violation: adds ? taskBudgetViolation(budget, mapped, cart, menu) : null, raises: adds };
  }
  const raises = after > before;
  return { violation: raises && after > budget ? taskBudgetViolation(budget, mapped, cart, menu) : null, raises };
}

export function taskBudgetViolation(
  budget: number | null,
  actions: ProposedAction[],
  cart: CartItem[],
  menu: MenuItem[],
): string | null {
  if (budget === null || !actions.length) return null;
  const projected = projectedCartTotal(actions, cart, menu);
  if (projected === null)
    return "Mình chưa tính được tổng giỏ sau thay đổi này. Bạn hãy kiểm tra lại món và số lượng nhé.";
  if (projected <= budget) return null;
  const money = (value: number) =>
    new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
    }).format(value);
  return `Tổng giỏ sau phương án là ${money(projected)}, vượt ngân sách ${money(budget)}. Bạn có thể chọn món khác hoặc nêu mức ngân sách mới.`;
}
