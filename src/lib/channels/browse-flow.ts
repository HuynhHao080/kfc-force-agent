import { orderStatusLabels } from "@/lib/order-workflow";
import { orderCode } from "./checkout-flow";
import type { ChannelBrowsePort, ChannelCommercePort, ProposalResult } from "./commerce";
import { BUTTON, DEMO_PRICE_NOTE, fitsButtonId, money, proposalMessage, type BrowseAction } from "./messages";
import type { ChannelId, OutboundMessage } from "./types";

/**
 * Xem thực đơn, giỏ, đơn, chọn món và bớt món bằng nút (Telegram). Không gọi AI và không đổi giỏ: mỗi lần bấm chỉ tạo đề xuất chờ
 * "Xác nhận thao tác", cùng luồng với đề xuất của AI. Tên, giá, tình trạng món luôn đọc lại từ server; nút chỉ mang mã.
 */
export interface BrowseContext {
  userId: string;
  channel: ChannelId;
  commerce: ChannelCommercePort & { browse: ChannelBrowsePort };
}

const PAGE_SIZE = 8;
const QUICK_QUANTITIES = [1, 2, 3, 4, 5];
/** Số nút "Giữ n" trên thẻ bớt món: các số ngay dưới số đang có, nên bấm vài lần là tới được mọi số. */
const KEEP_CHOICES = 4;
const ORDERS_SHOWN = 3;

type Button = { id: string; title: string };
const buttons = (text: string, rows: Button[][]): OutboundMessage => {
  const filled = rows.filter((row) => row.length);
  return { kind: "buttons", text, buttons: filled.flat(), rows: filled.map((row) => row.length) };
};
const pairs = (list: Button[]): Button[][] => list.flatMap((_, index) => (index % 2 ? [] : [list.slice(index, index + 2)]));
/** Một trang của danh sách dài, kèm nút sang trang; số trang từ nút cũ được đưa về trang cuối còn có. */
function paged<T>(list: T[], page: number, idOf: (page: number) => string) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE)), current = Math.min(page, pages - 1);
  const move = (to: number, title: string): Button[] => (to >= 0 && to < pages ? [{ id: idOf(to), title }] : []);
  return {
    shown: list.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE),
    label: pages > 1 ? ` (trang ${current + 1}/${pages})` : "",
    moves: [...move(current - 1, "Trước"), ...move(current + 1, "Sau")],
  };
}

const MENU: Button = { id: BUTTON.nav("menu"), title: "Xem thực đơn" };
const CART: Button = { id: BUTTON.nav("cart"), title: "Giỏ hàng" };
const ORDERS: Button = { id: BUTTON.nav("orders"), title: "Đơn của tôi" };
const CATEGORIES: Button = { id: BUTTON.nav("menu"), title: "Nhóm món" };

const HOME_TEXT = "Bạn muốn đặt món gì? Cứ nhắn như nói chuyện, ví dụ “cho mình 2 pepsi lon”, hoặc chọn bên dưới.";
const HELP_TEXT = [
  "Cách dùng:",
  "• Gọi món: nhắn như nói chuyện, ví dụ “1 burger gà zinger và 2 pepsi lon”, hoặc bấm “Xem thực đơn”.",
  "• Bớt món: bấm “Giỏ hàng” rồi “Bỏ …”, hoặc nhắn “bỏ 1 pepsi”. Đổi món: nhắn “đổi pepsi lon sang 7up lon”.",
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
  const { shown, label, moves } = paged(found.items.filter((item) => fitsButtonId(BUTTON.item(item.id, 1))), page, (to) => BUTTON.category(id, to));
  return [buttons(`${found.name}${label}\n${DEMO_PRICE_NOTE}`, [
    ...shown.map((item) => [{ id: BUTTON.item(item.id, 1), title: `${item.name} · ${money(item.price)}` }]),
    moves,
    [CATEGORIES],
  ])];
}

/** Bị từ chối (hết món, quá số lượng, vượt ngân sách…): nói đúng lý do của server và cho xem tiếp. */
const refusal = (reason: string): OutboundMessage[] => [buttons(reason, [[MENU, CART]])];

