import { normalizeVietnamese } from "@/lib/menu-search";
import type { CartResult } from "./tools";

export interface NamedId { id: string; name: string }

/**
 * Lần đo 6–9: 11 đề xuất bị chặn vì model tự đặt item_id từ tên món ("mi-y-ga-vien", "pepsi_lon", "burger-tom")
 * thay vì chép mã thật. Mã như vậy được đổi về món thật khi nó viết đúng tên của **đúng một** món trong danh sách;
 * còn lại giữ nguyên để server báo mã sai cho model. Khách vẫn phải xem tóm tắt của server và bấm xác nhận.
 */
export function resolveItemId(id: string, candidates: NamedId[]): string | undefined {
  if (candidates.some((candidate) => candidate.id === id)) return id;
  const key = normalizeVietnamese(id);
  if (!key) return undefined;
  const matches = candidates.filter((candidate) => normalizeVietnamese(candidate.name) === key);
  return matches.length === 1 ? matches[0].id : undefined;
}

/** Chữ thường, giữ dấu, bỏ dấu câu. */
const foldKeepingTones = (value: string) =>
  value.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

/** "Pepsi (Lon)" → tên gốc "Pepsi", cỡ "Lon". */
const VARIANT = /^(.*?)\s*\(([^()]+)\)\s*$/;

/**
 * Lần đo 10, CV-03#2: bot liệt kê 4 cỡ Pepsi, khách trả lời "lon nha", model chép nhầm mã Pepsi (Vừa) từ danh sách.
 * Món đề xuất có cỡ mà khách không nói, trong khi khách nói đúng cỡ của **đúng một** món cùng tên gốc: trả món đó.
 * Khách nói cả cỡ của món đề xuất, hoặc nói nhiều cỡ cùng tên gốc, thì không can thiệp.
 */
export function variantMismatch(item: NamedId, message: string, catalog: NamedId[]): NamedId | undefined {
  const own = VARIANT.exec(item.name);
  if (!own) return undefined;
  // Có dấu thì so có dấu: "lớn" không phải "Lon" (Pepsi lớn là Pepsi (Đại)). Khách gõ không dấu "lon" thì khớp cả hai.
  const said = ` ${foldKeepingTones(message)} `;
  const mentions = (variant: string) => said.includes(` ${foldKeepingTones(variant)} `) || said.includes(` ${normalizeVietnamese(variant)} `);
  if (mentions(own[2])) return undefined;
  const base = normalizeVietnamese(own[1]);
  const named = catalog.filter((other) => {
    const parts = other.id !== item.id ? VARIANT.exec(other.name) : null;
    return !!parts && normalizeVietnamese(parts[1]) === base && mentions(parts[2]);
  });
  return named.length === 1 ? named[0] : undefined;
}

/**
 * Đo lại CV-03 sau lần đo 12: bot liệt kê 4 cỡ Pepsi (từng dòng, đúng tên), khách trả lời "lon nha", model hỏi lại
 * "Bạn chọn cỡ nào?" với đúng danh sách cũ. Tin ngắn của khách (tối đa 6 chữ) nói cỡ của **đúng một** món trong
 * nhóm từ hai cỡ trở lên mà lượt trước của bot vừa liệt kê: trả món đó, để guard không cho hỏi lại.
 * So cỡ như variantMismatch: "lon" không dấu khớp cả "Lon" lẫn "Lớn", nên nhóm có cả hai thì không chọn.
 */
export function chosenVariant(message: string, listed: NamedId[]): NamedId | undefined {
  if (foldKeepingTones(message).split(" ").length > 6) return undefined;
  const said = ` ${foldKeepingTones(message)} `;
  const mentions = (variant: string) => said.includes(` ${foldKeepingTones(variant)} `) || said.includes(` ${normalizeVietnamese(variant)} `);
  const groups = new Map<string, { item: NamedId; variant: string }[]>();
  for (const item of listed) {
    const parts = VARIANT.exec(item.name);
    if (!parts) continue;
    const base = normalizeVietnamese(parts[1]);
    groups.set(base, [...(groups.get(base) ?? []), { item, variant: parts[2] }]);
  }
  const chosen = [...groups.values()].filter((group) => group.length >= 2)
    .flatMap((group) => group.filter((entry) => mentions(entry.variant)));
  return chosen.length === 1 ? chosen[0].item : undefined;
}

