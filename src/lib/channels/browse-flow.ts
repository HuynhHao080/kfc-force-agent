import { orderStatusLabels } from "@/lib/order-workflow";
import { orderCode } from "./checkout-flow";
import type { ChannelBrowsePort, ChannelCommercePort, ProposalResult } from "./commerce";
import { BUTTON, DEMO_PRICE_NOTE, fitsButtonId, money, proposalMessage, withCheckoutButton, type BrowseAction } from "./messages";
import type { ChannelId, OutboundMessage } from "./types";

/**
 * Xem thực đơn, giỏ, đơn và chọn món bằng nút (Telegram). Không gọi AI và không đổi giỏ: chọn món chỉ tạo đề xuất chờ
 * "Xác nhận thao tác", cùng luồng với đề xuất của AI. Tên, giá, tình trạng món luôn đọc lại từ server; nút chỉ mang mã.
 */
export interface BrowseContext {
  userId: string;
  channel: ChannelId;
  commerce: ChannelCommercePort & { browse: ChannelBrowsePort };
}

const PAGE_SIZE = 8;
const QUICK_QUANTITIES = [1, 2, 3, 4, 5];
const ORDERS_SHOWN = 3;

type Button = { id: string; title: string };
const buttons = (text: string, rows: Button[][]): OutboundMessage => {
  const filled = rows.filter((row) => row.length);
  return { kind: "buttons", text, buttons: filled.flat(), rows: filled.map((row) => row.length) };
};
const pairs = (list: Button[]): Button[][] => list.flatMap((_, index) => (index % 2 ? [] : [list.slice(index, index + 2)]));

const MENU: Button = { id: BUTTON.nav("menu"), title: "Xem thực đơn" };
const CART: Button = { id: BUTTON.nav("cart"), title: "Giỏ hàng" };
const ORDERS: Button = { id: BUTTON.nav("orders"), title: "Đơn của tôi" };
const CATEGORIES: Button = { id: BUTTON.nav("menu"), title: "Nhóm món" };

const HOME_TEXT = "Bạn muốn đặt món gì? Cứ nhắn như nói chuyện, ví dụ “cho mình 2 pepsi lon”, hoặc chọn bên dưới.";
const HELP_TEXT = [
  "Cách dùng:",
  "• Gọi món: nhắn như nói chuyện, ví dụ “1 burger gà zinger và 2 pepsi lon”, hoặc bấm “Xem thực đơn”.",
  "• Đổi giỏ: nhắn “bỏ 1 pepsi” hoặc “đổi pepsi lon sang 7up lon”.",
  "• Giỏ chỉ thay đổi khi bạn bấm “Xác nhận thao tác”.",
  "• Gõ “gặp nhân viên” để nói chuyện với người thật, “dừng” để ngừng nhận tin, “xóa dữ liệu” để xóa thông tin của bạn.",
].join("\n");

/** AI không trả lời được (lỗi, hoặc hết lượt trong ngày): các nút không cần AI vẫn đặt được món. */
export const AGENT_ERROR_WITH_BUTTONS: OutboundMessage = {
  kind: "buttons",
  text: "Xin lỗi, mình chưa trả lời được câu này. Bạn vẫn chọn món và chốt đơn được bằng nút bên dưới, hoặc nhắn lại sau ít phút.",
  buttons: [MENU, CART],
};

async function home(ctx: BrowseContext, text: string): Promise<OutboundMessage[]> {
  const [last] = await ctx.commerce.browse.orders(ctx.userId, 1);
  const again = last && fitsButtonId(BUTTON.reorder(last.id)) ? [{ id: BUTTON.reorder(last.id), title: "Đặt lại đơn gần nhất" }] : [];
  return [buttons(text, [[MENU, CART], ...(last ? [[ORDERS, ...again]] : [])])];
}

async function categories(ctx: BrowseContext, lead = "Bạn muốn xem nhóm món nào?"): Promise<OutboundMessage[]> {
  const list = (await ctx.commerce.browse.menu())
    .map((category) => ({ id: BUTTON.category(category.id, 0), title: category.name }))
    .filter((button) => fitsButtonId(button.id));
  if (!list.length) return [{ kind: "text", text: "Thực đơn đang được cập nhật. Bạn thử lại sau ít phút nhé." }];
  return [buttons(lead, pairs(list))];
}

async function category(ctx: BrowseContext, id: string, page: number): Promise<OutboundMessage[]> {
  const found = (await ctx.commerce.browse.menu()).find((entry) => entry.id === id);
  if (!found) return categories(ctx, "Nhóm món này không còn. Bạn chọn nhóm khác nhé.");
  const items = found.items.filter((item) => fitsButtonId(BUTTON.item(item.id, 1)));
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const move = (to: number, title: string): Button[] => (to >= 0 && to < pages ? [{ id: BUTTON.category(id, to), title }] : []);
  return [buttons(`${found.name}${pages > 1 ? ` (trang ${current + 1}/${pages})` : ""}\n${DEMO_PRICE_NOTE}`, [
    ...items.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE).map((item) => [{ id: BUTTON.item(item.id, 1), title: `${item.name} · ${money(item.price)}` }]),
    [...move(current - 1, "Trước"), ...move(current + 1, "Sau")],
    [CATEGORIES],
  ])];
}

