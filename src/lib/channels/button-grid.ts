import type { OutboundMessage } from "./types";

export type Button = { id: string; title: string };

const PAGE_SIZE = 8;

/** Tin có nút xếp theo hàng (Telegram); hàng trống bị bỏ. */
export const buttonGrid = (text: string, rows: Button[][]): OutboundMessage => {
  const filled = rows.filter((row) => row.length);
  return { kind: "buttons", text, buttons: filled.flat(), rows: filled.map((row) => row.length) };
};

/** Một trang của danh sách dài, kèm nút sang trang; số trang từ nút cũ được đưa về trang cuối còn có. */
export function paged<T>(list: T[], page: number, idOf: (page: number) => string) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE)), current = Math.min(page, pages - 1);
  const move = (to: number, title: string): Button[] => (to >= 0 && to < pages ? [{ id: idOf(to), title }] : []);
  return {
    shown: list.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE),
    label: pages > 1 ? ` (trang ${current + 1}/${pages})` : "",
    moves: [...move(current - 1, "Trước"), ...move(current + 1, "Sau")],
  };
}
