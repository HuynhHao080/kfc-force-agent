import type { Promotion } from "@/lib/types/promotion";

/** Số mã nêu tên trong một câu trả lời, để tin nhắn không quá dài. */
const SHOWN = 5;
const vnd = (value: number) => new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(value);
const until = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh",
});

/** Nơi khách đang hỏi, quyết định cách chỉ chỗ nhập mã. */
export type PromotionPlace = "web" | "chat" | "checkout";
const HOW: Record<PromotionPlace, (code: string) => string> = {
  web: () => "Bạn nhập mã ở ô “Mã giảm giá” trên trang thanh toán nhé.",
  chat: (code) => `Muốn dùng, bạn bấm “Chốt đơn”, rồi nhắn “mã” kèm mã, ví dụ “mã ${code}”.`,
  checkout: (code) => `Muốn dùng, bạn nhắn “mã” kèm mã ngay tại đây, ví dụ “mã ${code}”.`,
};

const line = (entry: Promotion) => `- ${entry.code} (${entry.title}): ` + [
  entry.discountType === "percent" ? `giảm ${entry.value}%` : `giảm ${vnd(entry.value)}`,
  ...(entry.discountType === "percent" && entry.maxDiscount > 0 ? [`tối đa ${vnd(entry.maxDiscount)}`] : []),
  ...(entry.minimumSubtotal > 0 ? [`đơn từ ${vnd(entry.minimumSubtotal)}`] : []),
  `tới ${until.format(new Date(entry.endsAt))}`,
].join(", ");

/** Câu trả lời khi khách hỏi có mã giảm giá nào: chỉ nêu mã đang chạy, theo dữ liệu của server. */
export function promotionListText(running: Promotion[], place: PromotionPlace): string {
  if (!running.length) return "Hiện chưa có mã giảm giá nào đang chạy.";
  const more = running.length - SHOWN;
  return [
    "Mã giảm giá đang chạy:",
    ...running.slice(0, SHOWN).map(line),
    ...(more > 0 ? [`và ${more} mã khác.`] : []),
    HOW[place](running[0].code),
  ].join("\n");
}