/** Bị từ chối (hết món, quá số lượng, vượt ngân sách…): nói đúng lý do của server và cho xem tiếp. */
const refusal = (reason: string): OutboundMessage[] => [buttons(reason, [[MENU, CART]])];

function proposalCard(result: Extract<ProposalResult, { pending: unknown }>, lead: string[], quantityRow: Button[]): OutboundMessage {
  const { pending, cartTotal } = result;
  return buttons([...lead, ...pending.summary, `Giỏ sau khi thêm: ${money(cartTotal)}`, DEMO_PRICE_NOTE].join("\n"), [
    quantityRow,
    [{ id: BUTTON.confirm(pending.id), title: "Xác nhận thao tác" }],
    [{ id: BUTTON.other(pending.id), title: "Chọn món khác" }, { id: BUTTON.skip(pending.id), title: "Bỏ qua" }],
  ]);
}

async function item(ctx: BrowseContext, id: string, quantity: number): Promise<OutboundMessage[]> {
  const result = await ctx.commerce.browse.propose(ctx.userId, [{ itemId: id, quantity }]);
  if ("refused" in result) return refusal(result.refused);
  const chosen = (await ctx.commerce.browse.menu()).flatMap((entry) => entry.items).find((entry) => entry.id === id);
  return [proposalCard(result, chosen?.description ? [chosen.description] : [],
    QUICK_QUANTITIES.map((value) => ({ id: BUTTON.item(id, value), title: value === quantity ? `• ${value} •` : String(value) })))];
}

async function cart(ctx: BrowseContext): Promise<OutboundMessage[]> {
  const [view, pending] = await Promise.all([ctx.commerce.cart(ctx.userId), ctx.commerce.pendingConfirmation(ctx.userId)]);
  const waiting = pending ? [proposalMessage("Bạn còn một đề xuất đang chờ, giỏ chưa đổi:", pending)] : [];
  if (!view) return [buttons("Giỏ hàng đang trống.", [[MENU]]), ...waiting];
  return [withCheckoutButton([
    "Giỏ hàng của bạn:",
    ...view.lines.map((line) => `- ${line.quantity} × ${line.name}: ${money(line.unitPrice * line.quantity)}`),
    `Tạm tính: ${money(view.subtotal)}`,
    DEMO_PRICE_NOTE,
    "Muốn đổi thì nhắn, ví dụ “bỏ 1 pepsi”.",
  ].join("\n"), ctx.channel), ...waiting];
}

async function orders(ctx: BrowseContext): Promise<OutboundMessage[]> {
  const list = await ctx.commerce.browse.orders(ctx.userId, ORDERS_SHOWN);
  if (!list.length) return [buttons("Bạn chưa có đơn nào.", [[MENU]])];
  const names = (lines: { name: string; quantity: number }[]) =>
    lines.slice(0, 4).map((line) => `${line.quantity} × ${line.name}`).join(", ") + (lines.length > 4 ? "…" : "");
  return [buttons(["Đơn gần đây của bạn:", ...list.map((order) =>
    `${orderCode(order.id)} · ${orderStatusLabels[order.status]} · ${money(order.total)}\n   ${names(order.items)}`), DEMO_PRICE_NOTE].join("\n"), [
    ...list.filter((order) => fitsButtonId(BUTTON.reorder(order.id))).map((order) => [{ id: BUTTON.reorder(order.id), title: `Đặt lại ${orderCode(order.id)}` }]),
    [MENU, CART],
  ])];
}

async function reorder(ctx: BrowseContext, orderId: string): Promise<OutboundMessage[]> {
  const result = await ctx.commerce.browse.reorder(ctx.userId, orderId);
  if ("refused" in result) return refusal(result.refused);
  return [proposalCard(result, [`Đặt lại đơn ${orderCode(orderId)} theo giá hiện tại:`], [])];
}

export async function browse(ctx: BrowseContext, action: BrowseAction): Promise<OutboundMessage[]> {
  switch (action.kind) {
    case "category": return category(ctx, action.id, action.page);
    case "item": return item(ctx, action.id, action.quantity);
    case "reorder": return reorder(ctx, action.orderId);
    case "other":
      await ctx.commerce.skipProposal(ctx.userId, action.id);
      return categories(ctx);
    case "nav":
      if (action.to === "menu") return categories(ctx);
      if (action.to === "cart") return cart(ctx);
      if (action.to === "orders") return orders(ctx);
      return home(ctx, action.to === "help" ? HELP_TEXT : HOME_TEXT);
  }
}