/**
 * Lần đo 12, CV-03#2: bot gộp hai cỡ cùng giá thành một dòng "Đại/Lon", khách trả lời "lon nha", model đề xuất bằng
 * mã bịa "Pepsi Đại/Lon". Mã sai chứa cỡ khách vừa nói, và trong các món gần tên nhất có **đúng một** món mang cỡ đó:
 * trả món đó. Còn lại (khách không nói cỡ, hoặc nhiều món khớp) giữ nguyên để server báo mã sai cho model.
 * So cỡ như variantMismatch: khách gõ có dấu thì so có dấu. Khách vẫn phải xem tóm tắt của server và bấm xác nhận.
 */
export function resolveBySaidVariant(id: string, message: string, candidates: NamedId[]): string | undefined {
  const said = ` ${foldKeepingTones(message)} `;
  const mentions = (variant: string) => said.includes(` ${foldKeepingTones(variant)} `) || said.includes(` ${normalizeVietnamese(variant)} `);
  const inId = ` ${normalizeVietnamese(id)} `;
  const named = similarItems(id, candidates, 5).filter((item) => {
    const parts = VARIANT.exec(item.name);
    return !!parts && inId.includes(` ${normalizeVietnamese(parts[2])} `) && mentions(parts[2]);
  });
  // "Pepsi (Lon)" and "Pepsi Không Đường (Lon)" both carry "Lon": the one sharing the most words with the id wins;
  // on a tie, the one whose every word is in the id ("Pepsi Đại/Lon" → Pepsi (Lon), not the sugar-free can).
  const words = (item: NamedId) => normalizeVietnamese(item.name).split(" ");
  const shared = (item: NamedId) => words(item).filter((word) => inId.includes(` ${word} `)).length;
  const best = Math.max(0, ...named.map(shared));
  const top = named.filter((item) => shared(item) === best);
  if (top.length === 1) return top[0].id;
  const covered = top.filter((item) => shared(item) === words(item).length);
  return covered.length === 1 ? covered[0].id : undefined;
}

/** Chữ trong mã không nói gì về món: tiền tố mã ("kfc", "item") và đoạn hex model bịa ("8e3f7c5e2d1a"). */
const NOISE = /^(?:kfc|item|id|sku)$|^(?=[0-9a-f]*\d)[0-9a-f]{6,}$/;

/**
 * Món có tên gần với mã sai, để model sửa ngay trong lượt gọi kế tiếp thay vì tra lại (CV-02#3 hết 4 lượt gọi
 * trước khi sửa xong). Chỉ tính chữ có nghĩa; món phải chứa ít nhất một nửa số chữ đó. Không có chữ nào thì
 * không gợi ý ("kfc_item_8e3f…", "soup_seaweed" không khớp món nào).
 */
export function similarItems(id: string, candidates: NamedId[], limit = 3): NamedId[] {
  const words = [...new Set(normalizeVietnamese(id).split(" ").filter((word) => (word.length >= 2 || /^\d$/.test(word)) && !NOISE.test(word)))];
  if (!words.length) return [];
  return candidates
    .map((item) => {
      const name = new Set(normalizeVietnamese(item.name).split(" "));
      return { item, score: words.filter((word) => name.has(word)).length, size: name.size };
    })
    .filter(({ score }) => score > 0 && score * 2 >= words.length)
    .sort((a, b) => b.score - a.score || a.size - b.size)
    .slice(0, limit)
    .map(({ item }) => item);
}

/**
 * Món trong catalog được nhắc tên ở các lượt trước, lượt gần nhất trước, mỗi món một lần.
 * Lịch sử chỉ giữ chữ, không giữ kết quả công cụ, nên "món đó", "lấy cái đầu tiên" cần mã của các món này
 * (CV-02#3: model bịa mã cho Mì Ý Gà Viên đã liệt kê ở lượt trước).
 */
export function mentionedItems(turns: string[], items: NamedId[], limit = 12): NamedId[] {
  const named = items
    .map((item) => ({ item, key: normalizeVietnamese(item.name) }))
    .filter(({ key }) => key.length >= 5)
    .sort((a, b) => b.key.length - a.key.length);
  const found: NamedId[] = [];
  for (const text of [...turns].reverse()) {
    let folded = ` ${normalizeVietnamese(text)} `;
    const hits: { item: NamedId; at: number }[] = [];
    for (const { item, key } of named) {
      let at = folded.indexOf(` ${key} `);
      while (at >= 0) {
        hits.push({ item, at });
        // Che chỗ đã khớp để tên ngắn nằm trong tên dài ("Pepsi (Lon)" trong "Pepsi Không Đường (Lon)") không bị tính.
        folded = folded.slice(0, at + 1) + "#".repeat(key.length) + folded.slice(at + 1 + key.length);
        at = folded.indexOf(` ${key} `, at + 1);
      }
    }
    for (const { item } of hits.sort((a, b) => a.at - b.at))
      if (!found.some((entry) => entry.id === item.id)) found.push(item);
    if (found.length >= limit) break;
  }
  return found.slice(0, limit);
}

