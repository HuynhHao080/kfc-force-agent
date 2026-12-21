import type { InboundQueue } from "../queue";
import { sameSecret } from "../whatsapp/signature";
import type { WebhookResponse } from "../whatsapp/webhook";
import { normalizeUpdate } from "./normalize";

/** Update của Telegram nhỏ; giới hạn để không parse body lớn bất thường. */
export const MAX_TELEGRAM_UPDATE_BYTES = 1_000_000;

const reply = (status: number, body: string): WebhookResponse => ({ status, body });

/**
 * POST một `Update` của Bot API (từ webhook của Telegram hoặc từ poller local):
 * kiểm header secret (constant-time) → parse → chuẩn hoá → tắt vòng xoay của nút → đưa vào hàng đợi → 200.
 * Chưa cấu hình secret: 503. Sai/thiếu secret: 401, không parse, không đưa gì vào hàng đợi.
 * Hàng đợi lỗi: 500 để Telegram (hoặc poller) gửi lại; hàng đợi bỏ update trùng theo `tg:<update_id>`.
 */
export async function handleTelegramUpdate(input: {
  rawBody: Uint8Array;
  secretHeader: string | null | undefined;
  webhookSecret: string | undefined;
  queue: InboundQueue;
  ackCallback?: (id: string) => Promise<void>;
}): Promise<WebhookResponse> {
  if (!input.webhookSecret) return reply(503, "Not configured");
  if (input.rawBody.byteLength > MAX_TELEGRAM_UPDATE_BYTES) return reply(413, "Payload too large");
  if (!input.secretHeader || !sameSecret(input.secretHeader, input.webhookSecret)) return reply(401, "Invalid secret");
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(input.rawBody).toString("utf8"));
  } catch {
    return reply(400, "Invalid JSON");
  }
  const { message, callbackQueryId } = normalizeUpdate(payload);
  // Không chờ: trả lời Telegram nhanh; lỗi tắt vòng xoay không ảnh hưởng tới việc xử lý tin.
  if (callbackQueryId && input.ackCallback) {
    try {
      void input.ackCallback(callbackQueryId).catch(() => undefined);
    } catch {
      // Bỏ qua: chỉ là tín hiệu giao diện.
    }
  }
  try {
    if (message) await input.queue.enqueue([message]);
  } catch (error) {
    console.error("telegram_enqueue_failed", error instanceof Error ? error.name : "unknown");
    return reply(500, "Retry later");
  }
  return reply(200, "OK");
}
