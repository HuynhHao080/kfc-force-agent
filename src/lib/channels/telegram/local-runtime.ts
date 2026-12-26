import { createLocalInboundQueue, type LocalInboundQueue } from "../queue";
import { createTurnDebouncer } from "../debounce";
import { createChannelWorker, type ChannelWorkerDeps } from "../worker";
import { servicesCommercePort } from "../commerce";
import { servicesTranscript } from "../transcript";
import { notifyOrderStatus, type OrderStatusUpdate } from "../order-notifications";
import { createOutboundGuard, createTelegramTransport, type OutboundGuard } from "../outbound-guard";
import type { TelegramConfig } from "./config";
import { telegramUserId } from "./identity";

export interface LocalTelegramRuntime {
  queue: LocalInboundQueue;
  /** Gửi ngay các cụm tin đang chờ gộp và đợi xử lý xong (test, tắt tiến trình). */
  drain(): Promise<void>;
  /** Báo khách Telegram khi đơn đổi trạng thái (gọi sau khi admin chuyển trạng thái thành công); khách WhatsApp bị bỏ qua. */
  notifyOrder(order: OrderStatusUpdate): Promise<string>;
  /** Gửi tin qua Outbound Guard (nhân viên nhắn khách khi tiếp quản). Không có đường gửi nào bỏ qua guard. */
  outbound: OutboundGuard;
  /** Tắt vòng xoay trên nút khách vừa bấm (`answerCallbackQuery`). */
  ackCallback(id: string): Promise<void>;
}

const shared = globalThis as typeof globalThis & { kfcTelegramLocalRuntime?: LocalTelegramRuntime };

const services = () => import("@/lib/agent/agent-core").then((module) => module.services);

/**
 * Runtime local cho cổng Next.js (một tiến trình), giống WhatsApp: hàng đợi trong tiến trình → gộp tin liên tiếp →
 * worker → ChatService và các service giỏ/đơn (cùng pipeline với web, khoá theo khách) → gửi qua Bot API.
 * Thiếu token, secret của webhook hoặc CHANNEL_ID_SECRET thì trả null để route từ chối (503).
 */
export function localTelegramRuntime(
  config: TelegramConfig,
  env: Record<string, string | undefined> = process.env,
): LocalTelegramRuntime | null {
  if (shared.kfcTelegramLocalRuntime) return shared.kfcTelegramLocalRuntime;
  const secret = env.CHANNEL_ID_SECRET?.trim();
  if (!secret || secret.length < 32 || !config.botToken || !config.webhookSecret) return null;
  const transport = createTelegramTransport(config);
  const debounceMs = Number(env.CHANNEL_DEBOUNCE_MS ?? 2500);

  const deps: ChannelWorkerDeps = {
    customerId: (chatId) => telegramUserId(chatId, secret),
    // Nạp service container khi có tin đầu tiên, không phải lúc import route.
    states: {
      recordInbound: async (input) => (await services()).channelStateService.recordInbound(input),
      update: async (channel, customerId, change) => (await services()).channelStateService.update(channel, customerId, change),
      releaseToBot: async (channel, customerId, takenOverAt) => (await services()).channelStateService.releaseToBot(channel, customerId, takenOverAt),
      recordEvent: async (event) => (await services()).channelStateService.recordEvent(event),
    },
    agent: {
      async chat({ userId, message, confirm, confirmationId }) {
        const [container, { chatRequestSchema }] = await Promise.all([services(), import("@/lib/validation/chat")]);
        // Cùng khoá phiên với route web và AgentCore: chat_<userId>. confirm chỉ có khi khách bấm nút xác nhận.
        const request = chatRequestSchema.parse({
          platform: "telegram", userId, sessionId: `chat_${userId}`, message,
          ...(confirm ? { confirm: true, confirmationId } : {}),
        });
        return container.chatService.processChat(request);
      },
    },
    commerce: servicesCommercePort(),
    transcript: servicesTranscript(),
    sender: transport,
    outbound: config.outbound,
    inbound: config.inbound,
    erasure: {
      activeOrders: async (userId) => (await services()).channelErasureService.activeOrders(userId),
      erase: async (channel, customerId) => (await services()).channelErasureService.erase(channel, customerId),
    },
    lock: async (key, run) => (await import("@/lib/server/user-lock")).withUserLock(key, run),
  };
  const worker = createChannelWorker(deps);
  const debouncer = createTurnDebouncer((batch) => worker.handleTurn(batch), {
    windowMs: Number.isFinite(debounceMs) && debounceMs >= 0 && debounceMs <= 10_000 ? debounceMs : 2500,
  });
  const queue = createLocalInboundQueue(async (message) => debouncer.push(message));
  shared.kfcTelegramLocalRuntime = {
    queue,
    outbound: createOutboundGuard({ transport, policy: config.outbound, events: { record: (event) => deps.states.recordEvent(event) } }),
    async drain() {
      await queue.idle();
      await debouncer.flushAll();
    },
    async notifyOrder(order) {
      return notifyOrderStatus({ channel: "telegram", states: (await services()).channelStateService, sender: transport, policy: config.outbound }, order);
    },
    ackCallback: (id) => transport.answerCallback(id),
  };
  return shared.kfcTelegramLocalRuntime;
}
