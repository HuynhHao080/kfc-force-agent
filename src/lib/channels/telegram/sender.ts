import type { OutboundMessage } from "../types";
import { splitText } from "../whatsapp/sender";
import { isTelegramChatId, maskTelegramChatId } from "./identity";
import { MAX_CALLBACK_DATA_BYTES, MAX_TELEGRAM_TEXT } from "./normalize";
import { TELEGRAM_API_BASE } from "./config";

/** Giới hạn của Bot API dùng ở đây. */
export const TELEGRAM_LIMITS = { text: MAX_TELEGRAM_TEXT, callbackData: MAX_CALLBACK_DATA_BYTES, buttons: 40, buttonsPerRow: 8 } as const;

/** Câu dẫn khi nội dung quá dài để nằm chung với nút (giống WhatsApp); nội dung được gửi trước thành tin chữ. */
const CHOICE_PROMPT = "Bạn chọn một lựa chọn bên dưới nhé.";

export interface BotApiRequest {
  method: "sendMessage" | "editMessageText";
  body: Record<string, unknown>;
}

function check(condition: boolean, message: string) {
  if (!condition) throw new RangeError(message);
}

/** Không đặt `parse_mode`: chữ của khách và của agent không bao giờ bị hiểu thành HTML/Markdown. */
const textRequest = (chatId: string, text: string): BotApiRequest =>
  ({ method: "sendMessage", body: { chat_id: chatId, text, link_preview_options: { is_disabled: true } } });

/**
 * Gửi tin mới, hoặc thay nội dung tin cũ khi có `edit`. Sửa mà không kèm bàn phím thì Telegram gỡ các nút cũ.
 */
function request(chatId: string, text: string, edit: string | undefined, markup?: Record<string, unknown>): BotApiRequest {
  const { body } = textRequest(chatId, text);
  if (markup) body.reply_markup = markup;
  if (edit === undefined) return { method: "sendMessage", body };
  check(/^[1-9]\d{0,15}$/.test(edit), "Id tin cần sửa không hợp lệ.");
  return { method: "editMessageText", body: { ...body, message_id: Number(edit) } };
}

/** Xếp nút thành hàng; `rows` phải dùng hết đúng số nút. */
function layout<T>(cells: T[], rows: number[] | undefined): T[][] {
  if (!rows) return cells.map((cell) => [cell]);
  check(rows.every((size) => Number.isInteger(size) && size >= 1 && size <= TELEGRAM_LIMITS.buttonsPerRow)
    && rows.reduce((sum, size) => sum + size, 0) === cells.length, "Số nút mỗi hàng không khớp số nút.");
  let start = 0;
  return rows.map((size) => cells.slice(start, (start += size)));
}

/**
 * OutboundMessage → các lệnh của Bot API. Nút sai giới hạn là lỗi lập trình nên ném lỗi thay vì cắt ngầm
 * (cắt id nút có thể làm nút xác nhận trỏ sai đề xuất). Telegram không có template: Outbound Guard đã chặn (C-WA-5).
 */
export function toBotApiRequests(chatId: string, message: OutboundMessage): BotApiRequest[] {
  check(isTelegramChatId(chatId), "Người nhận không hợp lệ.");
  if (message.kind === "template") throw new RangeError("Telegram không hỗ trợ template.");
  if (message.kind === "text") {
    const parts = splitText(message.text, TELEGRAM_LIMITS.text);
    check(parts.length > 0, "Tin chữ rỗng.");
    // Bàn phím chỉ gỡ được bằng tin mới; nội dung dài hơn một tin cũng không sửa được.
    if (message.removeKeyboard)
      return parts.map((part, index) => request(chatId, part, undefined, index ? undefined : { remove_keyboard: true }));
    return parts.map((part) => request(chatId, part, parts.length === 1 ? message.edit : undefined));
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
  const prompt = lead.length ? CHOICE_PROMPT : body;
  const share = message.kind !== "buttons" ? null
    : message.requestContact ? { text: message.requestContact, request_contact: true }
      : message.requestLocation ? { text: message.requestLocation, request_location: true } : null;
  if (share) {
    // Telegram chỉ cho xin số điện thoại hay vị trí bằng bàn phím, không kèm được nút trong tin: các nút còn lại thành phím chữ.
    const keyboard = [[share], ...buttons.map(({ title }) => [{ text: title }])];
    return [...lead, request(chatId, prompt, undefined, { keyboard, resize_keyboard: true, one_time_keyboard: true })];
  }
  const inline = layout(buttons.map(({ id, title }) => ({ text: title, callback_data: id })), message.kind === "buttons" ? message.rows : undefined);
  return [...lead, request(chatId, prompt, lead.length ? undefined : message.edit, { inline_keyboard: inline })];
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
  /** Hiện "đang nhập…" khoảng 5 giây. Một lần gọi, lỗi chỉ ghi log. */
  typing(to: string): Promise<void>;
  /** Gỡ nút khỏi một tin đã gửi, giữ nguyên nội dung. Một lần gọi, lỗi chỉ ghi log. */
  clearButtons(to: string, messageId: string): Promise<void>;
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
    const data = (await response.json().catch(() => null)) as { ok?: unknown; error_code?: unknown; description?: unknown; parameters?: { retry_after?: unknown } } | null;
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
        if (status === 400 && typeof data?.description === "string" && data.description.includes("message is not modified"))
          return { ok: true, status, attempts: attempt }; // khách đang thấy đúng nội dung này rồi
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

  /** Tín hiệu giao diện (vòng xoay, "đang nhập…", gỡ nút): một lần gọi, không bao giờ làm hỏng lượt tin. */
  async function signal(event: string, method: string, body: Record<string, unknown>) {
    try {
      const { response, data } = await call(method, body);
      if (!response.ok || data?.ok === false) console.error(event, JSON.stringify({ status: response.status }));
    } catch {
      console.error(event, JSON.stringify({ status: 0 }));
    }
  }

  return {
    async send(to, message) {
      const requests = toBotApiRequests(to, message);
      let attempts = 0, status = 0;
      for (const request of requests) {
        let result = await post(request);
        attempts += result.attempts;
        if (!result.ok && request.method === "editMessageText") {
          // Tin cũ đã bị xoá hoặc quá lâu để sửa: gửi tin mới, khách không bao giờ mất câu trả lời.
          const { message_id: _edited, ...body } = request.body;
          void _edited;
          result = await post({ method: "sendMessage", body });
          attempts += result.attempts;
        }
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
    answerCallback: (callbackQueryId) => signal("telegram_ack_failed", "answerCallbackQuery", { callback_query_id: callbackQueryId }),
    typing: (to) => signal("telegram_typing_failed", "sendChatAction", { chat_id: to, action: "typing" }),
    clearButtons: (to, messageId) => signal("telegram_clear_buttons_failed", "editMessageReplyMarkup", { chat_id: to, message_id: Number(messageId) }),
  };
}
