import { AGENT_RATE_LIMIT, checkAgentRate, type AgentUsage } from "@/lib/channels/rate-limit";
import { DomainError } from "@/lib/domain-error";
import { assistantUsage } from "./assistant-usage";

/**
 * Giới hạn chat web (C-SEC-8, #212). Web mở công khai và dùng chung hạn mức gọi model với các kênh nhắn tin.
 * Bộ đếm nằm trong bộ nhớ của một tiến trình như `login-limit.ts`; khởi động lại thì đếm lại từ đầu.
 */
const state = globalThis as typeof globalThis & { kfcWebChatUsage?: Map<string, AgentUsage> };
const usageByCustomer = (state.kfcWebChatUsage ??= new Map());

/** Phần hạn mức ngày để dành cho Telegram và WhatsApp. Xoá cookie là thành khách mới, nên giới hạn theo khách chưa đủ. */
const RESERVED_SHARE = 0.4;

const refuse = (message: string) => new DomainError("CHAT_LIMIT", message, 429);

/** Gọi trước mỗi tin chat web có thể gọi model. Không tính nút xác nhận và nút chọn món. AI giả lập không bị giới hạn. */
export function consumeWebChatTurn(userId: string, now = new Date()): void {
  const budget = assistantUsage();
  if (budget.provider !== "bedrock") return;
  if (budget.limit && budget.remaining !== null && budget.remaining <= Math.ceil(budget.limit * RESERVED_SHARE))
    throw refuse("Phần chat trên web đã dùng hết lượt AI của hôm nay. Bạn vẫn xem thực đơn, sửa giỏ và đặt món bằng nút được nhé.");
  const at = now.getTime();
  for (const [customer, usage] of usageByCustomer)
    if (at - Date.parse(usage.windowStart) > 24 * 60 * 60 * 1000) usageByCustomer.delete(customer);
  const decision = checkAgentRate(usageByCustomer.get(userId), now, AGENT_RATE_LIMIT);
  usageByCustomer.set(userId, decision.usage);
  if (!decision.allowed)
    throw refuse(decision.reason === "day"
      ? "Hôm nay bạn đã dùng hết lượt chat với trợ lý. Bạn vẫn xem thực đơn, sửa giỏ và đặt món bằng nút được nhé."
      : "Bạn nhắn khá nhiều trong thời gian ngắn. Chờ ít phút rồi nhắn tiếp nhé; giỏ và các nút vẫn dùng được.");
}
