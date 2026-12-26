import { normalizeVietnamese } from "@/lib/menu-search";
import { hoursToday } from "@/lib/shop-settings";
import { openingLabel } from "@/lib/store-distance";
import type { StoreView } from "@/lib/types/store";

/**
 * Khách hỏi về các quán demo (có quán nào, ở đâu, mở lúc nào) và câu trả lời từ danh sách của máy chủ (R-STORE-03).
 * AI không trả lời loại câu này khi đã bật quán: nó chỉ biết trang nhà hàng KFC thật, khách sẽ hiểu nhầm.
 * Câu có tên món, số lượng hay ý khác vẫn để agent trả lời.
 */

const HOURS = /\b(?:gio (?:mo|dong) cua|may gio (?:thi )?(?:mo|dong) cua|(?:mo|dong) cua (?:den |toi |luc )?may gio)\b/g;
const TOPIC = /\b(?:cua hang|nha hang|chi nhanh|quan|shop|kfc)\b/g;
const ASKING = /\b(?:nao|may|bao nhieu|dau|dia chi|danh sach|xem)\b|\bgan (?:nhat|day|minh|toi|em|nha)\b|\bco\b.*\bkhong\b|\bmo (?:cua )?(?:khong|chua)\b/;
const OTHER_WORDS = new Set(("a ah ban ben bao bay cac can chi cho chua co con cua dang danh dau day demo den di dia dong duoc em gio giup ha hien hoi hom k khong ko la luc may minh mo "
  + "moi muon nao nay nha nhat nhe nhi nhieu nhung sach the thi toi tren u va vay voi xem xin").split(" "));
/** Chữ ngay sau các từ này là tên nơi chốn ("ở Biên Hòa", "gần chợ"): không biết trước được, nên nhận tối đa vài chữ liền nhau. */
const PLACE_LEAD = new Set("o tai gan quanh khu vuc phuong duong tp".split(" "));
const PLACE_WORDS = 5;

function onlyAboutStores(words: string[]): boolean {
  let place = 0;
  return words.every((word) => {
    if (PLACE_LEAD.has(word)) place = PLACE_WORDS;
    else if (OTHER_WORDS.has(word)) place = 0;
    else return place-- > 0;
    return true;
  });
}

export function asksAboutStores(message: string): boolean {
  const raw = message.normalize("NFC").toLowerCase(), text = normalizeVietnamese(message);
  // Không dấu thì "quan" có thể là "quận": chỉ nhận khi khách gõ đúng "quán", hoặc gõ cả câu không dấu.
  const named = text.replace(TOPIC, (word) => (word === "quan" && !raw.includes("quán") && /[^\u0000-\u007f]/.test(raw) ? word : " "));
  const rest = named.replace(HOURS, " ");
  return rest !== text && (rest !== named || ASKING.test(text)) && onlyAboutStores(rest.split(/\s+/).filter(Boolean));
}

/** Số quán tối đa kể trong một tin. */
const LISTED = 10;

export const storeLines = (views: StoreView[], line: (view: StoreView) => string): string[] => [
  ...views.slice(0, LISTED).map((view) => `- ${line(view)}`),
  ...(views.length > LISTED ? [`- và ${views.length - LISTED} quán khác`] : []),
];

/** Quán đang mở có lịch thì nói thêm giờ hôm nay; quán đang đóng đã có giờ trong lý do. */
function status(view: StoreView): string {
  const today = view.availability.open && view.store.scheduleEnabled ? hoursToday(view.store, Date.parse(view.availability.checkedAt)) : undefined;
  return openingLabel(view) + (today ? ` (hôm nay ${today.opensAt}–${today.closesAt})` : "");
}

/** Bot không được để khách hiểu đây là cửa hàng thật của KFC (C-BR-7). */
export const storeAnswer = (views: StoreView[]): string => [
  "Đây là các quán demo của khoá luận, không phải cửa hàng KFC:",
  ...storeLines(views, (view) => `${view.store.name}, ${view.store.address}: ${status(view)}`),
].join("\n");
