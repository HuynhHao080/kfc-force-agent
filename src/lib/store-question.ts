import { normalizeVietnamese } from "@/lib/menu-search";
import { openingLabel } from "@/lib/store-distance";
import type { StoreView } from "@/lib/types/store";

/**
 * Khách hỏi về các quán demo (có quán nào, ở đâu, quán nào đang mở) và câu trả lời từ danh sách của máy chủ (R-STORE-03).
 * Chỉ nhận câu hỏi đúng việc đó: câu có tên món, số lượng, giờ mở cửa hay ý khác vẫn để agent trả lời.
 */

const TOPIC = /\b(?:cua hang|chi nhanh|quan|shop)\b/g;
/** "Bây giờ" không phải câu hỏi giờ mở cửa. */
const RIGHT_NOW = /\b(?:bay gio|gio nay|luc nay)\b/g;
const ASKING = /\b(?:nao|may|bao nhieu|dau|dia chi|danh sach|xem)\b|\bgan (?:nhat|day|minh|toi|em|nha)\b|\bco\b.*\bkhong\b|\bmo (?:cua )?(?:khong|chua)\b/;
const OTHER_WORDS = new Set(("a ah ban ben bao cac can chi cho chua co con cua dang danh dau day demo di dia duoc em gan giup ha hien hoi k kfc khong ko la may minh mo "
  + "moi muon nao nay nha nhat nhe nhi nhieu nhung o sach tai the thi toi tren u va vay voi xem xin").split(" "));

export function asksAboutStores(message: string): boolean {
  const raw = message.normalize("NFC").toLowerCase(), text = normalizeVietnamese(message);
  // Không dấu thì "quan" có thể là "quận": chỉ nhận khi khách gõ đúng "quán", hoặc gõ cả câu không dấu.
  if (/\bquan\b/.test(text) && !raw.includes("quán") && /[^\u0000-\u007f]/.test(raw)) return false;
  const rest = text.replace(TOPIC, " ");
  return rest !== text && ASKING.test(text) && rest.replace(RIGHT_NOW, " ").split(/\s+/).filter(Boolean).every((word) => OTHER_WORDS.has(word));
}

/** Số quán tối đa kể trong một tin. */
const LISTED = 10;

export const storeLines = (views: StoreView[], line: (view: StoreView) => string): string[] => [
  ...views.slice(0, LISTED).map((view) => `- ${line(view)}`),
  ...(views.length > LISTED ? [`- và ${views.length - LISTED} quán khác`] : []),
];

/** Bot không được để khách hiểu đây là cửa hàng thật của KFC (C-BR-7). */
export const storeAnswer = (views: StoreView[]): string => [
  "Đây là các quán demo của khoá luận, không phải cửa hàng KFC:",
  ...storeLines(views, (view) => `${view.store.name}, ${view.store.address}: ${openingLabel(view)}`),
].join("\n");
