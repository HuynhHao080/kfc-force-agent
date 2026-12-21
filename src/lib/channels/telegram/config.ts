import type { OutboundPolicy } from "../whatsapp/config";

/**
 * Cấu hình Telegram Bot API, chỉ đọc từ biến môi trường phía server.
 * Không ghi log giá trị nào ở đây: URL Bot API chứa token. Thiếu cấu hình thì webhook từ chối (fail closed).
 */
export interface TelegramConfig {
  botToken?: string;
  /** Gửi lại trong header `X-Telegram-Bot-Api-Secret-Token` của mỗi update. */
  webhookSecret?: string;
  apiBase: string;
  /** Telegram không có template, không có cửa sổ 24 giờ: chỉ dùng danh sách người nhận. */
  outbound: OutboundPolicy;
  /**
   * Cổng đầu vào (C-WA-10): chat id hoặc mã `tg_…` được xử lý. Danh sách rỗng: không xử lý tin của ai.
   * null: không kiểm (`TELEGRAM_INBOUND_OPEN=1`, cần người dùng duyệt).
   */
  inbound: ReadonlySet<string> | null;
}

export const TELEGRAM_API_BASE = "https://api.telegram.org";

const value = (raw: string | undefined) => raw?.trim() || undefined;
const idList = (raw: string | undefined) => (raw ?? "").split(",").map((entry) => entry.trim().replace(/^\+/, "")).filter(Boolean);

export function readTelegramConfig(env: Record<string, string | undefined> = process.env): TelegramConfig {
  const inbound = env.TELEGRAM_INBOUND_OPEN === "1" ? null : new Set(idList(env.TELEGRAM_ALLOWLIST));
  return {
    botToken: value(env.TELEGRAM_BOT_TOKEN),
    webhookSecret: value(env.TELEGRAM_WEBHOOK_SECRET),
    apiBase: value(env.TELEGRAM_API_BASE)?.replace(/\/+$/, "") ?? TELEGRAM_API_BASE,
    outbound: { testRecipients: inbound, allowTemplates: false },
    inbound,
  };
}
