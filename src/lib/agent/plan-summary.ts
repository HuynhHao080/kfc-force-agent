import type { ProposedAction, ActionExecutionResult } from "@/lib/types/agent";
import type { MenuItem } from "@/lib/types/menu";
import type { ChatProduct } from "@/lib/types/chat-product";
import { chatProducts, resultProductIds } from "./chat-products";

export interface AgentPlanSummary {
  budgetVnd?: number;
  projectedCartTotalVnd?: number;
  items: (ChatProduct & { quantity: number })[];
  totalVnd: number;
  checkedProducts: number;
  reason?: string;
}
export function buildPlanSummary(
  actions: ProposedAction[],
  execution: ActionExecutionResult[],
  menu: MenuItem[],
): AgentPlanSummary | undefined {
  if (
    !actions.length ||
    actions.some((action) => action.type !== "ADD_TO_CART")
  )
    return;
  const items: AgentPlanSummary["items"] = [];
  for (const action of actions) {
    const product = chatProducts(
      [String(action.parameters.itemId ?? action.parameters.menuItemId ?? "")],
      menu,
    )[0];
    const quantity = action.parameters.quantity;
    if (
      !product ||
      typeof quantity !== "number" ||
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > 100
    )
      return;
    items.push({ ...product, quantity });
  }
  const checked = chatProducts(resultProductIds(execution), menu);
  const cheapest =
    items.length === 1 &&
    checked.length > 1 &&
    items[0].price === Math.min(...checked.map((item) => item.price));
  return {
    items,
    totalVnd: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    checkedProducts: checked.length,
    reason: cheapest
      ? `Mức giá mỗi phần thấp nhất trong ${checked.length} món đã tra.`
      : undefined,
  };
}
export function planReply(plan: AgentPlanSummary): string {
  const selection =
    plan.items.length === 1
      ? `${plan.items[0].quantity} phần ${plan.items[0].name}`
      : `${plan.items.length} món`;
  return [
    `Mình đề xuất ${selection}, tạm tính ${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(plan.totalVnd)}.`,
    plan.reason,
    plan.budgetVnd !== undefined && plan.projectedCartTotalVnd !== undefined
      ? `Tổng giỏ sau phương án ${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(plan.projectedCartTotalVnd)}, trong ngân sách ${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(plan.budgetVnd)}.`
      : undefined,
    "Bạn xem phương án bên dưới rồi duyệt để thêm vào giỏ.",
  ]
    .filter(Boolean)
    .join("\n");
}
