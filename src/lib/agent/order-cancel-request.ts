import { normalizeVietnamese } from "@/lib/menu-search";

const NEGATED = /\b(?:khong|dung|chua|ko|k)\s+(?:muon\s+|can\s+|co\s+)?(?:huy|cancel)\b/;
const CANCEL_ORDER = /\b(?:huy|cancel)\s+(?:cai\s+|luon\s+)?(?:don|order)\b/;
const CANCEL_DRAFT = /\bhuy (?:buoc )?chot don\b/;
const DRAFT_COMMAND = /^(?:(?:cho|giup) (?:minh|toi|em) |(?:minh|toi|em) muon )?huy (?:buoc )?chot don(?: (?:giup|gium|ho) (?:minh|toi|em))?(?: nhe| nha| di| a)?$/;

export interface CancelOrderRequest {
  /** Mã hiển thị của đơn, có thể gồm toàn chữ số. */
  codes: string[];
  /** Khách dùng dấu #. Mã sai định dạng cũng không được tự thay bằng đơn khác. */
  explicit: boolean;
}

/** Dùng chung cho agent và bước chốt đơn. Không đọc giỏ hay chọn đơn ở đây. */
export function cancelOrderRequest(message: string): CancelOrderRequest | null {
  const text = normalizeVietnamese(message);
  if (!CANCEL_ORDER.test(text) || NEGATED.test(text) || CANCEL_DRAFT.test(text)) return null;
  if (/#(?!\s*[0-9a-f]{8}(?![0-9a-z]))/i.test(message)) return { codes: [], explicit: true };
  const codes = [...message.matchAll(/(?:^|[^0-9a-z])#?\s*([0-9a-f]{8})(?![0-9a-z])/gi)].map((match) => `#${match[1].toUpperCase()}`);
  return { codes: [...new Set(codes)], explicit: message.includes("#") };
}

/** Khi khách đang điền đơn mới, không tự chọn một đơn đã đặt dù chỉ có một đơn còn huỷ được. */
export function checkoutCancelIntent(message: string): "draft" | "placed" | "clarify" | null {
  const text = normalizeVietnamese(message);
  if (DRAFT_COMMAND.test(text)) return "draft";
  if (CANCEL_DRAFT.test(text)) return "clarify";
  if (!CANCEL_ORDER.test(text)) return null;
  const request = cancelOrderRequest(message);
  return request?.codes.length === 1 ? "placed" : "clarify";
}
