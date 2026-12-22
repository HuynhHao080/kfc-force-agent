import type { OutboundMessage } from "../types";
import { splitText } from "../whatsapp/sender";
import { isTelegramChatId, maskTelegramChatId } from "./identity";
import { MAX_CALLBACK_DATA_BYTES, MAX_TELEGRAM_TEXT } from "./normalize";
import { TELEGRAM_API_BASE } from "./config";

/** Giới hạn của Bot API dùng ở đây. */
export const TELEGRAM_LIMITS = { text: MAX_TELEGRAM_TEXT, callbackData: MAX_CALLBACK_DATA_BYTES, buttons: 10 } as const;

/** Câu dẫn khi nội dung quá dài để nằm chung với nút (giống WhatsApp); nội dung được gửi trước thành tin chữ. */
const CHOICE_PROMPT = "Bạn chọn một lựa chọn bên dưới nhé.";

export interface BotApiRequest {
  method: "sendMessage";
  body: Record<string, unknown>;
}

function check(condition: boolean, message: string) {
  if (!condition) throw new RangeError(message);
}

/** Không đặt `parse_mode`: chữ của khách và của agent không bao giờ bị hiểu thành HTML/Markdown. */
const textRequest = (chatId: string, text: string): BotApiRequest =>
  ({ method: "sendMessage", body: { chat_id: chatId, text, link_preview_options: { is_disabled: true } } });

/**
 * OutboundMessage → các lệnh `sendMessage` của Bot API. Nút sai giới hạn là lỗi lập trình nên ném lỗi thay vì cắt ngầm
 * (cắt id nút có thể làm nút xác nhận trỏ sai đề xuất). Telegram không có template: Outbound Guard đã chặn (C-WA-5).
 */
export function toBotApiRequests(chatId: string, message: OutboundMessage): BotApiRequest[] {
  check(isTelegramChatId(chatId), "Người nhận không hợp lệ.");
  if (message.kind === "template") throw new RangeError("Telegram không hỗ trợ template.");
  if (message.kind === "text") {
    const parts = splitText(message.text, TELEGRAM_LIMITS.text);
    check(parts.length > 0, "Tin chữ rỗng.");
    return parts.map((part) => textRequest(chatId, part));
  }
  const buttons = message.kind === "buttons" ? message.buttons : message.rows.map(({ id, title }) => ({ id, title }));
  check(buttons.length >= 1 && buttons.length <= TELEGRAM_LIMITS.buttons, `Cần 1–${TELEGRAM_LIMITS.buttons} nút.`);
  check(new Set(buttons.map((button) => button.id)).size === buttons.length, "Id nút bị trùng.");
  for (const button of buttons) {
    const size = Buffer.byteLength(button.id, "utf8");
    check(size >= 1 && size <= TELEGRAM_LIMITS.callbackData, `Id nút phải từ 1 đến ${TELEGRAM_LIMITS.callbackData} byte.`);
    check(button.title.trim().length >= 1, "Nút cần tiêu đề.");
  }
  // Danh sách: Telegram không có mô tả dưới nút, nên mô tả của từng dòng nằm trong nội dung tin.
  const described = message.kind === "list" ? message.rows.filter((row) => row.description).map((row) => `• ${row.title}: ${row.description}`) : [];
  const body = [message.text.trim(), ...described].filter(Boolean).join("\n");
  check(body.length > 0, "Tin có nút cần nội dung.");
  // Nội dung dài hơn một tin: gửi trước thành tin chữ, bàn phím đi kèm câu dẫn ngắn.
  const lead = body.length > TELEGRAM_LIMITS.text ? toBotApiRequests(chatId, { kind: "text", text: body }) : [];
  const keyboard = textRequest(chatId, lead.length ? CHOICE_PROMPT : body);
  keyboard.body.reply_markup = { inline_keyboard: buttons.map(({ id, title }) => [{ text: title, callback_data: id }]) };
  return [...lead, keyboard];
}

export interface TelegramSendResult {
  ok: boolean;
  /** HTTP status của lần gọi cuối; 0 nếu lỗi mạng. */
  status: number;
  attempts: number;
  /** `error_code` của Bot API, nếu có. */
  errorCode?: number;
}

