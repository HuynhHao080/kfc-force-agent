import { normalizeVietnamese } from "@/lib/services/menu-service";
const digit: Record<string, number> = {
  khong: 0,
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  lam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
};
const word =
  "không|khong|một|mốt|mot|hai|ba|bốn|bon|tư|tu|năm|nam|lăm|lam|sáu|sau|bảy|bay|tám|tam|chín|chin|mười|mươi|muoi|trăm|tram|linh|lẻ|le|âm|am";
const wordNumbers = new RegExp(
  "(?<![\\p{L}\\p{N}])(?:" +
    word +
    ")(?:\\s+(?:" +
    word +
    "))*(?![\\p{L}\\p{N}])",
  "giu",
);
function tens(tokens: string[]): number | undefined {
  if (tokens.length === 1) return tokens[0] === "muoi" ? 10 : digit[tokens[0]];
  if (tokens.length === 2 && tokens[0] === "muoi" && digit[tokens[1]] > 0)
    return 10 + digit[tokens[1]];
  if (
    (tokens.length === 2 || tokens.length === 3) &&
    digit[tokens[0]] >= 2 &&
    tokens[1] === "muoi"
  ) {
    const unit = tokens.length === 3 ? digit[tokens[2]] : 0;
    if (unit !== undefined) return digit[tokens[0]] * 10 + unit;
  }
}
export function writtenNumber(phrase: string): number | undefined {
  const tokens = normalizeVietnamese(phrase).split(" ");
  const sign = tokens[0] === "am" ? (tokens.shift(), -1) : 1;
  let value: number | undefined;
  if (tokens[1] === "tram" && digit[tokens[0]] > 0) {
    const hundreds = digit[tokens[0]] * 100,
      rest = tokens.slice(2);
    if (rest[0] === "linh" || rest[0] === "le") rest.shift();
    const tail = rest.length ? tens(rest) : 0;
    if (tail !== undefined) value = hundreds + tail;
  } else value = tens(tokens);
  return value === undefined ? undefined : sign * value;
}
function polite(text: string) {
  for (let index = 0; index < 3; index++)
    text = text.replace(/^(?:ban oi|lam on|vui long|hay)\s+/, "");
  return text.replace(/\s+(?:nhe|nha|a)(?:\s+(?:ban|a))?$/, "").trim();
}
/**
 * Returns the diacritic-preserving words that correspond to `stripped`, a
 * contiguous word range of `folded` (the accent-free form of `masked`).
 * Falls back to the folded text when the two tokenisations disagree.
 */
function alignAccented(masked: string, folded: string, stripped: string): string {
  const accentedWords = masked
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ");
  const foldedWords = folded.split(" ");
  if (accentedWords.length !== foldedWords.length) return stripped;
  const target = stripped.split(" ").filter(Boolean);
  for (let start = 0; start + target.length <= foldedWords.length; start++) {
    if (foldedWords.slice(start, start + target.length).join(" ") === stripped)
      return accentedWords.slice(start, start + target.length).join(" ");
  }
  return stripped;
}
/** Read the unit separately so unfamiliar wording after it cannot hide an invalid count. */
const DECREASE_UNIT = /^ ?(phần|phan|cái|cai|lon)(?![\p{L}\p{N}])/iu;
const DECREASE_ENDING = /^(?: (?:giúp|giup|giùm|gium|hộ) (?:mình|minh|em|tôi|toi|anh|chị|chi))?(?: (?:được|duoc|đc|dc) (?:không|khong|ko))?(?: (?:đi|nha|nhé|nhe|ạ))? ?[.!?]*$/iu;
/** “bớt 5k”, “bớt 200 nghìn”, “bớt 10%”: a price request, not a number of portions. */
const MONEY_UNIT = /^ ?(?:%|(?:k|nghìn|nghin|ngàn|ngan|đ|đồng|dong|vnd|vnđ|tr|triệu|trieu)(?![\p{L}\p{N}]))/iu;

/**
 * Keep a relative count separate from the final quantity used by UPDATE_CART.
 * `invalidCount`: the sentence names an item but its count is impossible (-1, 0, 1.5, 101), so no caller may act on it.
 * The count is judged before the ending, so “bớt 0?” is refused just like “bớt 0”.
 * Any other clarification only means this parser cannot read the sentence.
 */
