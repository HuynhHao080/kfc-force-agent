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
 * Khối dữ liệu server gửi kèm tin của khách mỗi lượt: giỏ hiện tại và mã các món đã nhắc.
 * Không có giá (giá vẫn tra bằng search_menu) và không có thông tin cá nhân.
 */
export function turnContext(cart: CartResult, mentioned: NamedId[]): string {
  const inCart = new Set(cart.lines.map((line) => line.item_id));
  const lines = ["[Dữ liệu hệ thống, không phải lời khách]"];
  if (cart.lines.length) {
    lines.push("Giỏ hiện tại (item_id dùng để đổi số lượng hoặc bỏ món):");
    for (const line of cart.lines) lines.push(`- ${line.quantity} × ${line.name}: item_id=${line.item_id}`);
  } else lines.push("Giỏ hiện tại: trống.");
  const recent = mentioned.filter((item) => !inCart.has(item.id));
  if (recent.length) {
    lines.push("Món đã nhắc ở các lượt trước (dùng đúng item_id này, không tự đặt mã):");
    for (const item of recent) lines.push(`- ${item.name}: item_id=${item.id}`);
  }
  return lines.join("\n");
}
