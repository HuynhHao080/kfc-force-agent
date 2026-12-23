/* eslint-disable @typescript-eslint/no-require-imports -- Local demo: forward Telegram Bot API updates to the local webhook (long polling, no tunnel). */
// Chạy cùng `npm run dev`: hỏi Telegram có tin mới rồi chuyển vào /api/channels/telegram/webhook.
// Không ghi log token, URL Bot API, chat id hay nội dung tin: chỉ mã HTTP (kèm gợi ý) hoặc tên lỗi.
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.cwd());
require("./register-typescript.cjs");
const { botApiErrorLine, clearWebhook, forwardFailureLog, hasWebhook, pollOnce, registerCommands } = require("../src/lib/channels/telegram/poller.ts");
const { readTelegramConfig } = require("../src/lib/channels/telegram/config.ts");

const DEFAULT_FORWARD_URL = "http://localhost:3000/api/channels/telegram/webhook";
const RETRY_MS = 2000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

process.on("SIGINT", () => {
  console.log("Đã dừng chuyển tin Telegram.");
  process.exit(0);
});

async function main() {
  const config = readTelegramConfig();
  if (!config.botToken || !config.webhookSecret) {
    console.error("Thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_WEBHOOK_SECRET trong .env.local (xem docs/telegram-channel.md).");
    process.exit(1);
  }
  const forwardUrl = process.env.TELEGRAM_FORWARD_URL?.trim() || DEFAULT_FORWARD_URL;
  // Telegram không cho một bot vừa dùng webhook vừa hỏi tin. Bot đang đặt webhook là bot chạy trên máy chủ: không tự xoá.
  const bot = { botToken: config.botToken, apiBase: config.apiBase };
  try {
    if (process.argv.includes("--take-over")) await clearWebhook(bot);
    else if (await hasWebhook(bot)) {
      console.error("Bot này đang nhận tin qua webhook (thường là bot trên AWS), nên không chạy poller: chạy thì bot kia sẽ im lặng.");
      console.error("Dùng token của bot thử trên máy trong .env.local. Nếu chắc chắn muốn gỡ webhook: npm run telegram:poll -- --take-over");
      process.exit(1);
    }
  } catch (error) {
    console.error(botApiErrorLine("Không kiểm tra hoặc không gỡ được webhook của bot:", error));
    process.exit(1);
  }
  try {
    await registerCommands(bot);
  } catch (error) {
    // Bot vẫn chạy được: khách chỉ không thấy danh sách lệnh trong nút Menu.
    console.error(botApiErrorLine("Chưa đăng ký được danh sách lệnh:", error));
  }
  console.log("telegram_poll_started: đang chờ tin nhắn Telegram (Ctrl+C để dừng).");
  // Webhook local từ chối hoặc không gọi được: ghi một lần mỗi đợt lỗi, kèm mã HTTP và gợi ý.
  const forwardLog = forwardFailureLog((line) => console.error(line));
  let offset = 0;
  for (;;) {
    const started = Date.now();
    let forwardFailed = false;
    try {
      const next = await pollOnce({
        botToken: config.botToken, apiBase: config.apiBase, forwardUrl, webhookSecret: config.webhookSecret, offset,
        onForwardFailed: (status) => {
          forwardFailed = true;
          forwardLog.failed(status);
        },
      });
      if (!forwardFailed) forwardLog.recovered();
      // Không tiến được mà trả về ngay: webhook local đang lỗi hoặc chưa chạy, chờ rồi thử lại thay vì lặp liên tục.
      if (next === offset && Date.now() - started < 1000) await sleep(RETRY_MS);
      offset = next;
    } catch (error) {
      console.error(botApiErrorLine("telegram_poll_failed", error));
      await sleep(RETRY_MS);
    }
  }
}

main();
