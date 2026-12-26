import type { GeoPoint } from "@/lib/store-distance";
import type { InboundMessage } from "../types";
import { isTelegramChatId } from "./identity";

/** Giới hạn độ dài tin chữ của Telegram. */
export const MAX_TELEGRAM_TEXT = 4096;
/** `callback_data` của nút inline: 1–64 byte. */
export const MAX_CALLBACK_DATA_BYTES = 64;

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : undefined);

/** Lệnh của bot → nút điều hướng cùng nghĩa (messages.ts), nên lệnh được xử lý ngay và không gọi AI. */
const COMMANDS: Record<string, string> = { start: "nav:home", menu: "nav:menu", giohang: "nav:cart", donhang: "nav:orders", trogiup: "nav:help" };
const COMMAND = /^\/([a-z0-9_]{1,32})(?:@[a-z0-9_]{1,64})?(?=\s|$)/i;

export interface NormalizedUpdate {
  message: InboundMessage | null;
  /** Có khi update là lượt bấm nút: cần trả lời `answerCallbackQuery` để Telegram tắt vòng xoay, kể cả khi bỏ qua update. */
  callbackQueryId: string | null;
}

const NOTHING: NormalizedUpdate = { message: null, callbackQueryId: null };

/** Cuộc trò chuyện riêng với bot; nhóm, siêu nhóm, kênh → null. */
function privateChatId(chat: unknown): string | null {
  if (!isRecord(chat) || chat.type !== "private" || typeof chat.id !== "number") return null;
  const id = String(chat.id);
  return isTelegramChatId(id) ? id : null;
}

function profileName(from: Json): string | undefined {
  const first = typeof from.first_name === "string" ? from.first_name : "";
  const last = typeof from.last_name === "string" ? from.last_name : "";
  const name = `${first} ${last}`.trim().slice(0, 100).trim();
  return name || undefined;
}

/** Toạ độ hợp lệ; các trường khác (độ chính xác, hướng đi, tên địa điểm) bị bỏ ngay ở đây. */
function geoPoint(value: unknown): GeoPoint | null {
  if (!isRecord(value)) return null;
  const { latitude, longitude } = value;
  const within = (part: unknown, limit: number): part is number => typeof part === "number" && Math.abs(part) <= limit;
  return within(latitude, 90) && within(longitude, 180) ? { latitude, longitude } : null;
}

/** `message_id` của một tin: số nguyên dương. */
function messageId(value: unknown): string | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
}

/** Nhãn của nút inline khách vừa bấm, tìm trong bàn phím của tin chứa nút (để ghi lịch sử). */
function buttonLabel(message: unknown, data: string): string | undefined {
  if (!isRecord(message) || !isRecord(message.reply_markup)) return undefined;
  for (const row of list(message.reply_markup.inline_keyboard))
    for (const button of list(row))
      if (isRecord(button) && button.callback_data === data) return text(button.text, 100);
  return undefined;
}

/**
 * `Update` của Bot API → tin đã chuẩn hoá. Chỉ xử lý tin trong cuộc trò chuyện riêng (`message`) và lượt bấm nút
 * (`callback_query`). Tin sửa, bài đăng kênh, tin nhóm hay update sai cấu trúc bị bỏ qua (message null), không ném lỗi.
 * Lệnh (`/menu`) thành lượt bấm nút điều hướng; lệnh lạ mở hướng dẫn. Tham số sau lệnh bị bỏ.
 * Danh thiếp thành kind "contact"; số điện thoại chỉ được giữ khi là số của chính người gửi.
 * Vị trí, địa điểm chọn trên bản đồ và điểm đầu của vị trí trực tiếp thành kind "location".
 * Loại tin chưa hỗ trợ (ảnh, sticker, giọng nói…) thành kind "unsupported" để worker trả lời lịch sự.
 */
export function normalizeUpdate(update: unknown): NormalizedUpdate {
  if (!isRecord(update) || typeof update.update_id !== "number" || !Number.isSafeInteger(update.update_id) || update.update_id < 0) return NOTHING;
  const externalMessageId = "tg:" + update.update_id;

  const callback = update.callback_query;
  if (isRecord(callback)) {
    const callbackQueryId = typeof callback.id === "string" && callback.id && callback.id.length <= 256 ? callback.id : null;
    const ignored = { message: null, callbackQueryId };
    const chatId = isRecord(callback.message) ? privateChatId(callback.message.chat) : null;
    const { data, from } = callback;
    if (!callbackQueryId || !chatId || !isRecord(from) || typeof data !== "string") return ignored;
    const size = Buffer.byteLength(data, "utf8");
    if (size < 1 || size > MAX_CALLBACK_DATA_BYTES) return ignored;
    const label = buttonLabel(callback.message, data);
    const sourceMessageId = isRecord(callback.message) ? messageId(callback.message.message_id) : undefined;
    const name = profileName(from);
    return {
      callbackQueryId,
      message: {
        channel: "telegram", externalUserId: chatId, externalMessageId,
        // Lượt bấm nút không có thời điểm riêng (`message.date` là lúc bot gửi tin chứa nút).
        receivedAt: new Date().toISOString(),
        ...(name ? { profileName: name } : {}),
        kind: "button_reply", replyId: data, ...(label ? { text: label } : {}),
        ...(sourceMessageId ? { sourceMessageId } : {}),
      },
    };
  }

  const raw = update.message;
  if (!isRecord(raw) || !isRecord(raw.from)) return NOTHING;
  const chatId = privateChatId(raw.chat);
  if (!chatId) return NOTHING;
  const seconds = Number(raw.date);
  const name = profileName(raw.from);
  const base = {
    channel: "telegram" as const,
    externalUserId: chatId,
    externalMessageId,
    receivedAt: new Date(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now()).toISOString(),
    ...(name ? { profileName: name } : {}),
  };
  const command = typeof raw.text === "string" ? COMMAND.exec(raw.text)?.[1].toLowerCase() : undefined;
  if (command) {
    const replyId = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : COMMANDS.trogiup;
    return { message: { ...base, kind: "button_reply", replyId, text: "/" + command }, callbackQueryId: null };
  }
  if (raw.contact !== undefined) {
    const contact = isRecord(raw.contact) ? raw.contact : {};
    const own = typeof raw.from.id === "number" && contact.user_id === raw.from.id;
    const phone = own ? text(contact.phone_number, 20) : undefined;
    return { message: { ...base, kind: "contact", ...(phone ? { phone } : {}) }, callbackQueryId: null };
  }
  const location = geoPoint(raw.location);
  if (location) return { message: { ...base, kind: "location", location }, callbackQueryId: null };
  if (typeof raw.text === "string") return { message: { ...base, kind: "text", text: raw.text.slice(0, MAX_TELEGRAM_TEXT) }, callbackQueryId: null };
  return { message: { ...base, kind: "unsupported" }, callbackQueryId: null };
}
