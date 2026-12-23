import { randomUUID } from "node:crypto";
import { DomainError } from "@/lib/domain-error";
import type { ChannelRepository } from "@/lib/db/repositories/interfaces/channel-repository.interface";
import type { ChannelId, ComplianceEvent, ConversationState } from "./types";

/** Trường worker được đổi: bước chốt đơn và các mốc tuân thủ (docs/compliance.md). */
export type StateChangeField = "checkout" | "lastOrder" | "noticeShownAt" | "optedOutAt" | "humanRequestedAt" | "failedTurns" | "erasure" | "agentUsage" | "savedContact" | "lastTap";

export class ChannelStateService {
  constructor(private repository: ChannelRepository, private now: () => Date = () => new Date()) {}

  get(channel: ChannelId, customerId: string): Promise<ConversationState | null> {
    return this.repository.getConversationState(channel, customerId);
  }

  /** Ghi một sự kiện tuân thủ (chỉ thêm). `detail` chỉ là mã lý do, không chứa dữ liệu cá nhân. */
  async recordEvent(event: Omit<ComplianceEvent, "id" | "at">): Promise<void> {
    await this.repository.appendComplianceEvent({ ...event, id: randomUUID(), at: this.now().toISOString() });
  }

  events(channel: ChannelId, customerId: string, limit = 50): Promise<ComplianceEvent[]> {
    return this.repository.listComplianceEvents(channel, customerId, Math.min(Math.max(limit, 1), 200));
  }

  /**
   * Ghi nhận một lượt tin vào: tạo trạng thái ở tin đầu tiên (mode AI), cập nhật thời điểm tin gần nhất
   * (cửa sổ 24 giờ) và tên hiển thị. Ghi compare-and-set; nếu bản ghi vừa bị đổi (ví dụ nhân viên
   * tiếp quản cùng lúc) thì đọc lại và thử một lần nữa, giữ nguyên mode mới nhất.
   */
  async recordInbound(input: {
    channel: ChannelId;
    customerId: string;
    externalUserId: string;
    receivedAt: string;
    profileName?: string;
  }): Promise<ConversationState> {
    for (let attempt = 0; ; attempt++) {
      const current = await this.repository.getConversationState(input.channel, input.customerId);
      const at = this.now().toISOString();
      const lastInboundAt = current && current.lastInboundAt > input.receivedAt ? current.lastInboundAt : input.receivedAt;
      const next: ConversationState = {
        ...(current ?? { channel: input.channel, customerId: input.customerId, mode: "AI" as const, createdAt: at }),
        externalUserId: input.externalUserId,
        lastInboundAt,
        ...(input.profileName ? { profileName: input.profileName } : {}),
        updatedAt: at,
        revision: randomUUID(),
      };
      try {
        await this.repository.saveConversationState(next, current?.revision ?? null);
        return next;
      } catch (error) {
        if (attempt >= 1 || !(error instanceof DomainError) || error.code !== "CHANNEL_STATE_CHANGED") throw error;
      }
    }
  }

  /**
   * Ghi một thay đổi (ví dụ bước chốt đơn) lên bản ghi mới nhất. Compare-and-set; nếu bản ghi vừa bị đổi
   * thì đọc lại, áp lại cùng thay đổi và thử một lần nữa (không ghi đè mode do nhân viên vừa đổi).
   */
  async update(
    channel: ChannelId,
    customerId: string,
    change: (current: ConversationState) => Partial<Pick<ConversationState, StateChangeField>>,
  ): Promise<ConversationState> {
    for (let attempt = 0; ; attempt++) {
      const current = await this.repository.getConversationState(channel, customerId);
      if (!current) throw new DomainError("CHANNEL_STATE_MISSING", "Không tìm thấy hội thoại.", 404);
      const next: ConversationState = { ...current, ...change(current), updatedAt: this.now().toISOString(), revision: randomUUID() };
      // Trường được xoá (undefined) bị bỏ hẳn: DynamoDB không nhận thuộc tính undefined.
      for (const key of Object.keys(next) as (keyof ConversationState)[]) if (next[key] === undefined) delete next[key];
      try {
        await this.repository.saveConversationState(next, current.revision);
        return next;
      } catch (error) {
        if (attempt >= 1 || !(error instanceof DomainError) || error.code !== "CHANNEL_STATE_CHANGED") throw error;
      }
    }
  }
}
