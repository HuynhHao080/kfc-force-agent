import { TELEGRAM_API_BASE } from "./config";

/**
 * Chạy local không cần tunnel: hỏi Telegram có update mới (long polling `getUpdates`) rồi chuyển từng update, đúng thứ tự,
 * tới webhook local kèm header secret. URL Bot API chứa token: không bao giờ ghi log URL.
 */

export interface PollDeps {
  botToken: string;
  apiBase: string;
  forwardUrl: string;
  webhookSecret: string;
  /** `update_id` nhỏ nhất cần lấy; Telegram coi các update trước đó là đã xử lý. */
  offset: number;
  /** Giây Telegram giữ kết nối khi chưa có update (mặc định 25). */
  timeoutSec?: number;
  fetch?: typeof fetch;
  /** Webhook local không nhận một update: mã HTTP nó trả, hoặc null khi không gọi được (dev server chưa chạy, sai cổng). */
  onForwardFailed?: (status: number | null) => void;
}

/** Bot API trả lỗi. Chỉ giữ mã HTTP: không có URL (chứa token) hay nội dung phản hồi. */
export class TelegramApiError extends Error {
  constructor(readonly status: number) {
    super(`Bot API trả HTTP ${status}.`);
    this.name = "TelegramApiError";
  }
}

const botUrl = (apiBase: string, botToken: string, method: string) => `${(apiBase || TELEGRAM_API_BASE).replace(/\/+$/, "")}/bot${botToken}/${method}`;

async function callBotApi(doFetch: typeof fetch, url: string, body: Record<string, unknown>, timeoutMs: number) {
  const response = await doFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = (await response.json().catch(() => null)) as { ok?: unknown; result?: unknown } | null;
  if (!response.ok || data?.ok !== true) throw new TelegramApiError(response.status);
  return data.result;
}

/** Gợi ý cho người chạy demo theo mã HTTP. Không có token, URL, chat id hay nội dung tin. */
const FORWARD_HINTS: Record<string, string> = {
  "401": "secret của poller khác dev server: sửa .env.local xong phải chạy lại cả task Telegram demo",
  "503": "dev server chưa bật Telegram: kiểm tra TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, CHANNEL_ID_SECRET (32+ ký tự)",
  null: "không gọi được webhook local: dev server đã chạy chưa, đúng cổng chưa?",
};
const BOT_API_HINTS: Record<number, string> = {
  401: "TELEGRAM_BOT_TOKEN sai hoặc đã bị thu hồi",
  409: "bot đang được một poller khác dùng, bot vừa được đặt webhook, hoặc trình duyệt đang mở getUpdates: chỉ chạy một poller",
};

/** Ghi lỗi chuyển tin một lần cho mỗi đợt lỗi; đổi mã lỗi thì ghi lại; `recovered()` khi chuyển được để bắt đầu đợt mới. */
export function forwardFailureLog(log: (line: string) => void) {
  let last: number | null | undefined;
  return {
    failed(status: number | null) {
      if (status === last) return;
      last = status;
      const hint = FORWARD_HINTS[String(status)];
      log(`telegram_forward_failed ${JSON.stringify({ status })}${hint ? ` (${hint})` : ""}`);
    },
    recovered() {
      last = undefined;
    },
  };
}

/** Dòng log cho lỗi gọi Bot API: mã HTTP khi Telegram trả lỗi, còn lại chỉ tên lỗi (message có thể chứa URL, tức token). */
export function botApiErrorLine(event: string, error: unknown): string {
  if (error instanceof TelegramApiError) {
    const hint = BOT_API_HINTS[error.status];
    return `${event} ${JSON.stringify({ status: error.status })}${hint ? ` (${hint})` : ""}`;
  }
  return `${event} ${error instanceof Error ? error.name : "unknown"} (không gọi được Bot API: kiểm tra mạng)`;
}

/**
 * Một vòng: lấy update từ `offset`, chuyển lần lượt tới webhook local. Trả offset cho vòng sau: `update_id + 1` của
 * update cuối cùng được webhook nhận (2xx). Gặp update chuyển lỗi thì dừng và trả `update_id` của nó, để vòng sau lấy lại
 * đúng update đó (webhook bỏ trùng theo `tg:<update_id>`), và update sau không bao giờ đi trước update lỗi.
 */
export async function pollOnce(deps: PollDeps): Promise<number> {
  const doFetch = deps.fetch ?? fetch;
  const timeoutSec = deps.timeoutSec ?? 25;
  const result = await callBotApi(doFetch, botUrl(deps.apiBase, deps.botToken, "getUpdates"),
    { offset: deps.offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] }, (timeoutSec + 10) * 1000);
  let offset = deps.offset;
  for (const update of Array.isArray(result) ? result : []) {
    const id = (update as { update_id?: unknown } | null)?.update_id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) continue;
    let status: number | null = null;
    try {
      const response = await doFetch(deps.forwardUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": deps.webhookSecret },
        body: JSON.stringify(update),
        signal: AbortSignal.timeout(30_000),
      });
      status = response.status;
    } catch {
      status = null;
    }
    if (status === null || status < 200 || status > 299) {
      deps.onForwardFailed?.(status);
      return id;
    }
    offset = id + 1;
  }
  return offset;
}

/** Lệnh hiện trong nút Menu của bot. Mỗi lệnh phải có trong `COMMANDS` của normalize.ts. */
export const BOT_COMMANDS = [
  { command: "start", description: "Bắt đầu đặt món" },
  { command: "menu", description: "Xem thực đơn" },
  { command: "giohang", description: "Xem giỏ hàng" },
  { command: "donhang", description: "Xem đơn và đặt lại" },
  { command: "trogiup", description: "Cách dùng" },
];

/** Đăng ký danh sách lệnh với Telegram; gọi lại nhiều lần không sao. */
export async function registerCommands(deps: { botToken: string; apiBase: string; fetch?: typeof fetch }): Promise<void> {
  await callBotApi(deps.fetch ?? fetch, botUrl(deps.apiBase, deps.botToken, "setMyCommands"), { commands: BOT_COMMANDS }, 15_000);
}

/** Bot có đang đặt webhook không (ví dụ bot chạy trên AWS). Địa chỉ webhook không được trả ra hay ghi log. */
export async function hasWebhook(deps: { botToken: string; apiBase: string; fetch?: typeof fetch }): Promise<boolean> {
  const info = (await callBotApi(deps.fetch ?? fetch, botUrl(deps.apiBase, deps.botToken, "getWebhookInfo"), {}, 15_000)) as { url?: unknown } | null;
  return typeof info?.url === "string" && info.url !== "";
}

/** `getUpdates` không chạy khi bot đang đặt webhook. Chỉ gọi khi người chạy yêu cầu (`--take-over`): bot kia sẽ im lặng. */
export async function clearWebhook(deps: { botToken: string; apiBase: string; fetch?: typeof fetch }): Promise<void> {
  await callBotApi(deps.fetch ?? fetch, botUrl(deps.apiBase, deps.botToken, "deleteWebhook"), { drop_pending_updates: false }, 15_000);
}
