import type { MenuItem } from "@/lib/types/menu";
import { expandShorthand, foldText, hasDiacritics } from "./vietnamese-input";
import { ACCENTLESS_SIZE_AMBIGUITY, DRINK_CONTAINERS, PARTY_COUNT_WORDS, SIZE_ALIAS_RULES, SIZE_TOKENS, sizeCodeTokens, wordAlternation } from "@/lib/semantic/vocabulary";

/**
 * Grounded menu mention resolution. The resolver can only return items that
 * exist in the supplied catalog; it never invents IDs, names or prices.
 *
 * Outcomes:
 *   resolved     exactly one available item
 *   ambiguous    several available items; the caller must ask the customer
 *   unavailable  the mention matches only items that exist but are not sold now
 *   not_found    nothing in the catalog matches (e.g. a product KFC VN does not sell)
 */
export type ResolutionStatus = "resolved" | "ambiguous" | "unavailable" | "not_found";

export interface MenuResolution {
  status: ResolutionStatus;
  items: Pick<MenuItem, "id" | "name" | "price">[];
  /** Words the customer used that match nothing in the catalog. */
  unknownTokens: string[];
  /** Matching items that exist but are not orderable right now. */
  unavailable: Pick<MenuItem, "id" | "name" | "price">[];
}

type CatalogItem = Pick<MenuItem, "id" | "name" | "price" | "description" | "tags" | "isActive" | "isAvailable"> & {
  categoryName?: string;
};

/**
 * Alias phrases on folded text, applied to BOTH customer text and catalog text
 * so that spelling variants inside the catalog (Mỳ/Mì) also converge.
 * Keep entries conservative: a wrong alias silently changes an order.
 */
const PHRASE_ALIASES: [RegExp, string][] = [
  [/\bmy y\b/g, "mi y"],
  [/\b(?:spaghetti|my spaghetti|mi spaghetti)\b/g, "mi y"],
  // Held-out v5 (HO-142): "bánh mì kẹp tôm" is what many customers call a burger; "kẹp" was a word not on the menu.
  [/\b(?:hamburger|hambuger|hamburgur|ham bo go|bo go|banh mi kep|banh kep)\b/g, "burger"],
  [/\b(?:french fries|fries|khoai chien)\b/g, "khoai tay chien"],
  [/\b(?:mashed potato(?:es)?|khoai nghien)\b/g, "khoai tay nghien"],
  [/\b(?:7 up|seven up|sevenup)\b/g, "7up"],
  [/\b(?:pepsi zero|pepsi diet|diet pepsi|pepsi ko duong|pepsi k duong)\b/g, "pepsi khong duong"],
  // 08/12 browser test: "bánh trứng tart" found nothing ("tart" unknown) and the model said it was not sold.
  [/\b(?:banh trung tarts?|egg tarts?|banh tarts?|tart trung|banh tac|tarts?)\b/g, "banh trung"],
  // Hard-case run 01 (HC-06): "2 bánh trứng lẻ" found nothing ("lẻ" = sold singly, not a product word; "le" is only
  // in "Phi-lê" in the catalog) and the model told the customer egg tarts are not sold.
  [/(?<!\bphi )\ble\b/g, " "],
  // "gà không xương", "gà k xương", "boneless": a concept token that CONCEPT_TAGS puts on catalog items.
  // Before this, "xương" was a filler ("giảm xuống") and "không" matched "Burger Gà Yo (không cay)".
  [/\b(?:(?:ga )?khong xuong|boneless)\b/g, "ga khongxuong"],
  [/\btenders\b/g, "tender"],
  [/\b(?:phomai|pho mat|cheese)\b/g, "pho mai"],
  [/\b(?:salat|xa lat|xalat)\b/g, "salad"],
  [/\bsoup\b/g, "sup"],
  [/\b(?:coleslaw|bap cai)\b(?! tron)/g, "bap cai tron"],
  [/\b(?:ga chien|fried chicken)\b/g, "ga ran"],
  // 08/12 browser test: the plain fried chicken is the "traditional" recipe; the catalog never says so,
  // and "truyền thống" came back as words not on the menu.
  [/\bga (?:ran )?(?:truyen thong|original)\b/g, "ga ran"],
  [/\bbucket\b/g, "xo"],
  // Category words become single tokens so request verbs ("ăn", "uống") stay fillers.
  [/\b(?:thuc uong|nuoc ngot|nuoc uong|do uong|nuoc giai khat|drinks?)\b/g, "douong"],
  // Demo DS-01 (Haiku, 18/12): "gà với khoai và nước" searched "nước", got no hit and "nước" as a word not on the
  // menu, so the guard asked the model to say the shop sells no drinks. A bare "nước" is the drinks category;
  // sauces keep their word ("cánh gà chiên nước mắm" is still not sold, HO-16).
  [/\bnuoc\b(?! (?:mam|sot|xot|cham|tuong|dua|leo))/g, "douong"],
  [/\b(?:trang mieng|desserts?|do ngot)\b/g, "trangmieng"],
  [/\b(?:thuc an nhe|do an vat|an vat|snacks?|mon phu)\b/g, "anvat"],
  ...SIZE_ALIAS_RULES,
];

