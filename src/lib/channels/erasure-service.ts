import { randomUUID } from "node:crypto";
import type { RepositorySet } from "@/lib/db/repositories/repositories";
import { isActiveOrder } from "@/lib/privacy/erasure";
import type { ChannelId } from "./types";

/** Lịch sử chat và memory được giữ tối đa 90 ngày kể từ tin cuối của khách (C-DP-5). */
import { RETENTION_DAYS } from "@/lib/privacy/retention";
export { RETENTION_DAYS };

export interface ErasureResult {
  sessions: number;
  orders: number;
}

/**
 * Quyền xoá dữ liệu của khách (docs/compliance.md: C-DP-3, C-DP-5).
 * - Xoá: trạng thái hội thoại (có số WhatsApp), mọi phiên/tin nhắn/ngữ cảnh chat, món trong giỏ.
 * - Ẩn danh: đơn đã đặt chuyển sang mã `erased_…`, bỏ tên, số điện thoại, địa chỉ, ghi chú, đánh giá;
 *   gợi ý "đặt lại như lần trước" không còn thấy các đơn này.
 * - Giữ: nhật ký tuân thủ (chỉ có mã băm và mã lý do) làm bằng chứng.
 * Không xoá khi khách còn đơn đang xử lý (bếp cần thông tin để giao/nhận món); người gọi phải kiểm `activeOrders` trước.
 */
export class CustomerErasureService {
  constructor(
    private repositories: Pick<RepositorySet, "channelRepository" | "sessionRepository" | "orderRepository" | "cartRepository">,
    private now: () => Date = () => new Date(),
  ) {}

  /** Số đơn của khách chưa hoàn tất hoặc chưa huỷ. */
  async activeOrders(userId: string): Promise<number> {
    return (await this.repositories.orderRepository.getUserOrders(userId)).filter(isActiveOrder).length;
  }

  async erase(channel: ChannelId, customerId: string, detail = "customer_request"): Promise<ErasureResult> {
    const { channelRepository, sessionRepository, orderRepository, cartRepository } = this.repositories;
    const orders = await orderRepository.updateOrdersForErasure(customerId, `erased_${randomUUID()}`);
    const sessions = await sessionRepository.removeUserSessions(customerId);
    const cart = await cartRepository.getActiveCart(customerId);
    if (cart) await cartRepository.clearCart(cart.id);
    await channelRepository.removeConversationState(channel, customerId);
    await channelRepository.appendComplianceEvent({
      id: randomUUID(), at: this.now().toISOString(), channel, customerId, type: "ERASURE_COMPLETED", detail,
    });
    return { sessions, orders };
  }

  /**
   * Dọn hội thoại không có tin mới quá RETENTION_DAYS ngày (chạy định kỳ: scripts/purge-expired.cjs).
   * Khách còn đơn đang xử lý được giữ lại tới lần chạy sau.
   */
  async purgeExpired(
    channel: ChannelId = "whatsapp",
    days = RETENTION_DAYS,
    options: { dryRun?: boolean } = {},
  ): Promise<{ erased: number; kept: number; dryRun: boolean }> {
    const cutoff = this.now().getTime() - days * 24 * 60 * 60 * 1000;
    const states = await this.repositories.channelRepository.listConversationStates(channel, 1000);
    let erased = 0, kept = 0;
    for (const state of states) {
      if (Date.parse(state.lastInboundAt) >= cutoff) continue;
      if (await this.activeOrders(state.customerId)) { kept++; continue; }
      if (!options.dryRun) await this.erase(channel, state.customerId, `retention_${days}d`);
      erased++;
    }
    return { erased, kept, dryRun: !!options.dryRun };
  }
}
