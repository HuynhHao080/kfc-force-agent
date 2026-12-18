/**
 * Từ vựng nghiệp vụ dùng chung (semantic layer) cho phần hiểu câu của agent.
 *
 * Mỗi khái niệm chỉ định nghĩa ở đây; resolver, parser, guard và mô tả tool đọc từ module này.
 * Đổi giá trị nào thì tăng SEMANTIC_VERSION, chạy `npm run check` và `npm run evaluate`,
 * và ghi lại trong docs/data-dictionary.md. Dạng "fold" là chữ thường, bỏ dấu, bỏ dấu câu
 * (xem `foldText` trong understanding/vietnamese-input.ts).
 */
export const SEMANTIC_VERSION = "2026-12-18.1";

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
}

/**
 * Cỡ món. Catalog còn có "(L)" và "( R)" ở hai món khoai lắc; hai nhãn này chưa được
 * coi là cỡ (xem test semantic-vocabulary).
 */
export const SIZES: readonly SizeDefinition[] = [
  { label: "Vừa", tokens: ["vua"], aliases: ["size m", "medium", "size vua", "co vua"], spoken: "vừa" },
  { label: "Lớn", tokens: [LARGE_TOKEN], aliases: ["size l", "large", "size lon"], spoken: "lớn" },
  { label: "Đại", tokens: ["dai"], aliases: ["size xl", "extra large", "size dai"], spoken: "đại" },
  { label: "Lon", tokens: ["lon"], aliases: [], spoken: "lon" },
  { label: "Tiêu Chuẩn", tokens: ["tieu", "chuan"], aliases: [] },
];

/** Mọi token chỉ cỡ, sau khi fold và đổi alias ("Lớn" -> large). */
export const SIZE_TOKENS: ReadonlySet<string> = new Set(SIZES.flatMap((size) => size.tokens));

/** Luật đổi alias cỡ cho resolver, theo thứ tự của SIZES. */
export const SIZE_ALIAS_RULES: readonly [RegExp, string][] = SIZES
  .filter((size) => size.aliases.length)
  .map((size) => [new RegExp(`\\b(?:${size.aliases.join("|")})\\b`, "g"), size.tokens[0]]);

/** Danh sách cỡ trong mô tả tool search_menu, ví dụ "vừa/lớn/đại/lon". */
export const SIZE_HINT = SIZES.flatMap((size) => (size.spoken ? [size.spoken] : [])).join("/");

/**
 * Từ chỉ đơn vị đứng giữa số lượng và tên món ("2 miếng gà", "1 lon pepsi").
 * Chúng không tự xác định món nào.
 */
export const UNIT_WORDS: readonly string[] = ["cai", "phan", "mieng", "lon", "ly", "hop", "suat", "chai"];

/** Vật chứa đồ uống, dùng để đếm số nước trong mô tả combo ("2 ly", "1 lon"). */
export const DRINK_CONTAINERS: readonly string[] = ["ly", "lon", "chai"];

/** Nhóm regex không bắt khớp một trong các từ, ví dụ `(?:cai|phan|...)`. */
export const wordAlternation = (words: readonly string[]) => `(?:${words.join("|")})`;
