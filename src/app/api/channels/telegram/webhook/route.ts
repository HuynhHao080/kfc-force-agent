import { readTelegramConfig } from "@/lib/channels/telegram/config";
import { localTelegramRuntime } from "@/lib/channels/telegram/local-runtime";
import { MAX_TELEGRAM_UPDATE_BYTES, handleTelegramUpdate } from "@/lib/channels/telegram/webhook";
import type { WebhookResponse } from "@/lib/channels/whatsapp/webhook";

/**
 * Cổng nhận update của Telegram Bot API: trên AWS Telegram gọi thẳng webhook này; trên máy thử, `npm run telegram:poll`
 * chuyển update tới đây. Không dùng cookie/origin của khách web: xác thực bằng header X-Telegram-Bot-Api-Secret-Token.
 * Chỉ có POST; GET trả 405.
 */
const respond = (result: WebhookResponse) =>
  new Response(result.body, { status: result.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  // Telegram chỉ chạy với hàng đợi trong tiến trình (không có cổng Lambda/SQS cho Telegram).
  if (process.env.CHANNEL_QUEUE_DRIVER?.trim().toLowerCase() === "sqs") return respond({ status: 503, body: "Not configured" });
  const config = readTelegramConfig();
  // Thiếu token, secret hoặc CHANNEL_ID_SECRET: từ chối thay vì nhận tin rồi không trả lời được.
  const runtime = localTelegramRuntime(config);
  if (!runtime) return respond({ status: 503, body: "Not configured" });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_TELEGRAM_UPDATE_BYTES) return respond({ status: 413, body: "Payload too large" });
  const rawBody = new Uint8Array(await request.arrayBuffer());
  return respond(await handleTelegramUpdate({
    rawBody,
    secretHeader: request.headers.get("x-telegram-bot-api-secret-token"),
    webhookSecret: config.webhookSecret,
    queue: runtime.queue,
    ackCallback: runtime.ackCallback,
  }));
}
