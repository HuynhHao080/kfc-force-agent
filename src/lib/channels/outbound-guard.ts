import { normalizeVietnamese } from "@/lib/menu-search";
import { maskChannelExternalId } from "./identity-display";
import type { ComplianceEvent, ConversationState, OutboundMessage } from "./types";
import type { OutboundPolicy, WhatsAppConfig } from "./whatsapp/config";
import { createWhatsAppSender } from "./whatsapp/sender";
import type { TelegramConfig } from "./telegram/config";
import { createTelegramSender } from "./telegram/sender";

/**
 * Outbound Guard (docs/compliance.md mục 3): điểm duy nhất được gọi transport gửi tin. Worker, báo trạng thái đơn
 * và tin của nhân viên đều đi qua đây. ESLint chặn import sender WhatsApp ở nơi khác (C-WA-9).
 * Tin bị chặn được ghi OUTBOUND_BLOCKED với mã quy tắc; không bao giờ ghi số điện thoại hay nội dung tin.
 */

/** Ngoài 24 giờ kể từ tin gần nhất của khách, WhatsApp chỉ cho gửi template đã duyệt (C-WA-4). */
export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Tối đa 5 tin bot liên tiếp cho một lượt tin của khách (C-WA-9). */
export const MAX_MESSAGES_PER_TURN = 5;

/** Transport thô của kênh (Graph API). Chỉ Outbound Guard được gọi. */
export interface ChannelTransport {
  send(to: string, message: OutboundMessage): Promise<{ ok: boolean }>;
  /**
   * Tín hiệu giao diện, không mang nội dung nào nên không qua guard: "đang nhập…" và gỡ nút khỏi tin đã gửi.
   * Worker chỉ gọi sau mọi cổng tuân thủ. Kênh không hỗ trợ thì không có.
   */
  typing?(to: string): Promise<void>;
  clearButtons?(to: string, messageId: string): Promise<void>;
}

export interface ComplianceEventPort {
  record(event: Omit<ComplianceEvent, "id" | "at">): Promise<void>;
}

/** Người nhận: lấy từ trạng thái hội thoại. Không có `lastInboundAt` nghĩa là khách chưa từng nhắn. */
export type Recipient = Pick<ConversationState, "channel" | "customerId" | "externalUserId"> &
  Partial<Pick<ConversationState, "lastInboundAt" | "optedOutAt">>;

export type BlockRule = "C-WA-1" | "C-WA-2" | "C-WA-3" | "C-WA-4" | "C-WA-5" | "C-WA-9" | "C-DP-4";

export interface GuardResult {
  ok: boolean;
  blocked?: BlockRule;
}

export interface SendOptions {
  /**
   * opt_out_confirm: tin xác nhận cuối cùng sau khi khách gõ "dừng" (C-WA-3).
   * data_rights: khách tự yêu cầu xoá dữ liệu sau khi đã "dừng" (rút lại đồng ý, C-DP-7) vẫn nhận được nút xác nhận và kết quả (C-DP-3).
   */
  purpose?: "opt_out_confirm" | "data_rights";
}

export interface OutboundGuard {
  send(recipient: Recipient, message: OutboundMessage, options?: SendOptions): Promise<GuardResult>;
  /** Bộ gửi cho một lượt tin của khách: tối đa MAX_MESSAGES_PER_TURN tin (C-WA-9). */
  turn(): OutboundGuard;
}

/** Không kiểm allowlist (test offline, hoặc WHATSAPP_ENV=live đã được duyệt). */
export const OPEN_POLICY: OutboundPolicy = { testRecipients: null, allowTemplates: false };

/** Cụm chỉ con số/mã nhạy cảm (đã bỏ dấu). "thẻ tín dụng" như một cách thanh toán không phải lời hỏi số thẻ. */
const SENSITIVE_TERMS = /\b(?:so the|so tai khoan|stk|cccd|cmnd|can cuoc|ho chieu|passport|mat khau|password|otp)\b/;
/** Câu phủ định ("không gửi", "đừng gửi", "không cần") là lời nhắc an toàn, không phải lời hỏi. */
const NEGATION = /(?:không|đừng|chẳng|khong|chang)/i;

