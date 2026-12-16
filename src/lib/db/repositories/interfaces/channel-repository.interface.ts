import type { ChannelId, ComplianceEvent, ConversationState } from "@/lib/channels/types";

export interface ChannelRepository {
  getConversationState(channel: ChannelId, customerId: string): Promise<ConversationState | null>;
  /**
   * Ghi có điều kiện (compare-and-set): `expectedRevision` null nghĩa là chưa có bản ghi;
   * khác revision đang lưu thì ném DomainError "CHANNEL_STATE_CHANGED" (409) và không ghi.
   */
  saveConversationState(state: ConversationState, expectedRevision: string | null): Promise<void>;
  /** Hội thoại của một kênh, tin gần nhất trước (màn Hội thoại của nhân viên). */
  listConversationStates(channel: ChannelId, limit: number): Promise<ConversationState[]>;
  /** Nhật ký tuân thủ (docs/compliance.md): chỉ thêm, không sửa. Không chứa dữ liệu cá nhân thô. */
  appendComplianceEvent(event: ComplianceEvent): Promise<void>;
  /** Sự kiện của một khách, mới nhất trước. */
  listComplianceEvents(channel: ChannelId, customerId: string, limit: number): Promise<ComplianceEvent[]>;
  /** Quyền xoá dữ liệu (C-DP-3, C-DP-5): xoá trạng thái hội thoại (kể cả số WhatsApp). Nhật ký tuân thủ được giữ (chỉ có mã băm). */
  removeConversationState(channel: ChannelId, customerId: string): Promise<void>;
}