export interface TelegramSenderOptions {
  botToken?: string;
  apiBase?: string;
  fetch?: typeof fetch;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface TelegramSender {
  send(to: string, message: OutboundMessage): Promise<TelegramSendResult>;
  /** Tắt vòng xoay trên nút khách vừa bấm. Một lần gọi, lỗi chỉ ghi log. */
  answerCallback(callbackQueryId: string): Promise<void>;
}

/** Chờ tối đa 5 giây theo `retry_after` của lỗi 429; lâu hơn thì bỏ cuộc. */
const MAX_RETRY_AFTER_SECONDS = 5;

/**
 * Gửi tin qua Bot API. Thử lại có giới hạn khi 429/5xx hoặc lỗi mạng (lùi 0,5 s, 1 s…); lỗi 4xx khác không thử lại.
 * URL chứa token nên không bao giờ ghi log URL hay thông báo lỗi của fetch. Log chỉ có status, mã lỗi số và chat id đã che.
 */
export function createTelegramSender(options: TelegramSenderOptions): TelegramSender {
  const { botToken } = options;
  if (!botToken) throw new Error("Thiếu TELEGRAM_BOT_TOKEN.");
  const doFetch = options.fetch ?? fetch;
  const maxAttempts = Math.min(Math.max(options.maxAttempts ?? 3, 1), 5);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? 10_000;
  const apiBase = (options.apiBase ?? TELEGRAM_API_BASE).replace(/\/+$/, "");
  const url = (method: string) => `${apiBase}/bot${botToken}/${method}`;

  async function call(method: string, body: Record<string, unknown>) {
    const response = await doFetch(url(method), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await response.json().catch(() => null)) as { ok?: unknown; error_code?: unknown; parameters?: { retry_after?: unknown } } | null;
    return { response, data };
  }

  async function post(request: BotApiRequest): Promise<TelegramSendResult> {
    let status = 0, errorCode: number | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let wait = 500 * 2 ** (attempt - 1);
      try {
        const { response, data } = await call(request.method, request.body);
        status = response.status;
        if (response.ok && data?.ok !== false) return { ok: true, status, attempts: attempt };
        errorCode = typeof data?.error_code === "number" ? data.error_code : undefined;
        if (status !== 429 && status < 500) return { ok: false, status, attempts: attempt, ...(errorCode !== undefined ? { errorCode } : {}) };
        if (status === 429) {
          const retryAfter = Number(data?.parameters?.retry_after);
          if (Number.isFinite(retryAfter) && retryAfter > MAX_RETRY_AFTER_SECONDS)
            return { ok: false, status, attempts: attempt, ...(errorCode !== undefined ? { errorCode } : {}) };
          if (Number.isFinite(retryAfter) && retryAfter > 0) wait = retryAfter * 1000;
        }
      } catch {
        status = 0;
      }
      if (attempt < maxAttempts) await sleep(wait);
    }
    return { ok: false, status, attempts: maxAttempts, ...(errorCode !== undefined ? { errorCode } : {}) };
  }

  return {
    async send(to, message) {
      const requests = toBotApiRequests(to, message);
      let attempts = 0, status = 0;
      for (const request of requests) {
        const result = await post(request);
        attempts += result.attempts;
        status = result.status;
        if (!result.ok) {
          console.error("telegram_send_failed", JSON.stringify({
            status: result.status, errorCode: result.errorCode ?? null, attempts: result.attempts,
            channel: "telegram", to: maskTelegramChatId(to),
          }));
          return { ok: false, status, attempts, ...(result.errorCode !== undefined ? { errorCode: result.errorCode } : {}) };
        }
      }
      return { ok: true, status, attempts };
    },
    async answerCallback(callbackQueryId) {
      try {
        const { response, data } = await call("answerCallbackQuery", { callback_query_id: callbackQueryId });
        if (!response.ok || data?.ok === false) console.error("telegram_ack_failed", JSON.stringify({ status: response.status }));
      } catch {
        console.error("telegram_ack_failed", JSON.stringify({ status: 0 }));
      }
    },
  };
}
