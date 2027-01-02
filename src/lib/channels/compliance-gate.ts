import { normalizeVietnamese } from "@/lib/menu-search";
import { redactSensitive, type SensitiveKind } from "@/lib/privacy";
import type { InboundMessage } from "./types";

/**
 * Compliance Gate (docs/compliance.md mục 6.7): chạy trước agent cho mỗi lượt tin của khách.
 * Thứ tự trong worker: che dữ liệu nhạy cảm → "dừng" → đang opt-out → "gặp nhân viên" → mode HUMAN →
 * đang chờ nhân viên → thông báo lần đầu → "dung" không dấu (hỏi lại) → agent. "xóa dữ liệu" (C-DP-3) được xử lý trước bước opt-out.
 *
 * Từ khoá chỉ khớp khi **cả tin nhắn** là từ khoá, cho phép vài từ đệm ("cho mình gặp nhân viên nhé").
 * Không khớp chuỗi con: "dung" (dừng, gõ không dấu) trùng với "dùng" trong "mình muốn dùng combo",
 * "nhân viên" xuất hiện trong "nhân viên ơi cho 2 gà" vẫn là gọi món.
 *
 * `maybe_stop`: "dung" gõ không dấu có thể là "dừng", "đúng", "dùng" hoặc tên Dung. Worker hỏi lại bằng nút, không ngừng ngay (C-WA-3c).
 */
export type GateKeyword = "stop" | "maybe_stop" | "start" | "human" | "resume_bot" | "erase";

const KEYWORDS: Record<GateKeyword, string[]> = {
  // C-WA-3
  stop: ["stop", "huy nhan tin", "unsubscribe", "ngung nhan tin"],
  maybe_stop: ["dung", "dung lai"], // readDung đọc dấu khách gõ để quyết định
  start: ["start", "bat dau"],
  // C-WA-6
  human: ["gap nhan vien", "nhan vien", "nguoi that", "gap nguoi that", "human", "agent", "noi chuyen voi nhan vien"],
  resume_bot: ["tiep tuc voi bot", "tiep tuc bot", "quay lai bot"],
  // C-DP-3
  erase: ["xoa du lieu", "xoa du lieu cua toi", "xoa thong tin", "xoa thong tin cua toi", "xoa het du lieu", "delete my data"],
};
// Bỏ dấu thì “đúng”, “dùng”, “Dũng”, “đừng” cũng thành “dung”, nhưng không phải yêu cầu ngừng nhận tin (C-WA-3). “dưng”, “dứng” vẫn được hiểu là “dừng” gõ thiếu hoặc nhầm dấu.
const ANOTHER_DUNG = /(?<!\p{L})(?:đ[uúùủũụưứừửữự]|d[úùủũụự])ng(?!\p{L})/iu;
const PLAIN_DUNG = /(?<!\p{L})dung(?!\p{L})/iu;
const LEADING = /^(?:(?:cho|cho minh|cho em|cho toi|minh|toi|em|muon|minh muon|toi muon|em muon|xin|vui long|please|i want)\s+)+/;
const TRAILING = /(?:\s+(?:nhe|nha|di|a|oi|voi|giup|giup minh|giup voi|ngay|please))+$/;

const foldedPhrase = (text: string) => normalizeVietnamese(text).replace(LEADING, "").replace(TRAILING, "").trim();

function readDung(text: string): GateKeyword | null {
  const typed = text.normalize("NFC");
  if (ANOTHER_DUNG.test(typed)) return null;
  return PLAIN_DUNG.test(typed) ? "maybe_stop" : "stop";
}

/** Từ khoá tuân thủ nếu cả tin nhắn là từ khoá đó; không thì null. */
export function gateKeyword(text: string): GateKeyword | null {
  const folded = foldedPhrase(text);
  if (!folded || folded.split(" ").length > 6) return null;
  for (const [keyword, phrases] of Object.entries(KEYWORDS) as [GateKeyword, string[]][])
    if (phrases.includes(folded)) return keyword === "maybe_stop" ? readDung(text) : keyword;
  return null;
}

/**
 * Từ khoá của cả lượt. Các tin gửi sát nhau được gộp thành một lượt, nên "dừng" gửi hai lần vẫn phải là "dừng" (C-WA-3).
 * Đã có tin nói rõ "dừng" thì không hỏi lại vì một tin "dung" khác.
 */
export function turnKeyword(texts: string[]): GateKeyword | null {
  const whole = gateKeyword(texts.join("\n"));
  if (whole || texts.length < 2) return whole;
  const kinds = new Set(texts.map(gateKeyword));
  if (kinds.has("stop")) kinds.delete("maybe_stop");
  return kinds.size === 1 ? [...kinds][0] : null;
}

/** Cả lượt chỉ có "dung" không dấu, kể cả "em Dung ạ": ở chỗ hỏi tên thì đây cũng có thể là tên khách. */
export function isPlainDung(texts: string[]): boolean {
  const plain = (text: string) => foldedPhrase(text) === "dung" && readDung(text) === "maybe_stop";
  return plain(texts.join("\n")) || (texts.length > 1 && texts.every(plain));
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
