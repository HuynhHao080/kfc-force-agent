import { normalizeVietnamese } from "@/lib/services/menu-service";

/**
 * Nhận ra mã giảm giá khách gửi trong chat (B4). Chỉ đọc chữ, không kiểm mã: `PromotionService.evaluate`
 * mới quyết định mã có dùng được và giảm bao nhiêu. Cùng một định nghĩa cho bước xem lại đơn WhatsApp
 * (`checkout-flow.ts`) và cho agent khi khách gửi mã giữa cuộc chat.
 */
const CODE = /^[A-Za-z0-9_-]{3,24}$/;
const isCodeToken = (token: string) => CODE.test(token) && /[A-Za-z0-9]/.test(token);
/** Mã hợp lệ theo schema (`promotionCode`): chữ in hoa hoặc có số, để "mã nào", "mã giảm giá" không bị coi là mã. */
const looksLikeCode = (token: string) => isCodeToken(token) && (/\d/.test(token) || token === token.toUpperCase());

const LEAD = /^(?:cho minh |minh co |toi co |em co |co |dung |ap |ap dung |nhap |them )?(?:ma giam gia|ma khuyen mai|ma|voucher|coupon|code)\s*[:\-]?\s*$/;
const TAIL = /^(?:duoc khong|duoc ko|khong|ko|nhe|nha|a|di|voi)?$/;

/**
 * Mã khách gửi, viết hoa; null nếu câu không phải là gửi mã.
 * `bare`: chấp nhận cả câu chỉ có một mã (ví dụ "KFC20"), dùng ở bước xem lại đơn.
 */
export function promotionCodeMention(message: string, options: { bare?: boolean } = {}): string | null {
  const raw = message.normalize("NFC").trim().replace(/[.!?]+$/, "");
  // Một chữ in hoa ngắn ("OK", "YES", "COD") không phải mã: mã đứng một mình phải có số hoặc dài từ 6 ký tự.
  if (options.bare && looksLikeCode(raw) && (/\d/.test(raw) || raw.length >= 6)) return raw.toUpperCase();
  const tokens = raw.split(/\s+/);
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i].replace(/^[:\-]+/, "");
    if (!looksLikeCode(token)) continue;
    const before = normalizeVietnamese(tokens.slice(0, i).join(" ")) + " ";
    const after = normalizeVietnamese(tokens.slice(i + 1).join(" "));
    if (LEAD.test(before) && TAIL.test(after)) return token.toUpperCase();
  }
  return null;
}

const CODE_TOPIC = /\b(?:ma giam gia|ma khuyen mai|ma uu dai|ma giam|voucher|coupon)\b/g;
/** "xem mã", "còn mã nào": chỉ có chữ "mã". Không nhận "xem mã đơn". */
const SHORT_TOPIC = /\b(?:xem|co|con) ma\b(?! don)|\bma (?:nao|gi)\b/;
/** Các chữ thường đi cùng câu hỏi về mã. Có chữ nào khác (tên món, số lượng…) thì câu còn ý khác, để agent trả lời. */
const QUESTION_WORDS = new Set(("a ah ai an ap ban ben cac cach cai can chi cho co con cua da dang danh dau day di do don dung duoc em gi gio giup "
  + "hay het hien hoi hom khach khong ko k la lam lay luc ma minh moi muon nao nay nhap nhe nhi nhieu nhung nhu nua o quan ra roi sach sao shop su "
  + "tai the thi toi u va vay voi xai xem xin y").split(" "));

/** Khách hỏi có mã giảm giá nào, hoặc dùng mã thế nào, và chỉ hỏi việc đó. Mã cụ thể ("mã KFC20") là việc của `promotionCodeMention`. */
export function asksAboutPromotions(message: string): boolean {
  const raw = message.normalize("NFC").toLowerCase(), text = normalizeVietnamese(message);
  if (promotionCodeMention(message) || removePromotionMention(message)) return false;
  const rest = text.replace(CODE_TOPIC, " ");
  // Không có dấu thì "ma" có thể là "mà": chỉ nhận khi khách gõ đúng "mã", hoặc gõ cả câu không dấu.
  const short = SHORT_TOPIC.test(text) && (raw.includes("mã") || !/[^\u0000-\u007f]/.test(raw));
  return (rest !== text || short) && rest.split(/\s+/).filter(Boolean).every((word) => QUESTION_WORDS.has(word));
}

const REMOVE_LEAD = /^(?:bo|xoa|huy|khong dung|thoi khong dung) (?:ma|ma giam gia|ma khuyen mai|voucher|coupon|code)$/;
const REMOVE_TAIL = /^(?:(?:nua|di|giup minh|gium minh|duoc khong|duoc ko)(?: |$))?(?:nhe|nha|di|a)?$/;
const isRemovalTail = (words: string[]) => words.every((word) => /^\p{L}+$/u.test(word)) && REMOVE_TAIL.test(normalizeVietnamese(words.join(" ")));

/** Chỉ nhận lệnh đứng riêng. Giữ nguyên dấu - và _ trong mã để không bỏ nhầm mã khác. */
export function parsePromotionRemoval(message: string): { code?: string } | null {
  const words = message.normalize("NFC").trim().replace(/[.!?]+$/, "").replace(/[:,]/g, " ").trim().split(/\s+/);
  // Phần lệnh dài nhất là "thôi không dùng mã khuyến mãi".
  for (let i = 2; i <= Math.min(words.length, 6); i++) {
    if (!REMOVE_LEAD.test(normalizeVietnamese(words.slice(0, i).join(" ")))) continue;
    const rest = words.slice(i);
    const [code, ...tail] = rest;
    const generic = isRemovalTail(rest);
    // "NHE" có thể là mã thật, còn "nhé" hay "nhe" chỉ là lời nhắn kèm.
    if (code && isCodeToken(code) && isRemovalTail(tail) && (!generic || looksLikeCode(code))) return { code: code.toUpperCase() };
    if (generic) return {};
  }
  return null;
}

export function removePromotionMention(message: string): boolean {
  return parsePromotionRemoval(message) !== null;
}
