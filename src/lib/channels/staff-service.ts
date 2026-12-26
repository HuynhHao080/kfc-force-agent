import { randomUUID } from "node:crypto";
import { DomainError } from "@/lib/domain-error";
import type { ChannelRepository } from "@/lib/db/repositories/interfaces/channel-repository.interface";
import { CUSTOMER_SERVICE_WINDOW_MS, type OutboundGuard } from "./outbound-guard";
import type { TranscriptEntry, TranscriptPort } from "./transcript";
import type { ChannelId, ComplianceEvent, ConversationState, HandoffEvent } from "./types";
import { maskExternalId } from "@/lib/privacy";
import { channelOfCustomerId, type ChatAppChannel } from "./channel-ids";
import { maskTelegramChatId } from "./telegram/identity";
import { MAX_HANDOFF_EVENTS } from "./state-service";

/** Thông tin nhân viên cần; số WhatsApp và chat id Telegram chỉ hiện dạng che. */
export interface ConversationSummary {
  channel: ChannelId;
  customerId: string;
  contact: string;
  profileName?: string;
  mode: "AI" | "HUMAN";
  takenOverBy?: string;
  takenOverAt?: string;
  lastInboundAt: string;
  /** Còn trong 24 giờ kể từ tin gần nhất của khách: WhatsApp chỉ cho nhắn tin thường trong cửa sổ này. Kênh khác luôn true. */
  withinWindow: boolean;
  /** Khách đã gõ "gặp nhân viên" và chưa được phục vụ (badge trên dashboard, C-WA-6). */
  humanRequested: boolean;
  /** Khách đã gõ "dừng" (C-WA-3): không nhắn được cho tới khi khách nhắn "bắt đầu". */
  optedOut: boolean;
  revision: string;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  messages: TranscriptEntry[];
  events: HandoffEvent[];
}

/**
 * Nhân viên tiếp quản hội thoại (giai đoạn 6).
 * - Tiếp quản: mode HUMAN, AI ngừng trả lời; đề xuất giỏ đang chờ bị vô hiệu và bước chốt đơn dở dang bị huỷ.
 * - Trả lại AI: mode AI.
 * - Mọi lần đổi ghi compare-and-set theo revision nhân viên đang thấy: hai người bấm cùng lúc thì chỉ một người thắng.
 * - Nhân viên chỉ nhắn khách khi đang tiếp quản và còn trong cửa sổ 24 giờ.
 */
export class ChannelStaffService {
  constructor(
    private repository: ChannelRepository,
    private deps: { transcript: TranscriptPort; invalidateProposal(userId: string): Promise<void>; now?: () => Date },
  ) {}

  private now() {
    return (this.deps.now ?? (() => new Date()))();
  }

  private summary(state: ConversationState): ConversationSummary {
    return {
      channel: state.channel, customerId: state.customerId,
      contact: state.channel === "telegram" ? maskTelegramChatId(state.externalUserId) : maskExternalId(state.externalUserId),
      ...(state.profileName ? { profileName: state.profileName } : {}),
      mode: state.mode,
      ...(state.takenOverBy ? { takenOverBy: state.takenOverBy } : {}),
      ...(state.takenOverAt ? { takenOverAt: state.takenOverAt } : {}),
      lastInboundAt: state.lastInboundAt,
      withinWindow: state.channel !== "whatsapp" || this.now().getTime() - Date.parse(state.lastInboundAt) < CUSTOMER_SERVICE_WINDOW_MS,
      humanRequested: !!state.humanRequestedAt,
      optedOut: !!state.optedOutAt,
      revision: state.revision,
    };
  }

  private async event(state: ConversationState, type: ComplianceEvent["type"], staffId: string) {
    await this.repository.appendComplianceEvent({
      id: randomUUID(), at: this.now().toISOString(), channel: state.channel, customerId: state.customerId, type, detail: `staff:${staffId}`,
    }).catch((error) => console.error("compliance_event_failed", error instanceof Error ? error.name : "unknown"));
  }

  private async current(customerId: string, expectedRevision?: string): Promise<ConversationState> {
    // Tiền tố của mã khách cho biết kênh (wa_ → WhatsApp, tg_ → Telegram).
    const channel = channelOfCustomerId(customerId);
    const state = channel ? await this.repository.getConversationState(channel, customerId) : null;
    if (!state) throw new DomainError("CONVERSATION_NOT_FOUND", "Không tìm thấy hội thoại.", 404);
    if (expectedRevision !== undefined && state.revision !== expectedRevision)
      throw new DomainError("CHANNEL_STATE_CHANGED", "Hội thoại vừa được cập nhật. Vui lòng tải lại trước khi thao tác.", 409);
    return state;
  }