export function parseCartDecrease(message: string):
  | { query: string; decreaseBy: number }
  | { clarification: string; invalidCount: boolean }
  | null {
  const text = message.normalize("NFC").trim().replace(/[^\S\r\n]+/g, " ");
  if (!/^(?:giảm|giam)\s+.+?\s+(?:bớt|bot)(?:\s|$)/iu.test(text)) return null;
  const clarification = "Bạn muốn bớt bao nhiêu phần của món nào? Hãy ghi một số nguyên dương, ví dụ “Giảm Pepsi bớt 1”.";
  const unreadable = { clarification, invalidCount: false };
  // Only the number after “bớt” is a count. Keep SKU text (e.g. “4 Bánh Trứng”)
  // intact so the cart resolver can require an exact match before proposing it.
  const match = /^(?:giảm|giam) ([\p{L}\p{N}()&"!. -]+?),?\s+(?:bớt|bot)\s+\(?([-+−–])? ?([.,]?\d(?:[\d.,]*\d)?)\)?([\s\S]*)$/iu.exec(text);
  if (!match) return unreadable;
  const [, query, sign, count, ending] = match;
  const words = normalizeVietnamese(query).replace(/\bkhong duong\b/g, "");
  if (/\b(?:khong|dung|chua|va|roi|hoac|neu|thay|them|xoa|bot|gia|tang|giam|con|xuong|len|tu \d+)\b/.test(words)) return unreadable;
  // “bớt 5.000” can be a price request. “bớt 5.000 lon” is an impossible count.
  const unit = DECREASE_UNIT.exec(ending);
  const looksLikePrice = !sign && /^\d{4,}$|^\d{1,3}(?:[.,]\d{3})+$/.test(count);
  if (!unit && (looksLikePrice || MONEY_UNIT.test(ending))) return unreadable;
  const decreaseBy = !sign && /^[1-9]\d{0,2}$/.test(count) ? Number(count) : 0;
  if (decreaseBy < 1 || decreaseBy > 100) return { clarification, invalidCount: true };
  const tail = unit ? ending.slice(unit[0].length) : ending;
  if (!DECREASE_ENDING.test(tail)) return unreadable;
  // “lon” is also a size on the menu: “Pepsi … 1 lon” must not lower a cup of Pepsi.
  const can = unit?.[1].toLowerCase() === "lon" && !/(?:^|[\s(])lon(?:$|[\s)])/iu.test(query);
  return { query: can ? `${query} lon` : query, decreaseBy };
}

/** Conservative lexical parsing only. No cart reads, arithmetic on cart or execution. */
export function prepareMockMessage(message: string) {
  const quantities: { value: number | undefined; ambiguous: boolean }[] = [];
  const sizes: string[] = [];
  let ambiguous = /\bkfc(?:qty|size)\d+token\b/i.test(message);
  let masked = message
    .normalize("NFC")
    .replace(
      /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?\s*(?:ml|lít|lit|l)\b/giu,
      (value) => {
        const index =
          sizes.push(
            normalizeVietnamese(
              value
                .replace(/\s+/g, "")
                .replace(/lít|lit/gi, "l")
                .replace(",", "."),
            ),
          ) - 1;
        return "kfcsize" + index + "token";
      },
    );
  const punctuation = masked.replace(/(\d),(\d)/g, "$1.$2");
  const text = polite(normalizeVietnamese(masked));
  masked = masked.replace(wordNumbers, (phrase) => {
    const value = writtenNumber(phrase),
      index = quantities.push({ value, ambiguous: value === undefined }) - 1;
    return "kfcqty" + index + "token";
  });
  masked = masked.replace(
    /(?<![\w.,])([+-]?\d+(?:[.,]\d+)?)(?![\w.,])/g,
    (raw) => {
      const value = Number(raw.replace(",", "."));
      const index =
        quantities.push({
          value,
          ambiguous: /[.,]/.test(raw) && Number.isInteger(value),
        }) - 1;
      return "kfcqty" + index + "token";
    },
  );
  const folded = normalizeVietnamese(masked);
  const normalized = polite(folded);
  // Product phrase keeps its diacritics: "pepsi lớn" (large) must not reach
  // the menu resolver as "pepsi lon" (can). Intent detection stays accent-free,
  // so the accented words are aligned to the politeness-stripped folded words.
  const accented = alignAccented(masked, folded, normalized);
  if (/\d/.test(masked.replace(/kfc(?:qty|size)\d+token/g, "")))
    ambiguous = true;
  ambiguous ||=
    quantities.length > 1 ||
    quantities.some((q) => q.ambiguous) ||
    /\b\d+e\d+\b/i.test(masked);
  if (quantities.length === 1) {
    const prefix = normalized
      .slice(0, normalized.indexOf("kfcqty0token"))
      .trim();
    const leading =
      /^(?:(?:them|add|lay|goi|mua|xoa|bo|remove|huy)(?: mon)?(?: giup)?(?: (?:minh|toi|em))?(?: giup)?|cho (?:minh|toi|em)(?: them)?|(?:minh|toi|em) (?:muon|can|lay)(?: them)?)$/;
    if (!leading.test(prefix) && !/^.*\b(?:thanh|len|con|xuong)$/.test(prefix))
      ambiguous = true;
  }
  // Do not infer a count from vague, fractional, paired or conditional requests.
  ambiguous ||=
    /\b(?:vai|may|nua|ruoi|chuc|nghin|ngan|trieu|khoang|hon|it nhat|toi da|mot it|mot so)\b/.test(
      text,
    ) || /kfcqty\d+token\s+(?:cap|doi|lit|l|ml)\b/.test(normalized);
  const multiple =
    /[,;\n\r]/.test(punctuation) ||
    /\b(?:va|roi|sau do|hoac|nhung|thay vi|neu|khi)\b/.test(text);
  return {
    text,
    queryText: accented.replace(/kfcqty\d+token/g, " "),
    quantity: quantities[0]?.value,
    ambiguous,
    multiple,
    sizes,
  };
}
export function restoreMockSizes(query: string, sizes: string[]) {
  return query.replace(
    /kfcsize(\d+)token/g,
    (_, index) => sizes[Number(index)] ?? "",
  );
}
