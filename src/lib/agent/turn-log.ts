import { createHash, randomBytes } from "node:crypto";
import type { AgentTurnStep } from "./turn-steps";

/** Thông tin kỹ thuật của một lượt có gọi model. */
export interface TurnTech {
  modelId: string | null;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  promptSha256: string;
  semanticVersion: string;
  catalogVersion: string;
}

/**
 * Một mục ở tab Giám sát AI: một tin của khách hoặc một lần khách bấm xác nhận.
 * Không chứa lời khách, câu trả lời, tham số công cụ, thông tin liên hệ hay mã nhận dạng.
 */
export interface AgentTurn {
  id: number;
  /** Số thứ tự hội thoại từ khi server chạy; không suy ngược ra khách. */
  session: number;
  channel: "web" | "whatsapp" | "telegram";
  at: string;
  latencyMs: number;
  confirm: boolean;
  steps: AgentTurnStep[];
  /** So chữ ký giỏ ở đầu và cuối lượt. */
  cart: "changed" | "unchanged" | "unknown";
  tech?: TurnTech;
}

/** Phản hồi của GET /api/admin/agent-turns. `active`: server có đang chạy agent dùng công cụ không. */
export interface AgentTurnFeed { active: boolean; turns: AgentTurn[] }

export const TURN_LOG_LIMIT = 50;

/** Bộ nhớ của một tiến trình, mất khi khởi động lại (giống run-status.ts). */
interface TurnLog { nextId: number; nextSession: number; salt: Buffer; sessions: Map<string, number>; turns: AgentTurn[] }
const shared = globalThis as typeof globalThis & { kfcAgentTurns?: TurnLog };
const log: TurnLog = (shared.kfcAgentTurns ??= { nextId: 1, nextSession: 1, salt: randomBytes(32), sessions: new Map(), turns: [] });

/** Ghi một mục. Không bao giờ ném lỗi: nhật ký hỏng thì lượt chat của khách vẫn chạy. */
export function recordAgentTurn(sessionId: string, turn: Omit<AgentTurn, "id" | "session">): void {
  try {
    // Mã phiên chứa mã khách nên chỉ giữ chuỗi băm có muối riêng của lần chạy này.
    const key = createHash("sha256").update(log.salt).update(sessionId).digest("hex");
    const session = log.sessions.get(key) ?? log.nextSession++;
    log.sessions.delete(key);
    log.sessions.set(key, session);
    if (log.sessions.size > 500) log.sessions.delete(log.sessions.keys().next().value!);
    log.turns.unshift({ ...turn, steps: turn.steps.map((step) => ({ ...step })), id: log.nextId++, session });
    log.turns.length = Math.min(log.turns.length, TURN_LOG_LIMIT);
  } catch (error) {
    console.error("agent_turn_log_failed", error instanceof Error ? error.name : "unknown");
  }
}

/** Các mục gần nhất, mới nhất trước. */
export const listAgentTurns = (): AgentTurn[] => structuredClone(log.turns);