/**
 * Words customers use for a property the catalog text does not spell out. Each entry adds tokens to the
 * details of items whose folded name or description matches, so a search for the property finds them.
 * Only facts about the product itself: boneless cuts (tender, popcorn, gà viên, phi-lê) and the Zinger
 * burger, whose chicken is the spicy fillet although the snapshot description does not say "cay".
 * `asked` and `note`: when the customer asks for the property and such items are found, search_menu
 * tells the model why they matched (CV-41, 08/12: Tender was found for "gà k xương" and then called
 * "có xương" by the model, which only saw the names).
 */
const CONCEPT_TAGS: { pattern: RegExp; tokens: string[]; asked: string; note: string }[] = [
  { pattern: /\b(?:tender|popcorn|ga vien|phi le)\b/, tokens: ["ga", "khongxuong"], asked: "khongxuong",
    note: "Gà không xương: các món Tender, Popcorn, Gà Viên, Phi-lê trong kết quả đều là gà không xương." },
  { pattern: /\bzinger\b/, tokens: ["ga", "cay"], asked: "cay",
    note: "Zinger là phi-lê gà cay: Burger Gà Zinger và combo có Burger Zinger là món gà cay." },
];

/**
 * Product families a customer names, folded after aliases ("bơ gơ" → "burger"). Run 16, CV-02#2: "ăn mì ý với bơ gơ
 * thôi" was answered with burgers only. Longer names first so "khoai tay chien" is not also "khoai".
 */
const PRODUCT_FAMILIES = [
  "khoai tay chien", "khoai tay nghien", "khoai lac", "mi y", "burger", "ga ran", "ga quay", "banh trung",
  "popcorn", "tender", "phi le", "pepsi", "7up", "salad", "sup", "com",
];
/** Words that turn a product down when they come shortly before it in the same clause ("kh muốn ăn gà rán nữa"). */
const TURNED_DOWN = new Set(["khong", "bo", "huy", "ngan", "chan", "doi", "tru"]);

/** The product families the customer asks for in a message, in order, without the ones turned down. */
export function namedProductFamilies(message: string): string[] {
  const found: string[] = [];
  for (const clause of canonical(message.replace(/[,.;!?]|\bnhưng\b/gi, " | ")).split("|")) {
    const words = clause.trim().split(" ").filter(Boolean);
    const taken = new Set<number>();
    for (const family of PRODUCT_FAMILIES) {
      const parts = family.split(" ");
      for (let i = 0; i + parts.length <= words.length; i++) {
        if (parts.some((part, k) => words[i + k] !== part || taken.has(i + k))) continue;
        parts.forEach((_, k) => taken.add(i + k));
        if (!words.slice(Math.max(0, i - 4), i).some((word) => TURNED_DOWN.has(word)) && !found.includes(family)) found.push(family);
      }
    }
  }
  return found;
}

