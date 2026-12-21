import type { ChannelStateService } from "./state-service";
import type { OutboundMessage } from "./types";
import { orderCode } from "./checkout-flow";
import { createOutboundGuard, type ChannelTransport } from "./outbound-guard";
import type { OutboundPolicy } from "./whatsapp/config";
import { maskExternalId } from "@/lib/privacy";

/** Giữ để tương thích: cửa sổ 24 giờ nay do Outbound Guard kiểm (C-WA-4). */
export { CUSTOMER_SERVICE_WINDOW_MS } from "./outbound-guard";

export interface OrderStatusUpdate {
  id: string;
  userId: string;
  status: string;
  fulfillment?: "pickup" | "delivery";
  /** Lý do huỷ admin nhập (hiển thị cho khách). */
  cancellationReason?: string;
}

export function orderStatusMessage(order: OrderStatusUpdate): OutboundMessage | null {
  const code = orderCode(order.id);
  const text = {
    PREPARING: `Đơn ${code} đang được chuẩn bị.`,
    READY: order.fulfillment === "delivery" ? `Đơn ${code} đã sẵn sàng và sắp được giao.` : `Đơn ${code} đã sẵn sàng, mời bạn đến quầy nhận món.`,
    DELIVERING: `Đơn ${code} đang được giao tới bạn.`,
    COMPLETED: `Đơn ${code} đã hoàn tất. Cảm ơn bạn đã đặt món!`,
    CANCELLED: `Đơn ${code} đã bị huỷ${order.cancellationReason ? `: ${order.cancellationReason}` : "."}`,
  }[order.status];
  return text ? { kind: "text", text } : null;
}

/**
 * Báo khách WhatsApp khi đơn đổi trạng thái. Chỉ áp dụng cho khách WhatsApp (userId wa_…).
 * Tin đi qua Outbound Guard: ngoài 24 giờ (C-WA-4), khách đã "dừng" (C-WA-3) hay ngoài allowlist (C-WA-2) đều bị chặn
 * và ghi OUTBOUND_BLOCKED. Không bao giờ làm hỏng việc chuyển trạng thái: lỗi chỉ được ghi log (số đã che).
 */
export async function notifyOrderStatus(
  deps: { states: Pick<ChannelStateService, "get" | "recordEvent">; sender: ChannelTransport; policy?: OutboundPolicy; now?: () => Date },
  order: OrderStatusUpdate,
): Promise<"sent" | "not_whatsapp" | "no_message" | "outside_window" | "opted_out" | "blocked" | "failed"> {
  if (!order.userId.startsWith("wa_")) return "not_whatsapp";
  const message = orderStatusMessage(order);
  if (!message) return "no_message";
  try {
    const state = await deps.states.get("whatsapp", order.userId);
    if (!state) return "not_whatsapp";
    const guard = createOutboundGuard({ transport: deps.sender, policy: deps.policy, events: { record: (event) => deps.states.recordEvent(event) }, now: deps.now });
    const sent = await guard.send(state, message);
    if (sent.ok) return "sent";
    if (sent.blocked) return sent.blocked === "C-WA-4" ? "outside_window" : sent.blocked === "C-WA-3" ? "opted_out" : "blocked";
    console.error("channel_order_notice_failed", JSON.stringify({ status: order.status, to: maskExternalId(state.externalUserId) }));
    return "failed";
  } catch (error) {
    console.error("channel_order_notice_failed", error instanceof Error ? error.name : "unknown");
    return "failed";
  }
}
