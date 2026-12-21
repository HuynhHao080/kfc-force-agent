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
  // Không đưa URL hay body phản hồi vào lỗi: chỉ mã HTTP.
  if (!response.ok || data?.ok !== true) throw new Error(`Bot API trả HTTP ${response.status}.`);
  return data.result;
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
    let delivered = false;
    try {
      const response = await doFetch(deps.forwardUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": deps.webhookSecret },
        body: JSON.stringify(update),
        signal: AbortSignal.timeout(30_000),
      });
      delivered = response.ok;
    } catch {
      delivered = false;
    }
    if (!delivered) return id;
    offset = id + 1;
  }
  return offset;
}

/** `getUpdates` không chạy khi bot đang đặt webhook: xoá webhook một lần trước khi poll (giữ update đang chờ). */
export async function clearWebhook(deps: { botToken: string; apiBase: string; fetch?: typeof fetch }): Promise<void> {
  await callBotApi(deps.fetch ?? fetch, botUrl(deps.apiBase, deps.botToken, "deleteWebhook"), { drop_pending_updates: false }, 15_000);
}