/** Notes for the concepts the customer asked about that the found items have (see CONCEPT_TAGS). */
export function conceptNotes(text: string, items: Pick<MenuItem, "name" | "description">[]): string[] {
  const asked = new Set(tokens(text));
  return CONCEPT_TAGS.filter((concept) => asked.has(concept.asked)
    && items.some((item) => concept.pattern.test(canonical(`${item.name} ${item.description ?? ""}`))))
    .map((concept) => concept.note);
}

const COUNT_WORDS = PARTY_COUNT_WORDS;
const PARTY_COUNT = `(\\d{1,2}|${Object.keys(PARTY_COUNT_WORDS).join("|")})`;
const PARTY = new RegExp(`(?:^| )(?:${PARTY_COUNT} (?:nguoi|dua|thanh vien)|nhom ${PARTY_COUNT})(?= |$)`);

/**
 * How many people the customer orders for ("đi 6 người", "tụi mình 5 đứa", "nhóm 4 đứa"), when two or more.
 * Held-out v4/v5 (HO-123, HO-146): asked for a group under a budget, the model searched "combo" and got the eight
 * cheapest of twenty matches, all for one person, so it never offered a group combo or a bucket.
 */
export function partySize(message: string): number | undefined {
  const match = PARTY.exec(foldText(message).replace(/[^a-z0-9]+/g, " "));
  const word = match?.[1] ?? match?.[2];
  const size = word === undefined ? undefined : /^\d+$/.test(word) ? Number(word) : COUNT_WORDS[word];
  return size !== undefined && size >= 2 ? size : undefined;
}

/**
 * Whether an item is made for several people: the group and deal menus ("Combo Nhóm", buckets in "Ưu Đãi"), or a
 * description with two or more drinks ("… + 2 Ly Pepsi"). Catalog data only; no portion is guessed.
 */
const DRINK_COUNT = new RegExp(`(?:^| )(\\d+) ${wordAlternation(DRINK_CONTAINERS)}(?= |$)`, "g");
export function servesGroup(item: Pick<CatalogItem, "description" | "categoryName">): boolean {
  if (/(?:^| )(?:combo nhom|uu dai)(?: |$)/.test(foldText(item.categoryName ?? ""))) return true;
  const drinks = [...foldText(item.description ?? "").replace(/[^a-z0-9]+/g, " ").matchAll(DRINK_COUNT)]
    .reduce((sum, match) => sum + Number(match[1]), 0);
  return drinks >= 2;
}

/** Single-token category aliases produced by PHRASE_ALIASES. */
const CATEGORY_WORDS = new Set(["douong", "anvat", "trangmieng"]);

/** Fillers that describe the request, not the product. Query side only. */
const FILLER = new Set([
  "cai", "phan", "suat", "chai", "ly", "coc", "mon", "nhe", "nha", "a", "cua", "kfc", "o", "loai",
  "them", "cho", "minh", "toi", "em", "anh", "chi", "voi", "vao", "gio", "hang", "khoi", "nua", "di",
  "giup", "lay", "goi", "mua", "dat", "order", "muon", "can", "xem", "tim", "co", "nao",
  "the", "con", "duoc", "hay", "ban", "oi", "la", "gi", "ah", "nhi", "luon", "de", "an", "uong",
  // request verbs and structure words; "bo" is NOT here because it is "Bơ" in product names
  "add", "gium", "dum", "doi", "thanh", "sua", "cap", "nhat", "len", "tang", "giam", "xuong", "ra",
  "xoa", "huy", "menu", "thuc", "don", "nhung", "so", "luong", "hoi", "biet", "nguoi", "nen",
]);

/** Modifiers a customer may add that the catalog does not encode; ignored, not a mismatch. */
const IGNORABLE = new Set(["lanh", "nong", "da", "it", "ngon", "thom", "gion", "moi", "nhieu"]);