/** Thẻ của một đề xuất vừa lưu; `reducing` khi khách đang bớt món nên không mời "Chọn món khác". */
function proposalCard(result: Extract<ProposalResult, { pending: unknown }>, lead: string[], choices: Button[][], reducing = false): OutboundMessage {
  const { pending, cartTotal } = result;
  const skip: Button = { id: BUTTON.skip(pending.id), title: "Bỏ qua" };
  return buttons([...lead, ...pending.summary, `${reducing ? "Giỏ sau khi đổi" : "Giỏ sau khi thêm"}: ${money(cartTotal)}`, DEMO_PRICE_NOTE].join("\n"), [
    ...choices,
    [{ id: BUTTON.confirm(pending.id), title: "Xác nhận thao tác" }],
    reducing ? [skip] : [{ id: BUTTON.other(pending.id), title: "Chọn món khác" }, skip],
  ]);
}

async function item(ctx: BrowseContext, id: string, quantity: number): Promise<OutboundMessage[]> {
  const result = await ctx.commerce.browse.propose(ctx.userId, [{ itemId: id, quantity }]);
  if ("refused" in result) return refusal(result.refused);
  const chosen = (await ctx.commerce.browse.menu()).flatMap((entry) => entry.items).find((entry) => entry.id === id);
  return [proposalCard(result, chosen?.description ? [chosen.description] : [],
    [QUICK_QUANTITIES.map((value) => ({ id: BUTTON.item(id, value), title: value === quantity ? `• ${value} •` : String(value) }))])];
}

/** `page` chỉ có khi khách sang trang trong giỏ đang mở: không nhắc lại đề xuất đang chờ ở mỗi lần bấm. */
async function cart(ctx: BrowseContext, page?: number): Promise<OutboundMessage[]> {
  const [view, pending, soldOut] = await Promise.all([
    ctx.commerce.cart(ctx.userId), ctx.commerce.pendingConfirmation(ctx.userId), ctx.commerce.soldOut?.(ctx.userId),
  ]);
  const waiting = pending && page === undefined ? [proposalMessage("Bạn còn một đề xuất đang chờ, giỏ chưa đổi:", pending)] : [];
  if (!view) return [buttons("Giỏ hàng đang trống.", [[MENU]]), ...waiting];
  const { shown, label, moves } = paged(view.lines.filter((line) => fitsButtonId(BUTTON.line(line.id, 0))), page ?? 0, BUTTON.cart);
  return [buttons([
    "Giỏ hàng của bạn:",
    ...view.lines.map((line) => `- ${line.quantity} × ${line.name}: ${money(line.unitPrice * line.quantity)}`),
    `Tạm tính: ${money(view.subtotal)}`,
    DEMO_PRICE_NOTE,
    soldOut ?? `Bấm “Bỏ …” để bớt món${label}, hoặc nhắn, ví dụ “đổi pepsi lon sang 7up lon”.`,
  ].join("\n"), [
    [{ id: BUTTON.checkout, title: "Chốt đơn" }, { id: BUTTON.nav("menu"), title: "Thêm món" }],
    ...shown.map((line) => [{ id: BUTTON.line(line.id, 0), title: `Bỏ ${line.name}` }]),
    moves,
  ]), ...waiting];
}

/** Bớt một món trong giỏ: như lúc thêm, đây chỉ là đề xuất, giỏ đổi khi khách bấm "Xác nhận thao tác". */
async function line(ctx: BrowseContext, id: string, keep: number): Promise<OutboundMessage[]> {
  const inCart = (await ctx.commerce.cart(ctx.userId))?.lines.find((entry) => entry.id === id);
  const result = await ctx.commerce.browse.reduce(ctx.userId, id, keep);
  if ("refused" in result) return refusal(result.refused);
  if (!inCart || inCart.quantity === 1) return [proposalCard(result, [], [], true)];
  const choice = (value: number, title: string): Button => ({ id: BUTTON.line(id, value), title: value === keep ? `• ${title} •` : title });
  const most = inCart.quantity - 1, least = Math.max(1, most - KEEP_CHOICES + 1);
  const kept = Array.from({ length: most - least + 1 }, (_, index) => least + index);
  return [proposalCard(result, [`Giỏ đang có ${inCart.quantity} × ${inCart.name}.`],
    [[choice(0, "Bỏ hết")], kept.map((value) => choice(value, `Giữ ${value}`))], true)];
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
    case "cart": return cart(ctx, action.page);
    case "line": return line(ctx, action.id, action.keep);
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
