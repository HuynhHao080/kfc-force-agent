import { createHmac } from "node:crypto";

/** Chat id của cuộc trò chuyện riêng (private chat) luôn là số dương; nhóm và kênh có id âm nên bị từ chối. */
export const isTelegramChatId = (value: unknown): value is string => typeof value === "string" && /^[1-9]\d{0,15}$/.test(value);

/**
 * Chat id Telegram → userId nội bộ: "tg_" + 32 ký tự hex đầu của HMAC-SHA256(CHANNEL_ID_SECRET, "telegram:" + chatId).
 * Cùng khoá với WhatsApp nhưng khác tiền tố nguồn, nên mã của hai kênh không bao giờ trùng.
 * Chat id không nằm trong id, log hay DTO.
 */
export function telegramUserId(chatId: string, secret: string | undefined): string {
  if (!secret || secret.length < 32) throw new Error("CHANNEL_ID_SECRET phải có ít nhất 32 ký tự.");
  if (!isTelegramChatId(chatId)) throw new Error("Telegram chat id không hợp lệ.");
  return "tg_" + createHmac("sha256", secret).update("telegram:" + chatId).digest("hex").slice(0, 32);
}