function canonical(text: string): string {
  let folded = expandShorthand(text);
  for (const [pattern, replacement] of PHRASE_ALIASES) folded = folded.replace(pattern, replacement);
  return folded.replace(/\s+/g, " ").trim();
}

function tokens(text: string): string[] {
  return canonical(text).split(" ").filter(Boolean);
}

/** Optimal-string-alignment distance, bounded for short tokens. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

interface Indexed {
  item: CatalogItem;
  name: Set<string>;
  nameList: string[];
  detail: Set<string>;
  available: boolean;
}

/** `bigrams`: adjacent word pairs of product names ("khoai tay"), for typos in short words. */
interface Vocabulary { all: Set<string>; names: Set<string>; bigrams: Set<string> }

function index(menu: CatalogItem[]): { rows: Indexed[]; vocabulary: Vocabulary } {
  const vocabulary: Vocabulary = { all: new Set(), names: new Set(), bigrams: new Set() };
  // isActive=false means retired from the source catalog: treated as not sold at all.
  // isActive && !isAvailable means temporarily sold out: matchable, reported as such.
  const rows = menu.filter((item) => item.isActive).map((item) => {
    const nameList = tokens(item.name);
    // Category names are shared by many unrelated items ("Burger - Cơm - Mì Ý"),
    // so only the category-level aliases (douong, anvat, trangmieng) are taken
    // from them; product words must come from the item's own name/description.
    const categoryTokens = tokens(item.categoryName ?? "").filter((t) => CATEGORY_WORDS.has(t));
    const own = canonical(`${item.name} ${item.description ?? ""}`);
    const conceptTokens = CONCEPT_TAGS.flatMap((concept) => (concept.pattern.test(own) ? concept.tokens : []));
    // "Khoai Lắc Phô Mai (L)": the size code counts like a size word in the description, so "khoai lắc phô mai lớn"
    // finds the item while "khoai lớn" still means the fries whose name says "Lớn".
    const detail = new Set([...tokens([item.description ?? "", ...(item.tags ?? [])].join(" ")), ...categoryTokens, ...conceptTokens, ...sizeCodeTokens(item.name)]);
    nameList.forEach((t, i) => {
      vocabulary.all.add(t); vocabulary.names.add(t);
      if (i > 0) vocabulary.bigrams.add(`${nameList[i - 1]} ${t}`);
    });
    detail.forEach((t) => { if (!FILLER.has(t)) vocabulary.all.add(t); });
    return { item, name: new Set(nameList), nameList, detail, available: item.isAvailable };
  });
  return { rows, vocabulary };
}

/** Initial consonants Vietnamese customers often write either way ("sốt"/"xốt", "chà"/"trà"). */
const INITIAL_SWAPS: [string, string][] = [["ch", "tr"], ["tr", "ch"], ["s", "x"], ["x", "s"]];

