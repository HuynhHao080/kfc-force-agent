import { randomUUID } from "node:crypto";
import { z } from "zod";
import { orderCode } from "@/lib/channels/checkout-flow";
import { orderStatusLabels } from "@/lib/order-workflow";
import { normalizeVietnamese } from "@/lib/services/menu-service";
import { money } from "@/lib/storefront-types";
import type { Order } from "@/lib/types/order";
import { CONFIRMATION_TTL_MS, type PendingConfirmation } from "./confirmation";

/**
 * Khách tự huỷ đơn qua chat (R-ORDER-04, B6 trong kế hoạch).
 *
 * Model không tham gia: server nhận câu "huỷ đơn", tự tìm đơn của đúng khách còn ở CONFIRMED
 * (bếp chưa bắt đầu làm) và đưa ra một xác nhận dùng chung nút "Xác nhận thao tác" của đề xuất giỏ.
 * Khi khách bấm, `CheckoutService.cancel` kiểm lại chủ đơn và trạng thái; repository chỉ ghi nếu đơn
 * vẫn ở CONFIRMED, nên nếu bếp vừa chuyển sang PREPARING thì lệnh huỷ bị từ chối.
 */
export const PendingOrderCancelSchema = z.object({
  confirmationId: z.string().uuid(),
  orderId: z.string().min(1).max(100),
  orderUpdatedAt: z.string().min(1),
});
export type PendingOrderCancel = z.infer<typeof PendingOrderCancelSchema>;

/** Đề xuất huỷ đơn đang chờ: chỉ hợp lệ khi `pendingConfirmation` còn hạn và trỏ đúng đề xuất này. */
export function readPendingOrderCancel(context?: Record<string, unknown>): PendingOrderCancel | null {
  const parsed = PendingOrderCancelSchema.safeParse(context?.pendingOrderCancel);
  return parsed.success ? parsed.data : null;
}

const NEGATED = /\b(?:khong|dung|chua|ko|k)\s+(?:muon\s+|can\s+)?(?:huy|cancel)\b/;
const CANCEL_ORDER = /\b(?:huy|cancel)\s+(?:cai\s+|luon\s+)?(?:don|order)\b/;

/** Câu khách có phải yêu cầu huỷ đơn đã đặt không. "Huỷ chốt đơn" là bỏ bước chốt đơn, không phải huỷ đơn. */
export interface CancelOrderRequest {
  /** Các chuỗi 8 ký tự hex trong câu, dạng mã đơn "#XXXXXXXX" (mã đơn có thể toàn số nên không đoán theo dạng chữ). */
  codes: string[];
  /** Khách viết rõ "#XXXXXXXX": nếu không khớp đơn nào thì báo không tìm thấy thay vì tự chọn đơn khác. */
  explicit: boolean;
}

export function cancelOrderRequest(message: string): CancelOrderRequest | null {
  const text = normalizeVietnamese(message);
  if (!CANCEL_ORDER.test(` ${text} `) || NEGATED.test(` ${text} `) || /\bhuy\s+chot\s+don\b/.test(text)) return null;
  const codes = [...message.matchAll(/(?:^|[^0-9a-z])#?\s*([0-9a-f]{8})(?![0-9a-z])/gi)].map((match) => `#${match[1].toUpperCase()}`);
  return { codes: [...new Set(codes)], explicit: /#\s*[0-9a-f]{8}(?![0-9a-z])/i.test(message) };
}

export type OrderCancelPlan =
  | { kind: "propose"; order: Order; itemCount: number; reply: string; confirmation: PendingConfirmation; pending: PendingOrderCancel }
  | { kind: "reply"; reply: string };

/** Chọn đơn để huỷ trong các đơn của khách, hoặc giải thích vì sao chưa huỷ được. Không ghi gì. */
export function planOrderCancel(
  request: CancelOrderRequest,
  orders: Order[],
  itemCounts: Map<string, number>,
  now = Date.now(),
): OrderCancelPlan {
  const newestFirst = [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const named = newestFirst.find((entry) => request.codes.includes(orderCode(entry.id)));
  if (named) return named.status === "CONFIRMED" ? propose(named, itemCounts, now) : { kind: "reply", reply: notCancellable(named) };
  if (request.explicit)
    return { kind: "reply", reply: `Mình không tìm thấy đơn ${request.codes[0]} của bạn. Bạn kiểm tra lại mã đơn giúp mình nhé.` };
  const cancellable = newestFirst.filter((order) => order.status === "CONFIRMED");
  if (cancellable.length === 1) return propose(cancellable[0], itemCounts, now);
  if (cancellable.length > 1)
    return {
      kind: "reply",
      reply: `Bạn có ${cancellable.length} đơn còn huỷ được: ${cancellable.map((order) => `${orderCode(order.id)} (${money(order.total)})`).join(", ")}. Bạn muốn huỷ đơn nào? Nhắn "huỷ đơn" kèm mã đơn, ví dụ "huỷ đơn ${orderCode(cancellable[0].id)}".`,
    };
  const active = newestFirst.find((order) => order.status !== "COMPLETED" && order.status !== "CANCELLED");
  if (active) return { kind: "reply", reply: notCancellable(active) };
  return { kind: "reply", reply: "Bạn chưa có đơn nào đang chờ để huỷ." };
}

function notCancellable(order: Order): string {
  const code = orderCode(order.id);
  if (order.status === "CANCELLED") return `Đơn ${code} đã được huỷ rồi.`;
  if (order.status === "COMPLETED") return `Đơn ${code} đã hoàn tất nên không huỷ được nữa.`;
  return `Đơn ${code} đang ở bước "${orderStatusLabels[order.status]}", bếp đã bắt đầu làm nên mình không huỷ qua chat được. Bạn nhắn "gặp nhân viên" nếu cần hỗ trợ.`;
}

function propose(order: Order, itemCounts: Map<string, number>, now: number): OrderCancelPlan {
  const code = orderCode(order.id);
  const itemCount = itemCounts.get(order.id) ?? 0;
  const confirmation: PendingConfirmation = {
    id: randomUUID(),
    expiresAt: new Date(now + CONFIRMATION_TTL_MS).toISOString(),
    summary: [`Huỷ đơn ${code}: ${itemCount} món, ${money(order.total)}`],
  };
  return {
    kind: "propose",
    order,
    itemCount,
    confirmation,
    pending: { confirmationId: confirmation.id, orderId: order.id, orderUpdatedAt: order.updatedAt },
    reply: `Bạn muốn huỷ đơn ${code} (${itemCount} món, ${money(order.total)})? Đơn chỉ huỷ được khi bếp chưa bắt đầu làm. Bấm "Xác nhận thao tác" để huỷ, hoặc bỏ qua để giữ đơn.`,
  };
}

export const ORDER_CANCELLED_REPLY = (order: Pick<Order, "id">) => `Đã huỷ đơn ${orderCode(order.id)}. Bếp sẽ không làm đơn này.`;
export const ORDER_CANCEL_TOO_LATE = (order: Pick<Order, "id">) =>
  `Bếp vừa bắt đầu làm đơn ${orderCode(order.id)} nên mình không huỷ được nữa. Bạn nhắn "gặp nhân viên" nếu cần hỗ trợ.`;