/** Tin bot/nhân viên có câu hỏi số thẻ, tài khoản, CCCD, mật khẩu, OTP (C-DP-4a). */
export function asksForSensitiveData(message: OutboundMessage): boolean {
  const text = message.kind === "template" ? message.params.join(" ") : message.text;
  return text.split(/[.!?\n]+/).some((sentence) =>
    SENSITIVE_TERMS.test(normalizeVietnamese(sentence)) && !NEGATION.test(sentence.toLowerCase()));
}

export function createOutboundGuard(deps: {
  transport: ChannelTransport;
  policy?: OutboundPolicy;
  events?: ComplianceEventPort;
  now?: () => Date;
}, budget?: { left: number }): OutboundGuard {
  const policy = deps.policy ?? OPEN_POLICY;
  const now = deps.now ?? (() => new Date());

  function rule(recipient: Recipient, message: OutboundMessage, options: SendOptions): BlockRule | null {
    // Telegram không có template; WhatsApp chỉ khi được bật (C-WA-5).
    if (message.kind === "template" && (recipient.channel !== "whatsapp" || !policy.allowTemplates)) return "C-WA-5";
    if (!recipient.lastInboundAt) return "C-WA-1";
    if (recipient.optedOutAt && !options.purpose) return "C-WA-3";
    // Cửa sổ 24 giờ là quy tắc riêng của WhatsApp; Telegram không giới hạn thời gian bot trả lời.
    if (recipient.channel === "whatsapp" && message.kind !== "template" && now().getTime() - Date.parse(recipient.lastInboundAt) >= CUSTOMER_SERVICE_WINDOW_MS) return "C-WA-4";
    if (policy.testRecipients && !policy.testRecipients.has(recipient.externalUserId) && !policy.testRecipients.has(recipient.customerId)) return "C-WA-2";
    if (asksForSensitiveData(message)) return "C-DP-4";
    if (budget && budget.left <= 0) return "C-WA-9";
    return null;
  }

  const guard: OutboundGuard = {
    async send(recipient, message, options = {}) {
      const blocked = rule(recipient, message, options);
      if (blocked) {
        console.warn("channel_outbound_blocked", JSON.stringify({
          rule: blocked, channel: recipient.channel,
          to: maskChannelExternalId(recipient.channel, recipient.externalUserId),
        }));
        await deps.events?.record({ channel: recipient.channel, customerId: recipient.customerId, type: "OUTBOUND_BLOCKED", detail: blocked })
          .catch((error) => console.error("compliance_event_failed", error instanceof Error ? error.name : "unknown"));
        return { ok: false, blocked };
      }
      if (budget) budget.left--;
      return { ok: (await deps.transport.send(recipient.externalUserId, message)).ok };
    },
    turn: () => createOutboundGuard(deps, { left: MAX_MESSAGES_PER_TURN }),
  };
  return guard;
}

/**
 * Transport Graph API của WhatsApp. Chỉ file này được import sender (ESLint `no-restricted-imports`),
 * nên mọi đường gửi tin đều phải tạo Outbound Guard để dùng transport này.
 */
export function createWhatsAppTransport(config: Pick<WhatsAppConfig, "accessToken" | "phoneNumberId" | "graphVersion">): ChannelTransport {
  return createWhatsAppSender({ accessToken: config.accessToken, phoneNumberId: config.phoneNumberId, graphVersion: config.graphVersion });
}

/**
 * Transport Bot API của Telegram, cùng quy tắc: chỉ file này được import sender Telegram (ESLint, C-WA-9).
 * `answerCallback` chỉ tắt vòng xoay trên nút khách vừa bấm, không gửi nội dung nào nên không cần qua guard.
 */
export function createTelegramTransport(config: Pick<TelegramConfig, "botToken" | "apiBase">): ChannelTransport & { answerCallback(id: string): Promise<void> } {
  return createTelegramSender({ botToken: config.botToken, apiBase: config.apiBase });
}