/**
 * Held-out v5, HO-153: khách gọi "2 combo 1 miếng gà", model tra riêng "combo" và "gà" rồi đề xuất thêm
 * 1 × "1 Miếng Gà Rán", vì đọc "1 miếng gà" trong tên combo thành một món nữa.
 * Món đề xuất được trả về món khách đã gọi đúng tên (để server giữ lại) khi:
 *  - bản thân món đề xuất không được gọi đúng tên;
 *  - khách nói ít nhất 2 chữ có nghĩa của nó, và mọi chữ đó đều nằm trong tên của **một** món đã gọi;
 *  - hai món không chỉ khác cỡ. Cỡ đã có `variantMismatch`; bỏ dấu thì "pepsi lớn" trùng "Pepsi (Lon)".
 * Chữ rải ở nhiều món ("burger" của Burger Tôm, "gà" của Mì Ý Gà Viên) không tính: để kiểm tra câu trả lời xử lý.
 * Không tính chữ số, vì chúng thường là số lượng. Tên dài được khớp trước: "Combo Burger Tôm" che "Burger Tôm".
 * Chỉ xét tin hiện tại. Món khách nhắc thêm bằng chữ riêng ("…với 1 gà rán") không bị giữ.
 */
export function partOfNamedItem(item: NamedId, message: string, onSale: NamedId[]): NamedId | undefined {
  const words = normalizeVietnamese(message).split(" ").filter(Boolean);
  const owner: (NamedId | undefined)[] = words.map(() => undefined);
  const named = onSale
    .map((entry) => ({ entry, key: normalizeVietnamese(entry.name).split(" ").filter(Boolean) }))
    .filter(({ key }) => key.join(" ").length >= 5)
    .sort((a, b) => b.key.length - a.key.length);
  for (const { entry, key } of named)
    for (let at = 0; at + key.length <= words.length; at++)
      if (key.every((word, k) => words[at + k] === word && !owner[at + k])) key.forEach((_, k) => { owner[at + k] = entry; });
  if (owner.some((entry) => entry?.id === item.id)) return undefined;
  const own = new Set(normalizeVietnamese(item.name).split(" ").filter((word) => word && !/^\d+$/.test(word)));
  const shared = words.flatMap((word, at) => (own.has(word) ? [owner[at]] : []));
  const meant = shared[0];
  if (shared.length < 2 || !meant || shared.some((entry) => entry !== meant)) return undefined;
  const base = (name: string) => normalizeVietnamese(VARIANT.exec(name)?.[1] ?? name);
  return base(meant.name) === base(item.name) ? undefined : meant;
}

/**
 * Khối dữ liệu server gửi kèm tin của khách mỗi lượt: giỏ hiện tại và mã các món đã nhắc.
 * Không có giá (giá vẫn tra bằng search_menu) và không có thông tin cá nhân.
 * Giỏ trống và chưa nhắc món nào thì không có khối (chuỗi rỗng): lần đo 10, dòng "Giỏ hiện tại: trống" ở lượt đầu
 * làm model gọi view_cart và mở đầu bằng "Giỏ bạn đang trống" khi khách hỏi "còn xô zòn zã 159k không" (CV-06).
 */
export function turnContext(cart: CartResult, mentioned: NamedId[]): string {
  const inCart = new Set(cart.lines.map((line) => line.item_id));
  const recent = mentioned.filter((item) => !inCart.has(item.id));
  if (!cart.lines.length && !recent.length) return "";
  const lines = ["[Dữ liệu hệ thống, không phải lời khách]"];
  if (cart.lines.length) {
    lines.push("Giỏ hiện tại (item_id dùng để đổi số lượng hoặc bỏ món):");
    for (const line of cart.lines) lines.push(`- ${line.quantity} × ${line.name}: item_id=${line.item_id}`);
  }
  if (recent.length) {
    lines.push("Món đã nhắc ở các lượt trước (dùng đúng item_id này, không tự đặt mã):");
    for (const item of recent) lines.push(`- ${item.name}: item_id=${item.id}`);
  }
  return lines.join("\n");
}
