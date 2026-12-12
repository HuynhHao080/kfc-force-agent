/**
 * Giới hạn số lượt gọi agent của một khách (C-SEC-8). Chỉ đếm lượt thật sự gửi tới agent (tin chữ không thuộc bước
 * chốt đơn); "dừng", "gặp nhân viên", "xóa dữ liệu" và nút bấm luôn được xử lý. Mỗi lượt agent gọi tối đa 4 lần model,
 * nên 10 lượt/10 phút ≈ 40 lần gọi; trần chung `BEDROCK_DAILY_REQUEST_LIMIT` vẫn áp dụng cho cả hệ thống.
 * Mức cho đợt thử 5 người (người dùng duyệt 2026-12-12, trước đó 20/10 phút và 100/ngày): đủ đặt vài đơn mỗi ngày,
 * một số không thể dùng quá ~160 lần gọi model/ngày.
 * Bộ đếm nằm trong trạng thái hội thoại (local JSON hoặc DynamoDB), nên đúng cả khi Lambda chạy nhiều lần.
 */
export interface AgentRateLimit {
  windowMs: number;
  perWindow: number;
  perDay: number;
}

export const AGENT_RATE_LIMIT: AgentRateLimit = { windowMs: 10 * 60 * 1000, perWindow: 10, perDay: 40 };

export interface AgentUsage {
  /** Đầu cửa sổ ngắn hiện tại (ISO). */
  windowStart: string;
  windowCount: number;
  /** Ngày theo giờ Việt Nam (UTC+7), dạng YYYY-MM-DD. */
  day: string;
  dayCount: number;
  /** Lúc hết bị chặn của lần chặn đã báo khách; chỉ báo một lần cho mỗi lần chặn. */
  notifiedUntil?: string;
}

export type RateDecision =
  | { allowed: true; usage: AgentUsage }
  | { allowed: false; usage: AgentUsage; reason: "window" | "day"; notify: boolean };

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function vietnamDay(at: number): string {
  return new Date(at + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function nextVietnamMidnight(at: number): number {
  const day = vietnamDay(at);
  return Date.parse(`${day}T00:00:00.000Z`) - VN_OFFSET_MS + 24 * 60 * 60 * 1000;
}

/** Quyết định cho một lượt mới. Không đổi gì nếu bị chặn, trừ việc ghi đã báo khách. */
export function checkAgentRate(usage: AgentUsage | undefined, now: Date, limit: AgentRateLimit = AGENT_RATE_LIMIT): RateDecision {
  const at = now.getTime();
  const day = vietnamDay(at);
  const sameWindow = usage && at - Date.parse(usage.windowStart) < limit.windowMs && at >= Date.parse(usage.windowStart);
  const current: AgentUsage = {
    windowStart: sameWindow ? usage.windowStart : now.toISOString(),
    windowCount: sameWindow ? usage.windowCount : 0,
    day,
    dayCount: usage && usage.day === day ? usage.dayCount : 0,
    ...(usage?.notifiedUntil && Date.parse(usage.notifiedUntil) > at ? { notifiedUntil: usage.notifiedUntil } : {}),
  };
  const reason = current.dayCount >= limit.perDay ? "day" : current.windowCount >= limit.perWindow ? "window" : null;
  if (!reason) {
    const { notifiedUntil: _cleared, ...rest } = current;
    void _cleared;
    return { allowed: true, usage: { ...rest, windowCount: rest.windowCount + 1, dayCount: rest.dayCount + 1 } };
  }
  const until = new Date(reason === "day" ? nextVietnamMidnight(at) : Date.parse(current.windowStart) + limit.windowMs).toISOString();
  const notify = current.notifiedUntil !== until;
  return { allowed: false, reason, notify, usage: { ...current, notifiedUntil: until } };
}
