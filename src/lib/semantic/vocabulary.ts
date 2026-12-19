/**
 * Từ vựng nghiệp vụ dùng chung (semantic layer) cho phần hiểu câu của agent.
 *
 * Mỗi khái niệm chỉ định nghĩa ở đây; resolver, parser, guard và mô tả tool đọc từ module này.
 * Đổi giá trị nào thì tăng SEMANTIC_VERSION, chạy `npm run check` và `npm run evaluate`,
 * và ghi lại trong docs/data-dictionary.md. Dạng "fold" là chữ thường, bỏ dấu, bỏ dấu câu
 * (xem `foldText` trong understanding/vietnamese-input.ts).
 */
export const SEMANTIC_VERSION = "2026-12-19.1";

/**
 * "Lớn" (cỡ) và "Lon" (lon nước) trùng nhau khi bỏ dấu. Khi câu còn dấu, "lớn" được đổi thành
 * token riêng trước khi bỏ dấu. Khi khách gõ không dấu, "lon" có thể là cả hai nghĩa.
 */
export const LARGE_WORD = "lớn";
export const LARGE_TOKEN = "large";
export const ACCENTLESS_SIZE_AMBIGUITY: ReadonlyMap<string, readonly string[]> = new Map([["lon", [LARGE_TOKEN]]]);

export interface SizeDefinition {
  /** Chữ trong ngoặc ở tên món của catalog, ví dụ "Pepsi (Vừa)". */
  readonly label: string;
  /** Token sau khi fold và đổi alias. Cỡ nhiều chữ có nhiều token. */
  readonly tokens: readonly string[];
  /** Cụm khách hay viết (dạng fold), đổi thành token đầu tiên. Thứ tự giữ nguyên như khi so khớp. */
  readonly aliases: readonly string[];
  /** Cách khách gọi cỡ này, dùng trong mô tả tool. */
  readonly spoken?: string;
  /**
   * Mã cỡ một chữ cái trong ngoặc ở vài tên món ("Khoai Lắc Phô Mai (L)", "Gà Popcorn Lắc Phô Mai ( R)").
   * Món mang mã chỉ bán đúng một cỡ, nên khách không phải chọn; mã chỉ giúp hiểu "khoai lắc phô mai lớn".
   */
  readonly codes?: readonly string[];
  /**
   * Chữ cỡ khách hoặc model viết ngay sau tên món, không có chữ "size" ("7up m", "pepsi r").
   * Chỉ hiểu là cỡ khi đứng ngay sau tên món: "m" đứng riêng thường là "mình".
   */
  readonly letters?: readonly string[];
}

/**
 * Cỡ món. "(L)" (Large) ở hai món khoai lắc là cỡ Lớn, "( R)" (Regular) ở hai món gà popcorn lắc là cỡ Vừa
 * (test 25 trong test-understanding kiểm tra mọi nhãn trong ngoặc của catalog đều có ở đây).
 */
export const SIZES: readonly SizeDefinition[] = [
  { label: "Vừa", tokens: ["vua"], aliases: ["size m", "medium", "size vua", "co vua", "size r"], spoken: "vừa", codes: ["R"], letters: ["m", "r"] },
  { label: "Lớn", tokens: [LARGE_TOKEN], aliases: ["size l", "large", "size lon"], spoken: "lớn", codes: ["L"], letters: ["l"] },
  { label: "Đại", tokens: ["dai"], aliases: ["size xl", "extra large", "size dai"], spoken: "đại", letters: ["xl"] },
  { label: "Lon", tokens: ["lon"], aliases: [], spoken: "lon" },
  { label: "Tiêu Chuẩn", tokens: ["tieu", "chuan"], aliases: [] },
];

/** Mọi token chỉ cỡ, sau khi fold và đổi alias ("Lớn" -> large). */
export const SIZE_TOKENS: ReadonlySet<string> = new Set(SIZES.flatMap((size) => size.tokens));

/** Luật đổi alias cỡ cho resolver, theo thứ tự của SIZES. */
export const SIZE_ALIAS_RULES: readonly [RegExp, string][] = SIZES
  .filter((size) => size.aliases.length)
  .map((size) => [new RegExp(`\\b(?:${size.aliases.join("|")})\\b`, "g"), size.tokens[0]]);

/** Mã cỡ trong ngoặc ("L", "R") và token cỡ tương ứng. */
export const SIZE_CODES: ReadonlyMap<string, string> = new Map(
  SIZES.flatMap((size) => (size.codes ?? []).map((code) => [code, size.tokens[0]] as [string, string])),
);

/** Token cỡ suy ra từ mã trong tên món: "Khoai Lắc Phô Mai (L)" -> ["large"]. Nhãn khác trả về rỗng. */
export function sizeCodeTokens(name: string): string[] {
  return [...name.matchAll(/\(\s*([A-Za-z])\s*\)/g)].flatMap((match) => {
    const token = SIZE_CODES.get(match[1].toUpperCase());
    return token ? [token] : [];
  });
}

/** Danh sách cỡ trong mô tả tool search_menu, ví dụ "vừa/lớn/đại/lon". */
export const SIZE_HINT = SIZES.flatMap((size) => (size.spoken ? [size.spoken] : [])).join("/");

/**
 * Từ chỉ đơn vị đứng giữa số lượng và tên món ("2 miếng gà", "1 lon pepsi").
 * Chúng không tự xác định món nào.
 */
export const UNIT_WORDS: readonly string[] = ["cai", "phan", "mieng", "lon", "ly", "hop", "suat", "chai"];

/** Vật chứa đồ uống, dùng để đếm số nước trong mô tả combo ("2 ly", "1 lon"). */
export const DRINK_CONTAINERS: readonly string[] = ["ly", "lon", "chai"];

