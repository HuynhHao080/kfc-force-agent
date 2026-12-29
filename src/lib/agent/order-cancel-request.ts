import { normalizeVietnamese } from "@/lib/menu-search";

const NEGATED = /\b(?:khong|dung|chua|ko|k)\s+(?:muon\s+|can\s+|co\s+)?(?:huy|cancel)\b/;
const CANCEL_ORDER = /\b(?:huy|cancel)\s+(?:cai\s+|luon\s+)?(?:don|order)\b/;
const CANCEL_DRAFT = /\bhuy (?:buoc )?chot don\b/;
const WITHDRAW_UNNAMED = /^(?:(?:thoi|minh|toi|em) )*(?:khong|dung|chua|ko|k) (?:muon |can |co )?(?:huy|cancel) (?:cai |luon )?(?:don|order)(?: hang)?(?: nay| do)?(?: nua)?(?: nhe| nha| a)?$/;
const DRAFT_COMMAND = /^(?:(?:cho|giup) (?:minh|toi|em) |(?:minh|toi|em) muon )?huy (?:buoc )?chot don(?: (?:giup|gium|ho) (?:minh|toi|em))?(?: nhe| nha| di| a)?$/;

export interface CancelOrderRequest {
  /** Mã hiển thị của đơn, có thể gồm toàn chữ số. */
  codes: string[];
  /** Khách dùng dấu #. Mã sai định dạng cũng không được tự thay bằng đơn khác. */
  explicit: boolean;
}

function orderReferences(message: string): CancelOrderRequest {
  if (/#(?!\s*[0-9a-f]{8}(?![0-9a-z]))/i.test(message)) return { codes: [], explicit: true };
  const codes = [...message.matchAll(/(?:^|[^0-9a-z])#?\s*([0-9a-f]{8})(?![0-9a-z])/gi)].map((match) => `#${match[1].toUpperCase()}`);
  return { codes: [...new Set(codes)], explicit: message.includes("#") };
}

/** Dùng chung cho agent và bước chốt đơn. Không đọc giỏ hay chọn đơn ở đây. */
export function cancelOrderRequest(message: string): CancelOrderRequest | null {
  const text = normalizeVietnamese(message);
  if (!CANCEL_ORDER.test(text) || NEGATED.test(text) || CANCEL_DRAFT.test(text)) return null;
  return orderReferences(message);
}

type CheckoutCancelIntent =
  | { kind: "draft" | "placed" | "clarify" | "unclearWithdrawal" }
  | { kind: "withdraw"; code?: string };

/** Khi khách đang điền đơn mới, không tự chọn một đơn đã đặt dù chỉ có một đơn còn huỷ được. */
export function checkoutCancelIntent(message: string): CheckoutCancelIntent | null {
  const text = normalizeVietnamese(message);
  if (DRAFT_COMMAND.test(text)) return { kind: "draft" };
  if (CANCEL_DRAFT.test(text)) return { kind: "clarify" };
  if (!CANCEL_ORDER.test(text)) return null;
  const { codes, explicit } = orderReferences(message);
  if (NEGATED.test(text)) {
    if (codes.length === 1) return { kind: "withdraw", code: codes[0] };
    // Không coi mã gõ dở hay nhiều mã là yêu cầu rút không nêu mã.
    if (!explicit && !codes.length && WITHDRAW_UNNAMED.test(text)) return { kind: "withdraw" };
    return { kind: "unclearWithdrawal" };
  }
  return { kind: codes.length === 1 ? "placed" : "clarify" };
}