/** Each query token becomes a set of acceptable catalog tokens. */
function expandQuery(mention: string, vocabulary: Vocabulary, options: { skipNumbers?: boolean } = {}) {
  const accentFree = !hasDiacritics(mention);
  const groups: Set<string>[] = [];
  const unknown: string[] = [];
  const list = tokens(mention);
  for (const [position, token] of list.entries()) {
    if (FILLER.has(token) || IGNORABLE.has(token)) continue;
    if (options.skipNumbers && /^\d+$/.test(token)) continue;
    const options_ = new Set<string>();
    if (vocabulary.all.has(token)) options_.add(token);
    // Without accents "lon" may mean "lớn" (large) as well as "lon" (can).
    if (accentFree) for (const reading of ACCENTLESS_SIZE_AMBIGUITY.get(token) ?? []) options_.add(reading);
    // Held-out v4, HO-117 (14/12): "gà sốt mắm tỏi" for the menu's "Xốt"; "sốt" was a word not on the menu, so the model
    // said the dish was not sold. Initial consonants written either way (s/x, ch/tr) count when the swapped word is in
    // a product name.
    if (!options_.size)
      for (const [from, to] of INITIAL_SWAPS)
        if (token.startsWith(from) && vocabulary.names.has(to + token.slice(from.length))) options_.add(to + token.slice(from.length));
    // Typo tolerance only against product-name words, same first letter, so
    // "pesi" -> "pepsi" but "canh" (cánh) never becomes "banh" (bánh).
    if (!options_.size && !/^\d+$/.test(token) && token.length >= 4) {
      const limit = token.length >= 8 ? 2 : 1;
      let best = limit + 1;
      for (const word of vocabulary.names) {
        if (word.length < 4 || word[0] !== token[0]) continue;
        const distance = editDistance(token, word);
        if (distance < best) { best = distance; options_.clear(); }
        if (distance === best && distance <= limit) options_.add(word);
      }
    }
    // Hard-case run 01 (HC-05): "khoai tâu chiên" found nothing ("tau" is too short for the rule above). A 3-letter
    // word is corrected only when the word before it and the correction are adjacent in a product name ("khoai tay").
    const previous = list[position - 1];
    if (!options_.size && token.length === 3 && /^[a-z]+$/.test(token) && previous)
      for (const word of vocabulary.names)
        if (word.length === 3 && word[0] === token[0] && editDistance(token, word) === 1 && vocabulary.bigrams.has(`${previous} ${word}`))
          options_.add(word);
    if (options_.size) groups.push(options_);
    else unknown.push(token);
  }
  return { groups, unknown };
}

const covers = (set: Set<string>, groups: Set<string>[]) =>
  groups.every((group) => [...group].some((token) => set.has(token)));

/** Size words, after folding and aliasing ("Lớn" -> large). */
const SIZE_WORDS = SIZE_TOKENS;

const BUNDLE_WORDS = ["combo", "deal", "xo"];
const isBundle = (row: Indexed) => BUNDLE_WORDS.some((word) => row.name.has(word));

/**
 * Narrowing rules, each conservative:
 * - if the customer did not say combo/deal/xô, single items beat bundles;
 * - drop an item whose name strictly contains another match's name (an
 *   unmentioned variant such as "Không Đường").
 */
function preferGeneral(rows: Indexed[], groups: Set<string>[]): Indexed[] {
  const askedBundle = groups.some((group) => BUNDLE_WORDS.some((word) => group.has(word)));
  const singles = rows.filter((row) => !isBundle(row));
  const pool = !askedBundle && singles.length ? singles : rows;
  return pool.filter((row) => !pool.some((other) =>
    other !== row && other.name.size < row.name.size && [...other.name].every((t) => row.name.has(t))));
}

const summary = (row: Indexed) => ({ id: row.item.id, name: row.item.name, price: row.item.price });

export function resolveMenuMention(mention: string, menu: CatalogItem[]): MenuResolution {
  const { rows, vocabulary } = index(menu);
  const { groups, unknown } = expandQuery(mention, vocabulary);
  const empty = (status: ResolutionStatus): MenuResolution => ({ status, items: [], unknownTokens: unknown, unavailable: [] });
  // Any content word that exists nowhere in the catalog means the product is not sold.
  if (!groups.length || unknown.length) return empty("not_found");

  const wanted = canonical(mention).split(" ").filter((t) => !FILLER.has(t) && !IGNORABLE.has(t)).join(" ");
  const exact = rows.filter((row) => row.nameList.join(" ") === wanted);
  let matches = exact.length ? exact : rows.filter((row) => covers(row.name, groups));
  // Description fallback. Only a size word may come from the description
  // ("pepsi lớn" -> Pepsi (Đại), described as "Lớn"). If the product itself is
  // only a component of a bundle ("súp rong biển" inside a combo), the
  // customer must be asked: such matches can never resolve on their own.
  let componentOnly = false;
  if (!matches.length) {
    const loose = rows.filter((row) => covers(new Set([...row.name, ...row.detail]), groups));
    const productGroups = groups.filter((group) => ![...group].every((t) => SIZE_WORDS.has(t)));
    matches = loose.filter((row) => covers(row.name, productGroups));
    if (!matches.length) { matches = loose; componentOnly = true; }
  }
  if (!matches.length) return empty("not_found");

  // Narrow first, then split by availability: when the product the customer
  // named is sold out, report it instead of silently substituting a bundle.
  const narrowed = preferGeneral(matches, groups);
  const available = narrowed.filter((row) => row.available);
  const unavailable = narrowed.filter((row) => !row.available).map(summary);
  if (!available.length) return { status: "unavailable", items: [], unknownTokens: [], unavailable };
  return {
    status: available.length === 1 && !componentOnly ? "resolved" : "ambiguous",
    items: available.map(summary).sort((a, b) => a.price - b.price || a.id.localeCompare(b.id)),
    unknownTokens: [],
    unavailable,
  };
}

