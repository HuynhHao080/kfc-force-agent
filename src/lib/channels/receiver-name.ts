/**
 * Khi bot hỏi tên người nhận, khách có thể hỏi lại, đồng ý với tên đang hiện hoặc nhắn việc khác. Những câu đó không được lưu thành tên.
 *
 * Mẫu so trên chữ khách gõ, không bỏ dấu: “khổng đạt” không phải “không đặt”. Chữ có trong tên thật như “được”, “hay”, “sao”, “lại”, “thế”
 * (Nguyễn Văn Được, Lại Văn Sâm) chỉ xét khi đi thành cụm. Câu lạ vẫn có thể lọt, khách thấy tên ở bước xem lại đơn và sửa được.
 */
const SPOKEN_WORD = /(?<!\p{L})(?:gì|nào|đâu|mấy|không|ko|đừng|hông|hong|hok|khum|chưa|hả|nhỉ|vậy|rồi|nữa|ơi|cũng|thì|nếu|sẽ|đã|đang(?=\s)|muốn|nhầm|lộn|này|đó|đc|bn|xin|lỗi|món|giỏ|menu|khuyến mãi|giảm giá|mở cửa|đóng cửa)(?!\p{L})/iu;
const SPOKEN_PHRASE = new RegExp("(?<!\\p{L})(?:" + [
  // hỏi lại
  "sao (?:phải|cần|lại|kỳ|thế|bị|lâu)", "(?:là|tại|vì|làm) sao", "là ai", "(?:bạn|shop|quán) (?:là|có|còn|mở|bán)",
  // nhắn việc khác
  "(?:tại|ở|gần|tới|qua|ghé) quán", "(?:xem|coi|quay|làm|chọn|nhập|sửa|nhắn|dùng) lại", "(?:xem|coi) thử", "thử (?:xem|coi|thôi)", "gọi (?:cho|lại)", "giao (?:tới|đến|tận)", "để(?! tên)",
  "(?:chờ|đợi|khoan|hỏi)(?: mình| em| tôi)? (?:chút|tí|tý|xíu|lát)",
  "(?:mình|tôi) (?:lấy|ghé|qua|tới|đến|đặt|mua|hỏi|cần|coi|xem|trả|bấm|gõ|vừa|quên|ăn|có|đợi|chờ|tính|định|bận)",
  // nói về tên mà không nêu tên
  "(?:đổi|sai|khỏi|giữ) tên", "tên (?:cũ|trên|thật|khác|giống|như (?:trên|cũ|lần)|tele|telegram|zalo|facebook)", "ghi đại (?:đi|nha|nhé|cho)",
].join("|") + ")(?!\\p{L})", "iu");
const SPOKEN_START = /^(?:ủa )?(?:thôi|khỏi|cảm ơn|cám ơn|chào|alo|a lô|hello|hi|như cũ|giống|giữ|lấy(?! tên)|hỏi|bí mật|kệ)(?=\s|$)/iu;
const ASKS_A_FAVOUR = /(?<!nhận )(?<!\p{L})(?:giúp|giùm|dùm|hộ)(?!\p{L})/iu;
const AGREES = /^(?:(?:dạ|vâng|ừ\p{L}?|uh\p{L}*|um|uk|ờ|ok\p{L}*|yes|đúng|dùng|được|phải|chính xác)(?:[\s.!]+|$))+(?:(?:tên|thế|luôn|đi|bạn|ban|shop|em|anh|chị|nha|nhé|nhe|ạ|a)(?:[\s.!]+|$))*$/iu;
// Câu hỏi có/không. Gõ không dấu cũng nhận ở cuối câu, vì họ Khổng đứng đầu tên.
const ENDS_WITH_NO = /\p{L}\s+(?:không|khong|ko|hok|khum)(?:\s+(?:vậy|vay|ạ|a|bạn|ban|shop|em|anh|chị|chi|ta|nha|nhé|nhe))*[\s.!]*$/iu;
// Xét từng cụm trước khi tách câu có dấu và không dấu (“phí ship bao nhieu”).
// Giữ nguyên dấu của tên người, tránh coi “Bảo” là “bao” hay “Mây” là “may”.
const AMOUNT_OR_TIME = /(?<![\p{L}\p{M}])(?:bao\s+(?:nhi[eê]u|l[aâ]u|gi[oơờ])|(?:may|mấy)\s+(?:gi[oơờ]|h|ph[uú]t|m[oó]n)|khi\s+n[aà]o)(?![\p{L}\p{M}])/iu;
// “Phí” cũng là họ. Chỉ coi cụm ngắn là phí khi từ chỉ giá đứng liền trước dịch vụ giao hàng.
const SHIPPING = /(?<![\p{L}\p{M}])(?:(ph[ií]|ti[eề]n|gi[aá]|cước|cuoc)\s+)?(?:ship|giao\s+h[aà]ng|v[aậ]n\s+chuy[eể]n)(?![\p{L}\p{M}])/iu;
const SHIPPING_AMOUNT = /(?<![\p{L}\p{M}])(?:nhi[eê]?u|bao\s+ti[eề]n|bn|bnh|bnhi[eê]?u)(?![\p{L}\p{M}])/iu;
// Gõ không dấu thì “dau”, “may”, “thi”, “ha”, “dang”, “dat” còn là Đậu, Mây, Thị, Hà, Đăng, Đạt, nên chỉ xét cụm đủ rõ.
const SPOKEN_PLAIN = new RegExp("\\b(?:" + [
  "gi", "nao", "chua", "roi", "nua", "vay", "oi", "bn", "menu", "o (?:dau|quan)", "(?:duoc|khong|vay) ha",
  "sao (?:phai|can|lai|ky|cung|lau)", "(?:tai|vi|lam) sao", "la (?:sao|ai)$", "cung (?:duoc|dc)", "(?:xem|coi|quay) lai", "khoan da", "bam nham", "cho xin", "goi cho",
  "(?:doi|cho)(?: minh| em| toi)? (?:chut|ti|xiu|lat)", "minh (?:lay|muon|ghe)", "de (?:minh|luc|lat|sau)", "(?:doi|sai|khoi|giu) ten", "ten (?:nay|that|khac)$", "ten tren",
  "(?:khong|ko) (?:can|biet|dat|mua|lay|muon|phai|co)",
].join("|") + ")\\b|^(?:cam on|xin chao|xin loi|thanks|tks|alo|hello|hi|nhu cu|giong|thoi khoi|khoi (?:di|can|ghi)|huy di|dung ten)\\b");
const CAPITALISED_NAME = /^\p{Lu}[\p{L}\p{M}'’.-]*(?:\s+\p{Lu}[\p{L}\p{M}'’.-]*)+$/u;

/** Giữ các tên viết hoa như “Nguyễn Hữu Đang”, trừ câu hỏi rõ ràng như “Phí Ship Bao Nhiêu”. */
export function notAName(value: string): boolean {
  if (/[?？]/u.test(value)) return true;
  const asksAmountOrTime = AMOUNT_OR_TIME.test(value);
  const shipping = SHIPPING.exec(value);
  if (shipping && (shipping[1] || asksAmountOrTime || SHIPPING_AMOUNT.test(value))) return true;
  if (CAPITALISED_NAME.test(value) && /\p{Ll}/u.test(value)) return false;
  if (ENDS_WITH_NO.test(value) || AGREES.test(value) || asksAmountOrTime) return true;
  if (!/[^ -~]/.test(value)) return SPOKEN_PLAIN.test(value.toLowerCase());
  return SPOKEN_WORD.test(value) || SPOKEN_PHRASE.test(value) || SPOKEN_START.test(value)
    || (ASKS_A_FAVOUR.test(value) && !/(?<!\p{L})(?:tên|ghi)(?!\p{L})/iu.test(value));
}
