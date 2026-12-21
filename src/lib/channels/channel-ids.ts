/**
 * Kênh nhắn tin qua ứng dụng chat (WhatsApp, Telegram) và cách nhận biết kênh từ mã khách nội bộ.
 * Mã khách của kênh chat: tiền tố kênh + 32 ký tự hex của HMAC (không chứa số điện thoại hay chat id thật).
 */
export type ChatAppChannel = "whatsapp" | "telegram";

/** Mọi kênh chat, cho việc phải làm trên từng kênh (lịch xoá 90 ngày C-DP-5). */
export const CHAT_APP_CHANNELS: readonly ChatAppChannel[] = ["whatsapp", "telegram"];

export function isChatAppChannel(value: string | undefined): value is ChatAppChannel {
  return value === "whatsapp" || value === "telegram";
}

/** Mã khách của kênh chat: `wa_…` (WhatsApp) hoặc `tg_…` (Telegram). */
export const CHANNEL_CUSTOMER_ID = /^(?:wa|tg)_[0-9a-f]{32}$/;

/** Tiền tố của mã khách → kênh; mã khách web hoặc mã lạ → null. */
export function channelOfCustomerId(customerId: string): ChatAppChannel | null {
  if (customerId.startsWith("wa_")) return "whatsapp";
  if (customerId.startsWith("tg_")) return "telegram";
  return null;
}
