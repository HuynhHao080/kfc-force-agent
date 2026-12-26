import type { ChannelStateService } from "./state-service";
import type { OutboundMessage } from "./types";
import { orderCode } from "./checkout-flow";
import { BUTTON, fitsButtonId } from "./messages";
import { createOutboundGuard, type ChannelTransport } from "./outbound-guard";
import type { OutboundPolicy } from "./whatsapp/config";
import { maskChannelExternalId } from "./identity-display";
import { channelOfCustomerId, type ChatAppChannel } from "./channel-ids";

/** Giữ để tương thích: cửa sổ 24 giờ nay do Outbound Guard kiểm (C-WA-4). */
export { CUSTOMER_SERVICE_WINDOW_MS } from "./outbound-guard";

export interface OrderStatusUpdate {
  id: string;
  userId: string;
  status: string;
  fulfillment?: "pickup" | "delivery";
  /** Quán khách đã chọn, theo bản chụp trong đơn. Không có khi đơn vào điểm nhận món chung. */
  store?: { name: string; address: string };
  /** Lý do huỷ admin nhập (hiển thị cho khách). */
  cancellationReason?: string;
}

export function orderStatusMessage(order: OrderStatusUpdate, channel: ChatAppChannel = "whatsapp"): OutboundMessage | null {
  const code = orderCode(order.id);
  const place = channel === "telegram" && order.store ? `${order.store.name}, ${order.store.address} để` : "quầy";
  const text = {
    PREPARING: `Đơn ${code} đang được chuẩn bị.`,
    READY: order.fulfillment === "delivery" ? `Đơn ${code} đã sẵn sàng và sắp được giao.` : `Đơn ${code} đã sẵn sàng, mời bạn đến ${place} nhận món.`,
    DELIVERING: `Đơn ${code} đang được giao tới bạn.`,
    COMPLETED: `Đơn ${code} đã hoàn tất. Cảm ơn bạn đã đặt món!`,
    CANCELLED: `Đơn ${code} đã bị huỷ${order.cancellationReason ? `: ${order.cancellationReason}` : "."}`,
  }[order.status];
  if (!text) return null;
  // Khách quen đặt lại ngay từ tin này. Chỉ Telegram: WhatsApp chưa có luồng đặt món bằng nút.
  const again = BUTTON.again(order.id);
  if (order.status === "COMPLETED" && channel === "telegram" && fitsButtonId(again))
    return { kind: "buttons", text, buttons: [{ id: again, title: "Đặt lại đơn này" }] };
  return { kind: "text", text };
}

/**
 * Báo khách kênh chat (WhatsApp: userId wa_…, Telegram: tg_…) khi đơn đổi trạng thái, qua transport của đúng kênh đó.
 * Tin đi qua Outbound Guard: ngoài 24 giờ (C-WA-4), khách đã "dừng" (C-WA-3) hay ngoài allowlist (C-WA-2) đều bị chặn
 * và ghi OUTBOUND_BLOCKED. Không bao giờ làm hỏng việc chuyển trạng thái: lỗi chỉ được ghi log (mã khách đã che).
 */
export async function notifyOrderStatus(
  deps: {
    /** Kênh của transport này; khách của kênh khác (hoặc khách web) bị bỏ qua. Mặc định WhatsApp (người gọi cũ). */
    channel?: ChatAppChannel;
    states: Pick<ChannelStateService, "get" | "recordEvent">; sender: ChannelTransport; policy?: OutboundPolicy; now?: () => Date;
  },
  order: OrderStatusUpdate,
): Promise<"sent" | "other_channel" | "no_message" | "outside_window" | "opted_out" | "blocked" | "failed"> {
  const channel = deps.channel ?? "whatsapp";
  if (channelOfCustomerId(order.userId) !== channel) return "other_channel";
  const message = orderStatusMessage(order, channel);
  if (!message) return "no_message";
  try {
    const state = await deps.states.get(channel, order.userId);
    if (!state) return "other_channel";
    const guard = createOutboundGuard({ transport: deps.sender, policy: deps.policy, events: { record: (event) => deps.states.recordEvent(event) }, now: deps.now });
    const sent = await guard.send(state, message);
    if (sent.ok) return "sent";
    if (sent.blocked) return sent.blocked === "C-WA-4" ? "outside_window" : sent.blocked === "C-WA-3" ? "opted_out" : "blocked";
    console.error("channel_order_notice_failed", JSON.stringify({
      status: order.status, channel, to: maskChannelExternalId(channel, state.externalUserId),
    }));
    return "failed";
  } catch (error) {
    console.error("channel_order_notice_failed", error instanceof Error ? error.name : "unknown");
    return "failed";
  }
}