/**
 * Cách khách gọi một món có cỡ ngoài tên đúng của catalog (dạng fold):
 * - alias của cỡ sau tên: "pepsi size r", "pepsi size m" cho "Pepsi (Vừa)";
 * - mã cỡ sau tên: "khoai lac pho mai l", "khoai lac pho mai size l" cho "Khoai Lắc Phô Mai (L)";
 * - chữ cỡ ngay sau tên: "pepsi m", "pepsi r" cho "Pepsi (Vừa)" (held-out v9);
 * - vật chứa đứng trước tên: "lon pepsi" cho "Pepsi (Lon)".
 * `base` là phần tên trước ngoặc, đã fold. `label` là chữ trong ngoặc, còn dấu, vì "Lớn" và "Lon" trùng nhau khi bỏ dấu.
 * Held-out v8 (HO-217, HO-219): model chỉ tra "pepsi", nên server phải tự nhận ra khách đã gọi đúng món.
 */
export function sizedNamePhrases(base: string, label: string): string[] {
  const text = label.normalize("NFC").trim();
  const code = text.length === 1 ? text.toUpperCase() : "";
  const size = code ? SIZES.find((entry) => entry.codes?.includes(code)) : SIZES.find((entry) => entry.label === text);
  if (!size) return [];
  const phrases = size.aliases.map((alias) => `${base} ${alias}`);
  if (code) phrases.push(`${base} ${code.toLowerCase()}`, `${base} size ${code.toLowerCase()}`);
  for (const letter of size.letters ?? []) phrases.push(`${base} ${letter}`);
  if (size.label === "Lon" && DRINK_CONTAINERS.includes(size.tokens[0])) phrases.push(`${size.tokens[0]} ${base}`);
  return [...new Set(phrases)];
}

/** Mọi chữ cỡ ("m", "r", "l", "xl"). */
const SIZE_LETTERS: ReadonlySet<string> = new Set(SIZES.flatMap((size) => size.letters ?? []));

/**
 * Câu tra món kết thúc bằng chữ cỡ ("7up M", "lipton m") được viết lại thành "7up size m", là cách gọi
 * mà thực đơn và resolver đã hiểu. Held-out v9 (HO-240, HO-255): model tra "lipton M", thực đơn không có
 * chữ "m" nên không tìm được món nào. Câu chỉ có một chữ, hoặc đã có "size", giữ nguyên.
 */
export function spellSizeLetter(query: string): string {
  const match = /^(.*\S)\s+([A-Za-z]{1,2})$/.exec(query.trim());
  if (!match || !SIZE_LETTERS.has(match[2].toLowerCase()) || /\bsize$/i.test(match[1])) return query;
  return `${match[1]} size ${match[2].toLowerCase()}`;
}

/**
 * Số đếm viết bằng chữ (dạng fold) và giá trị. Khi bỏ dấu, vài chữ trùng từ thường:
 * "tu" (tư/từ), "nam" (năm/Nam), "sau" (sáu/sau), "bay" (bảy/bay), "tam" (tám/tạm).
 */
export const COUNT_WORD_VALUES: ReadonlyMap<string, number> = new Map([
  ["mot", 1], ["hai", 2], ["ba", 3], ["bon", 4], ["tu", 4], ["nam", 5],
  ["sau", 6], ["bay", 7], ["tam", 8], ["chin", 9], ["muoi", 10],
]);

/** Số đếm trùng từ thường khi bỏ dấu; chỉ đọc là số khi ngữ cảnh rõ. */
export const COUNT_WORDS_ALSO_COMMON: ReadonlySet<string> = new Set(["tu", "nam", "sau", "bay", "tam"]);

function countWords(words: readonly string[]): Readonly<Record<string, number>> {
  return Object.freeze(Object.fromEntries(words.map((word) => {
    const value = COUNT_WORD_VALUES.get(word);
    if (value === undefined) throw new Error(`"${word}" không phải số đếm trong COUNT_WORD_VALUES`);
    return [word, value];
  })));
}

/*
 * Mỗi chỗ đọc số đếm dùng một tập con có tên dưới đây. Các tập con giữ đúng danh sách mà từng parser
 * dùng trước khi gom về đây (18/12); chưa có dữ liệu cho thấy nên mở rộng, nên không gộp thành một.
 */

/** Mọi số đếm từ một đến mười, kể cả "tư": "thêm hai phần món thứ ba" (product-followup). */
export const ALL_COUNT_WORDS = countWords([...COUNT_WORD_VALUES.keys()]);

/** Số lượng đứng ngay trước tên món ("hai cái bánh trứng"), agent-core. Không có "tu" vì hay là "từ". */
export const ITEM_COUNT_WORDS = countWords(["mot", "hai", "ba", "bon", "nam", "sau", "bay", "tam", "chin", "muoi"]);

/** Số lượng nhắc lại ở phần sau câu ("… à không, 3 cái"): chỉ các chữ không trùng từ thường. */
export const LATER_COUNT_WORDS: readonly string[] = ["mot", "hai", "ba", "bon"];

/** Số người trong nhóm ("ba người", "nhóm tư"): từ hai trở lên (menu-resolver). */
export const PARTY_COUNT_WORDS = countWords(["hai", "ba", "bon", "tu", "nam", "sau", "bay", "tam", "chin", "muoi"]);

/** Số lượng tool agent đọc trong câu ("bớt hai cái", "2 cái burger gà quay"): một đến năm. */
export const SHORT_COUNT_WORDS = countWords(["mot", "hai", "ba", "bon", "nam"]);

/** Nhóm regex không bắt khớp một trong các từ, ví dụ `(?:cai|phan|...)`. */
export const wordAlternation = (words: readonly string[]) => `(?:${words.join("|")})`;
