import { normalizeVietnamese } from "@/lib/menu-search";
import { redactSensitive, type SensitiveKind } from "@/lib/privacy";
import type { InboundMessage } from "./types";

/**
 * Compliance Gate (docs/compliance.md mục 6.7): chạy trước agent cho mỗi lượt tin của khách.
 * Thứ tự trong worker: che dữ liệu nhạy cảm → "dừng" → đang opt-out → "gặp nhân viên" → mode HUMAN →
 * đang chờ nhân viên → thông báo lần đầu → agent. "xóa dữ liệu" (C-DP-3) được xử lý trước bước opt-out.
 *
 * Từ khoá chỉ khớp khi **cả tin nhắn** là từ khoá, cho phép vài từ đệm ("cho mình gặp nhân viên nhé").
 * Không khớp chuỗi con: "dung" (dừng, gõ không dấu) trùng với "dùng" trong "mình muốn dùng combo",
 * "nhân viên" xuất hiện trong "nhân viên ơi cho 2 gà" vẫn là gọi món.
 */
export type GateKeyword = "stop" | "start" | "human" | "resume_bot" | "erase";

const KEYWORDS: Record<GateKeyword, string[]> = {
  // C-WA-3
  stop: ["stop", "dung", "dung lai", "huy nhan tin", "unsubscribe", "ngung nhan tin"],
  start: ["start", "bat dau"],
  // C-WA-6
  human: ["gap nhan vien", "nhan vien", "nguoi that", "gap nguoi that", "human", "agent", "noi chuyen voi nhan vien"],
  resume_bot: ["tiep tuc voi bot", "tiep tuc bot", "quay lai bot"],
  // C-DP-3
  erase: ["xoa du lieu", "xoa du lieu cua toi", "xoa thong tin", "xoa thong tin cua toi", "xoa het du lieu", "delete my data"],
};
// Bỏ dấu thì “đúng”, “dùng”, “Dũng”, “đừng” cũng thành “dung”, nhưng không phải yêu cầu ngừng nhận tin (C-WA-3). “dung”, “dưng”, “dứng” vẫn được hiểu là “dừng” gõ thiếu hoặc nhầm dấu.
const ANOTHER_DUNG = /(?<!\p{L})(?:đ[uúùủũụưứừửữự]|d[úùủũụự])ng(?!\p{L})/iu;
const LEADING = /^(?:(?:cho|cho minh|cho em|cho toi|minh|toi|em|muon|minh muon|toi muon|em muon|xin|vui long|please|i want)\s+)+/;
const TRAILING = /(?:\s+(?:nhe|nha|di|a|oi|voi|giup|giup minh|giup voi|ngay|please))+$/;

/** Từ khoá tuân thủ nếu cả tin nhắn là từ khoá đó; không thì null. */
export function gateKeyword(text: string): GateKeyword | null {
  const folded = normalizeVietnamese(text).replace(LEADING, "").replace(TRAILING, "").trim();
  if (!folded || folded.split(" ").length > 6) return null;
  for (const [keyword, phrases] of Object.entries(KEYWORDS) as [GateKeyword, string[]][])
    if (phrases.includes(folded)) return keyword === "stop" && ANOTHER_DUNG.test(text.normalize("NFC")) ? null : keyword;
  return null;
}

/**
 * Che dữ liệu nhạy cảm trong tin chữ của khách trước khi lưu, ghi lịch sử hay gửi cho LLM (C-DP-4b).
 * Trả về tin đã che và các loại dữ liệu đã che (không có giá trị gốc).
 */
export function redactTurn(messages: InboundMessage[]): { messages: InboundMessage[]; kinds: SensitiveKind[] } {
  const kinds = new Set<SensitiveKind>();
  const redacted = messages.map((message) => {
    if (message.kind !== "text" || !message.text) return message;
    const result = redactSensitive(message.text);
    result.kinds.forEach((kind) => kinds.add(kind));
    return result.kinds.length ? { ...message, text: result.text } : message;
  });
  return { messages: redacted, kinds: [...kinds] };
}