/**
 * Words of a search the customer wrote with accents that no item on sale has with those accents ("bò" in "burger bò":
 * folded it is "bo", which "Bơ" has). Hard-case run 02 (HC-17): with no hit and every folded word known, the search
 * advised a shorter query and the model answered "không tìm thấy" instead of saying the product is not sold.
 * Fillers and modifiers are skipped. Use only when the search found nothing.
 */
export function accentMismatches(query: string, menu: CatalogItem[]): string[] {
  const text = ` ${menu.filter((item) => item.isActive).map((item) => `${item.name} ${item.description ?? ""}`).join(" ")
    .toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  return [...new Set(query.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((word) => {
    const folded = foldText(word);
    // "sốt" for the menu's "xốt" is the same word (see INITIAL_SWAPS), not one written with the wrong accents.
    const swapped = INITIAL_SWAPS.filter(([from]) => word.startsWith(from)).map(([from, to]) => to + word.slice(from.length));
    // A category word ("nước" = drinks) is never a word missing from the menu (demo DS-01, "nước cam").
    return word && hasDiacritics(word) && !FILLER.has(folded) && !IGNORABLE.has(folded) && !text.includes(` ${word} `)
      && !swapped.some((other) => text.includes(` ${other} `)) && !CATEGORY_WORDS.has(canonical(word));
  }))];
}

/**
 * Search semantics: every orderable item the phrase describes, without the
 * narrowing used for cart actions (a search for "burger" lists combos too).
 * Returns null when the phrase contains words the catalog does not know, so
 * callers can fall back to prefix search while a customer is still typing.
 */
export function matchMenuItems<T extends CatalogItem>(query: string, menu: T[]): T[] | null {
  const { rows, vocabulary } = index(menu);
  const { groups, unknown } = expandQuery(query, vocabulary);
  if (!groups.length || unknown.length) return null;
  // Name or description, like the previous search: "gà" still finds deals whose
  // description contains chicken.
  return rows
    .filter((row) => row.available && covers(new Set([...row.name, ...row.detail]), groups))
    .map((row) => row.item as T);
}

/**
 * Items on sale whose name has every word of the search but one, for a customer who describes a product instead of
 * naming it. Held-out v3, HO-97 (14/12): "cái món phô mai tròn tròn chiên giòn" was searched as "phô mai chiên"; only
 * "Khoai Lắc Phô Mai" has "chiên" (in its description), so "4/6 Phô Mai Viên" never reached the model, which said the
 * shop had one cheese item. Needs at least two known words, no unknown word (an unknown word still means the product
 * is not sold) and no item on sale whose name has every word (then the customer named it). Singles beat bundles as
 * in cart resolution; at most `limit`, cheapest first.
 */
export function nearMenuItems<T extends CatalogItem>(query: string, menu: T[], exclude: ReadonlySet<string>, limit = 5): T[] {
  const { rows, vocabulary } = index(menu);
  const { groups, unknown } = expandQuery(query, vocabulary);
  if (groups.length < 2 || unknown.length) return [];
  // A name with every word ("khoai lắc phô mai") means the customer named the product: nothing to add.
  if (rows.some((row) => row.available && covers(row.name, groups))) return [];
  const near = rows.filter((row) => row.available && !exclude.has(row.item.id)
    && groups.filter((group) => [...group].some((token) => row.name.has(token))).length === groups.length - 1);
  return preferGeneral(near, groups)
    .sort((a, b) => a.item.price - b.item.price || a.item.id.localeCompare(b.item.id))
    .slice(0, limit)
    .map((row) => row.item as T);
}

/**
 * Items on sale that every known word of a search describes, when the search also has words the menu does not have.
 * Held-out v4 (14/12): "bánh nướng nhân trứng" (HO-115) and "canh rong biển" (HO-116) had words not on the menu, and the
 * model said KFC did not sell anything like it although Bánh Trứng and Súp Rong Biển are on sale. The unknown words are
 * still reported ("cánh gà chiên nước mắm", held-out HO-16, is not sold); these items are offered next to that. Needs at
 * least two known words, so one known word with an unknown one ("cánh gà", "burger bò") gets no suggestion.
 * Held-out v5 (HO-138): "salad rau trộn mè rang" found nothing, as "trộn" is not in "Salad Xốt Mè Rang". With three or
 * more known words and no item having them all, items having all but one count, so two known words still match.
 * `mismatched`: accented words no item on sale has (accentMismatches, "bò" for "Bơ"); they count as unknown.
 */
export function describedMenuItems<T extends CatalogItem>(query: string, menu: T[], mismatched: readonly string[] = [], limit = 5): T[] {
  const { rows, vocabulary } = index(menu);
  const { groups, unknown } = expandQuery(query, vocabulary);
  const accentWrong = new Set(mismatched.map((word) => foldText(word)));
  const known = groups.filter((group) => ![...group].some((token) => accentWrong.has(token)));
  if (!unknown.length && !accentWrong.size) return [];
  if (known.length < 2) return [];
  const has = (row: Indexed) => new Set([...row.name, ...row.detail]);
  const all = rows.filter((row) => row.available && covers(has(row), known));
  const found = all.length || known.length < 3 ? all
    : rows.filter((row) => row.available && known.filter((group) => [...group].some((token) => has(row).has(token))).length === known.length - 1);
  return preferGeneral(found, known)
    .sort((a, b) => a.item.price - b.item.price || a.item.id.localeCompare(b.item.id))
    .slice(0, limit)
    .map((row) => row.item as T);
}

/**
 * Ranks available catalog items for the model context. Name hits weigh more
 * than description/category hits. Returns noMatch instead of padding the list
 * with unrelated items, so the model is never handed a misleading shortlist.
 */
export function rankMenuCandidates(message: string, menu: CatalogItem[], limit = 12) {
  const { rows, vocabulary } = index(menu);
  // Bare numbers in a full message are usually quantities, not product names.
  const { groups, unknown } = expandQuery(message, vocabulary, { skipNumbers: true });
  const all = rows
    .map((row) => ({
      row,
      score: groups.reduce((sum, group) => {
        const list = [...group];
        if (list.some((t) => row.name.has(t))) return sum + 2;
        if (list.some((t) => row.detail.has(t))) return sum + 1;
        return sum;
      }, 0),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.row.item.price - b.row.item.price || a.row.item.id.localeCompare(b.row.item.id));
  const scored = all.filter((entry) => entry.row.available);
  // Sold-out items that match as well as the best match: the customer most
  // likely means one of these, so the model must be told they are sold out.
  const top = all[0]?.score ?? 0;
  const soldOut = all.filter((entry) => !entry.row.available && entry.score === top).slice(0, 5);
  return {
    noMatch: scored.length === 0,
    /** Words matching nothing on the menu ("cánh", "coca"): tell the model so it can say so. */
    unknownTokens: unknown,
    items: scored.slice(0, limit).map((entry) => summary(entry.row)),
    soldOut: soldOut.map((entry) => summary(entry.row)),
  };
}

export { foldText };