  private async write(state: ConversationState, change: Partial<ConversationState>, event?: HandoffEvent) {
    const next: ConversationState = {
      ...state, ...change,
      ...(event ? { handoffEvents: [...(state.handoffEvents ?? []), event].slice(-MAX_HANDOFF_EVENTS) } : {}),
      updatedAt: this.now().toISOString(), revision: randomUUID(),
    };
    // Cleared fields are removed, not stored as undefined (DynamoDB rejects undefined attributes).
    for (const key of Object.keys(next) as (keyof ConversationState)[]) if (next[key] === undefined) delete next[key];
    await this.repository.saveConversationState(next, state.revision);
    return next;
  }

  /** Hội thoại WhatsApp và Telegram, tin gần nhất của khách lên đầu. */
  async list(limit = 50): Promise<ConversationSummary[]> {
    const max = Math.min(Math.max(limit, 1), 200);
    const channels: ChatAppChannel[] = ["whatsapp", "telegram"];
    const states = (await Promise.all(channels.map((channel) => this.repository.listConversationStates(channel, max)))).flat();
    return states.sort((a, b) => b.lastInboundAt.localeCompare(a.lastInboundAt)).slice(0, max).map((state) => this.summary(state));
  }

  async detail(customerId: string): Promise<ConversationDetail> {
    const state = await this.current(customerId);
    return { conversation: this.summary(state), messages: await this.deps.transcript.recent(customerId, 50), events: state.handoffEvents ?? [] };
  }

  async takeOver(customerId: string, staffId: string, expectedRevision: string): Promise<ConversationSummary> {
    const state = await this.current(customerId, expectedRevision);
    if (state.mode === "HUMAN") {
      if (state.takenOverBy === staffId) return this.summary(state);
      throw new DomainError("ALREADY_TAKEN_OVER", "Hội thoại đang do nhân viên khác tiếp quản.", 409);
    }
    const at = this.now().toISOString();
    const next = await this.write(state, { mode: "HUMAN", takenOverBy: staffId, takenOverAt: at, checkout: null }, { type: "TAKEOVER", by: staffId, at });
    // AI không còn trả lời, nên đề xuất AI đang chờ không được để khách bấm xác nhận nữa.
    await this.deps.invalidateProposal(customerId);
    await this.event(next, "TAKEOVER", staffId);
    return this.summary(next);
  }

  async release(customerId: string, staffId: string, expectedRevision: string): Promise<ConversationSummary> {
    const state = await this.current(customerId, expectedRevision);
    if (state.mode === "AI") return this.summary(state);
    if (state.takenOverBy !== staffId)
      throw new DomainError("ALREADY_TAKEN_OVER", "Chỉ nhân viên đang tiếp quản mới trả lại AI.", 409);
    const at = this.now().toISOString();
    // Nhân viên đã phục vụ: bỏ cờ "khách gọi nhân viên" để bot trả lời lại bình thường.
    const next = await this.write(state, { mode: "AI", takenOverBy: undefined, takenOverAt: undefined, humanRequestedAt: undefined }, { type: "RELEASE", by: staffId, at });
    await this.event(next, "RELEASE", staffId);
    return this.summary(next);
  }

  /** Tin của nhân viên cũng đi qua Outbound Guard (24 giờ, opt-out, allowlist, không hỏi dữ liệu nhạy cảm). */
  async send(customerId: string, staffId: string, text: string, outbound: OutboundGuard | null): Promise<ConversationSummary> {
    const message = text.trim();
    if (message.length < 1 || message.length > 1000) throw new DomainError("INVALID_MESSAGE", "Tin nhắn cần từ 1 đến 1000 ký tự.");
    const state = await this.current(customerId);
    if (state.mode !== "HUMAN" || state.takenOverBy !== staffId)
      throw new DomainError("NOT_TAKEN_OVER", "Hãy tiếp quản hội thoại trước khi nhắn khách.", 409);
    const summary = this.summary(state);
    if (!summary.withinWindow)
      throw new DomainError("OUTSIDE_WINDOW", "Đã quá 24 giờ từ tin gần nhất của khách; WhatsApp không cho nhắn tin thường.", 409);
    if (!outbound) throw new DomainError("CHANNEL_UNAVAILABLE", "Kênh nhắn tin chưa được cấu hình.", 503);
    const sent = await outbound.send(state, { kind: "text", text: message });
    if (sent.blocked === "C-WA-3") throw new DomainError("OPTED_OUT", "Khách đã yêu cầu ngừng nhận tin; chỉ nhắn được khi khách nhắn \"bắt đầu\".", 409);
    if (sent.blocked === "C-DP-4") throw new DomainError("SENSITIVE_REQUEST", "Không được hỏi số thẻ, số tài khoản, CCCD, mật khẩu hay OTP của khách.", 422);
    if (sent.blocked) throw new DomainError("OUTBOUND_BLOCKED", `Tin bị chặn theo quy tắc ${sent.blocked}.`, 409);
    if (!sent.ok) throw new DomainError("SEND_FAILED", "Chưa gửi được tin cho khách. Vui lòng thử lại.", 502);
    await this.deps.transcript.append(customerId, { role: "assistant", content: message, sender: "staff" });
    return summary;
  }
}
