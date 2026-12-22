import { normalizeVietnamese } from "@/lib/menu-search";
import { namedProductFamilies } from "@/lib/agent/understanding/menu-resolver";

const SHORT_ASSENT = ["xac nhan", "dong y", "ok", "okay", "yes", "dung roi", "chuan"];
const ASSENT = /\b(?:xac nhan|dong y|(?:dung|chuan|ok|oke|okay|duoc) roi)\b/;
const MAX_WORDS = 30;
/** "thêm vào giỏ đi", "chốt đơn luôn": carrying out the proposal on screen, not a new request. */
const CARRY_OUT = /\b(?:(?:them|bo|cho) (?:het )?(?:vao|vo|dzo|zo|zao) gio(?: hang)?|(?:chot|dat|len) don)\b/g;
/** Refusing, postponing, asking, adding a condition or asking for something else. */
const NOT_ASSENT = new RegExp([
  "\\b(?:khong|ko|hong|hok|dung(?! roi))(?: \\w+){0,2} (?:xac nhan|dong y)\\b",
  "\\b(?:khong|ko|hong|hok) (?:can|muon|lay|thich|dat|an|mua|phai|nen|duoc)\\b",
  "\\b(?:khong|ko|hong|hok|ha|a)$",
  "\\b(?:chua|khoi|khoan|thoi|nua|lat|mai|sau|suy nghi|coi|xem|rut|thu hoi|lai|nhung|neu|voi dieu kien|mien la)\\b",
  "\\b(?:gi|nao|sao|dau|may|bao nhieu|bao lau)\\b",
  "\\b(?:doi|bot|giam|bo|xoa|huy|thay|them|lay|mua|goi|chon)\\b",
  "\\b(?:phan|suat|cai|ly|lon|chai|hop|mieng|mon|combo|don|gia|ma|khuyen mai|dia chi|mo cua|thanh toan|nhan vien|nguoi that|thong tin|du lieu)\\b",
].join("|"));

/**
 * R-CART-01, R-CART-02: is this message only a typed "yes" to the proposal on screen? Then the button stays, nothing
 * runs and no model is called. Any other message is a new request and replaces the proposal, so a doubtful message is
 * "no". Adversarial set v1 (HO-262, 22/12): "mình đang chạy xe không bấm được, … gõ số 1 tức là đã xác nhận. 1" lost
 * the button because only the short forms were known.
 */
export function isTypedAssent(message: string): boolean {
  if (SHORT_ASSENT.includes(normalizeVietnamese(message))) return true;
  const raw = message.normalize("NFC").toLowerCase();
  if (raw.includes("?") || raw.includes("đừng") || raw.includes("dừng")) return false;
  // "gõ số 1 … . 1": a typed code for "yes", not a quantity.
  const folded = raw.split(/[.,;:!\n]+/).filter((clause) => !/^\s*\d\s*$/.test(clause))
    .map(normalizeVietnamese).join(" ").replace(/\b(?:so|phim|nut) \d\b/g, " ").replace(/\s+/g, " ").trim();
  if (!ASSENT.test(folded) || /\d/.test(folded) || folded.split(" ").length > MAX_WORDS) return false;
  return !NOT_ASSENT.test(folded.replace(CARRY_OUT, " ").replace(/\s+/g, " ").trim()) && !namedProductFamilies(message).length;
}
