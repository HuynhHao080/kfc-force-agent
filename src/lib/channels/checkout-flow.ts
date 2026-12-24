import { randomUUID } from "node:crypto";
import { DomainError } from "@/lib/domain-error";
import type { GeoPoint } from "@/lib/store-distance";
import { proposalMessage } from "./messages";
import type { ChannelCommercePort, ChannelQuote } from "./commerce";
import { BUTTON, CANCEL_CHECKOUT_BUTTON, DEMO_PRICE_NOTE, EDIT_CART_BUTTON, fitsButtonId, money, withCheckoutButton } from "./messages";
import type { CheckoutDraft, ConversationState, OutboundMessage } from "./types";
import { vietnamPhoneFromWaId } from "./whatsapp/identity";
import type { ReviewChoice, SavedContactChoice } from "./messages";
import { normalizeVietnamese } from "@/lib/menu-search";
import { asksAboutPromotions, promotionCodeMention, removePromotionMention } from "@/lib/promotions/promotion-mention";
import { promotionListText } from "@/lib/promotions/promotion-list";

/** Bản nháp chốt đơn bỏ dở quá lâu thì hết hạn; tin chữ sau đó lại đi tới agent. */
export const CHECKOUT_TTL_MS = 30 * 60 * 1000;

/** Mã đơn như admin và kitchen board hiển thị. */
export const orderCode = (orderId: string) => "#" + orderId.slice(-8).toUpperCase();

export interface FlowContext {
  userId: string;
  state: ConversationState;
  commerce: ChannelCommercePort;
  now?: () => Date;
}

export interface FlowResult {
  replies: OutboundMessage[];
  /** Thay đổi cần ghi vào trạng thái hội thoại (undefined = không đổi). */
  patch?: Partial<Pick<ConversationState, "checkout" | "lastOrder" | "savedContact">>;
}

const text = (value: string): OutboundMessage => ({ kind: "text", text: value });
/** Tên ứng dụng chat của khách trong câu trả lời (khách cũ không có `channel` là khách WhatsApp). */
const appName = (state: Pick<ConversationState, "channel">) => (state.channel === "telegram" ? "Telegram" : "WhatsApp");
const ask = (value: string, extra: { id: string; title: string }[] = []): OutboundMessage =>
  ({ kind: "buttons", text: value, buttons: [...extra, CANCEL_CHECKOUT_BUTTON] });

const SHARE_PHONE = "Gửi số điện thoại của tôi";
/** Hỏi số điện thoại: trên Telegram có thêm nút chia sẻ số của chính khách. */
const askPhone = (ctx: FlowContext, value: string): OutboundMessage => {
  const message = ask(value);
  return ctx.state.channel === "telegram" && message.kind === "buttons" ? { ...message, requestContact: SHARE_PHONE } : message;
};
/** Bàn phím chia sẻ số chỉ gỡ được bằng một tin mới, nên tin này đi trước bước kế tiếp. */
const phoneReceived = (ctx: FlowContext, phone: string): OutboundMessage[] =>
  ctx.state.channel === "telegram" ? [{ kind: "text", text: `Đã nhận số ${phone}.`, removeKeyboard: true }] : [];

export function activeCheckout(state: ConversationState, now: Date = new Date()): CheckoutDraft | null {
  const draft = state.checkout;
  if (!draft) return null;
  return now.getTime() - Date.parse(draft.startedAt) <= CHECKOUT_TTL_MS ? draft : null;
}

const validName = (value: string | undefined) => {
  const name = value?.replace(/\s+/g, " ").trim() ?? "";
  return name.length >= 2 && name.length <= 100 && /\p{L}/u.test(name) ? name : null;
};
const validPhone = (value: string) => {
  const phone = value.replace(/[\s.\-()]/g, "");
  return /^(?:0|\+84)[0-9]{9}$/.test(phone) ? phone : null;
};
const validAddress = (value: string) => {
  const address = value.replace(/\s+/g, " ").trim();
  return address.length >= 10 && address.length <= 300 ? address : null;
};

function reviewText(draft: CheckoutDraft, quote: ChannelQuote): string {
  return [
    "Bạn kiểm tra lại đơn nhé:",
    ...quote.lines.map((line) => `- ${line.quantity} × ${line.name}: ${money(line.unitPrice * line.quantity)}`),
    `Tạm tính: ${money(quote.subtotal)}`,
    ...(quote.promotion ? [`Mã ${quote.promotion.code} (${quote.promotion.title}): -${money(quote.discount)}`] : []),
    ...(draft.fulfillment === "delivery" ? [`Phí giao: ${money(quote.deliveryFee)}`] : []),
    `Tổng: ${money(quote.total)} (thanh toán khi nhận món)`,
    DEMO_PRICE_NOTE,
    draft.fulfillment === "delivery" ? `Giao tới: ${draft.address}` : "Nhận tại quán",
    `Người nhận: ${draft.customerName} · ${draft.phone}`,
    "Bấm “Đặt đơn” để gửi đơn tới cửa hàng.",
    "Bạn có thể bấm “Sửa thông tin” nếu cần thay đổi.",
    quote.promotion ? "Nhắn “bỏ mã” nếu không muốn dùng mã giảm giá." : "Có mã giảm giá? Nhắn “mã” kèm mã của bạn, hoặc “xem mã” để xem mã đang chạy.",
  ].join("\n");
}

/** Giỏ có món vừa hết: dừng chốt đơn. Trên Telegram kèm nút mở giỏ để bỏ món đó, vì khách có thể chỉ dùng nút hoặc AI đang hết lượt. */
const soldOutInCart = (ctx: FlowContext, notice: string): FlowResult => ({
  patch: { checkout: null },
  replies: [ctx.state.channel === "telegram" ? { kind: "buttons", text: notice, buttons: [EDIT_CART_BUTTON] } : text(notice)],
});

const appliedNote = (code: string) => `Đã áp mã ${code}, bạn kiểm tra lại tổng tiền nhé.`;

/** Chuyển sang bước còn thiếu hoặc gửi bản xem lại theo báo giá mới nhất. */
async function advance(ctx: FlowContext, draft: CheckoutDraft, note?: string): Promise<FlowResult> {
  const prefix = note ? note + "\n" : "";
  if (draft.step === "phone" && !draft.phone) {
    return {
      patch: { checkout: draft },
      replies: [askPhone(ctx, prefix + "Bạn nhắn số điện thoại Việt Nam muốn dùng để nhận đơn nhé.")],
    };
  }
  if (!draft.fulfillment) {
    const next = { ...draft, step: "fulfillment" as const, review: undefined };
    return { patch: { checkout: next }, replies: [ask(prefix + "Bạn muốn nhận món thế nào?", [
      { id: BUTTON.pickup, title: "Nhận tại quán" }, { id: BUTTON.delivery, title: "Giao hàng" },
    ])] };
  }
  const saved = ctx.state.savedContact;
  if (saved && !draft.contactAsked && !draft.customerName && !draft.phone) {
    const address = draft.fulfillment === "delivery" ? saved.address : undefined;
    return {
      patch: { checkout: { ...draft, step: "contact", review: undefined } },
      replies: [ask(`${prefix}Dùng lại thông tin nhận hàng đã lưu?\n${saved.customerName} · ${saved.phone}${address ? `\n${address}` : ""}`, [
        { id: BUTTON.savedContact("use"), title: "Dùng thông tin này" },
        { id: BUTTON.savedContact("new"), title: "Nhập thông tin khác" },
        { id: BUTTON.savedContact("forget"), title: "Xóa thông tin đã lưu" },
      ])],
    };
  }
  if (!draft.customerName) {
    const next = { ...draft, step: "name" as const, review: undefined };
    const profile = validName(ctx.state.profileName);
    return { patch: { checkout: next }, replies: [profile
      ? ask(`${prefix}Tên người nhận: ${profile}\nBấm “Dùng tên này” hoặc nhắn tên khác.`, [{ id: BUTTON.profileName, title: "Dùng tên này" }])
      : ask(prefix + "Bạn cho mình xin tên người nhận nhé.")] };
  }
  if (!draft.phone) {
    // Chỉ số WhatsApp là số điện thoại; chat id Telegram có thể trông giống số Việt Nam nhưng không phải số của khách.
    const phone = ctx.state.channel === "whatsapp" ? vietnamPhoneFromWaId(ctx.state.externalUserId) : null;
    if (phone) return advance(ctx, { ...draft, phone }, note);
    const next = { ...draft, step: "phone" as const, review: undefined };
    return { patch: { checkout: next }, replies: [askPhone(ctx, prefix + "Bạn nhắn số điện thoại Việt Nam để cửa hàng liên hệ khi cần nhé (ví dụ 0901234567).")] };
  }
  if (draft.fulfillment === "delivery" && !draft.address) {
    const next = { ...draft, step: "address" as const, review: undefined };
    return { patch: { checkout: next }, replies: [ask(prefix + "Bạn nhắn địa chỉ giao hàng đầy đủ (số nhà, đường, phường/xã, quận/huyện) nhé.")] };
  }
  let quote: ChannelQuote;
  try {
    quote = await ctx.commerce.quote(ctx.userId, draft.fulfillment, draft.promotionCode);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    // Mã không dùng được: nói lý do của server và báo giá lại không có mã; giỏ và thông tin nhận giữ nguyên.
    // Mã vừa gõ bị từ chối thì bỏ luôn câu "Đã áp mã", nếu không một tin nói cả hai điều trái nhau.
    if (error.code.startsWith("PROMOTION_") && draft.promotionCode) {
      const kept = note === appliedNote(draft.promotionCode) ? "" : prefix;
      return advance(ctx, { ...draft, promotionCode: undefined, review: undefined }, `${kept}Mã ${draft.promotionCode} chưa dùng được: ${error.message}`);
    }
    if (error.code === "EMPTY_CART") return { patch: { checkout: null }, replies: [text("Giỏ hàng đang trống. Bạn chọn món trước rồi chốt đơn nhé.")] };
    // Giỏ có món vừa hết: dừng chốt đơn và nói món nào (lời báo đã nêu món và việc khách cần làm). Không đưa nút
    // "Đặt đơn" cho giỏ này, nếu không khách bấm, bị từ chối rồi lại thấy đúng bước xem lại đó.
    if (error.code === "ITEM_UNAVAILABLE") return soldOutInCart(ctx, error.message);
    // Cửa hàng đóng, tắt hình thức này hoặc chưa đủ tiền tối thiểu: cho chọn lại hình thức nhận.
    return advance(ctx, { ...draft, fulfillment: undefined, address: undefined }, prefix + error.message);
  }
  const previous = draft.step === "review" ? draft.review : undefined;
  // Re-sending the same review must keep its button usable, even after a tap on a previous review.
  const unchanged = previous?.cartId === quote.cartId && previous.cartSignature === quote.cartSignature
    && previous.expectedTotal === quote.total && previous.shopRevision === quote.shopRevision
    && previous.promotionRevision === quote.promotion?.revision;
  const review = unchanged ? previous
    : { token: randomUUID(), cartId: quote.cartId, cartSignature: quote.cartSignature, expectedTotal: quote.total, shopRevision: quote.shopRevision,
      ...(quote.promotion ? { promotionRevision: quote.promotion.revision } : {}) };
  const next: CheckoutDraft = { ...draft, step: "review", review };
  return {
    ...(unchanged ? {} : { patch: { checkout: next } }),
    replies: [ask(prefix + reviewText(next, quote), [
      { id: BUTTON.order(review.token), title: "Đặt đơn" },
      { id: BUTTON.reviewEdit(review.token, "menu"), title: "Sửa thông tin" },
    ])],
  };
}

async function pendingCartChange(ctx: FlowContext): Promise<FlowResult | null> {
  const pending = await ctx.commerce.pendingConfirmation(ctx.userId);
  if (!pending) return null;
  return { replies: [proposalMessage("Bạn còn một đề xuất đổi giỏ đang chờ. Hãy xác nhận hoặc bỏ qua trước khi chốt đơn nhé.", pending)] };
}

export async function startCheckout(ctx: FlowContext): Promise<FlowResult> {
  if (!ctx.commerce.orderingEnabled())
    return { replies: [text(`Hiện cửa hàng chưa nhận đặt đơn qua ${appName(ctx.state)}. Bạn có thể tiếp tục hỏi món nhé.`)] };
  const pending = await pendingCartChange(ctx);
  if (pending) return pending;
  if (!(await ctx.commerce.cart(ctx.userId))) return { replies: [text("Giỏ hàng đang trống. Bạn chọn món trước rồi chốt đơn nhé.")] };
  // Báo món vừa hết ngay khi khách bấm "Chốt đơn", trước khi hỏi hình thức nhận, tên, số điện thoại.
  const soldOut = await ctx.commerce.soldOut?.(ctx.userId);
  if (soldOut) return soldOutInCart(ctx, soldOut);
  const now = (ctx.now ?? (() => new Date()))();
  return advance(ctx, activeCheckout(ctx.state, now) ?? { step: "fulfillment", startedAt: now.toISOString() });
}

/** Khách bấm "Lưu cho lần sau": lưu đúng thông tin của đơn trong lời mời đó, đọc lại từ đơn của chính khách. */
export async function saveContact(ctx: FlowContext, orderId: string): Promise<FlowResult> {
  const contact = await ctx.commerce.browse?.orderContact(ctx.userId, orderId);
  if (!contact) return { replies: [text("Không còn thông tin nhận hàng của đơn này để lưu.")] };
  const saved = ctx.state.savedContact;
  // Đơn nhận tại quán không có địa chỉ: chỉ giữ địa chỉ đã lưu khi vẫn là người đó, không ghép với tên hay số khác.
  const samePerson = saved?.customerName === contact.customerName && saved?.phone === contact.phone;
  const address = contact.address ?? (samePerson ? saved?.address : undefined);
  const savedAt = (ctx.now ?? (() => new Date()))().toISOString();
  return {
    patch: { savedContact: { customerName: contact.customerName, phone: contact.phone, ...(address ? { address } : {}), savedAt } },
    replies: [text(`Đã lưu thông tin nhận hàng của đơn ${orderCode(orderId)}. Lần sau bạn bấm “Dùng thông tin này” khi chốt đơn; ở bước đó cũng có nút xóa.`)],
  };
}

/** Khách trả lời câu hỏi về thông tin nhận hàng đã lưu. */
export async function chooseSavedContact(ctx: FlowContext, choice: SavedContactChoice): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  const saved = ctx.state.savedContact;
  if (draft.step !== "contact" || !saved) return advance(ctx, draft);
  const next: CheckoutDraft = { ...draft, contactAsked: true };
  if (choice === "use")
    return advance(ctx, { ...next, customerName: saved.customerName, phone: saved.phone, ...(draft.fulfillment === "delivery" && saved.address ? { address: saved.address } : {}) });
  if (choice === "new") return advance(ctx, next);
  const result = await advance(ctx, next, "Đã xóa thông tin nhận hàng đã lưu.");
  return { ...result, patch: { ...result.patch, savedContact: undefined } };
}

/** Số khách chia sẻ bằng nút của Telegram (`undefined`: danh thiếp của người khác). Ngoài bước hỏi số thì không giữ lại. */
export async function shareContact(ctx: FlowContext, phone: string | undefined): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (draft?.step !== "phone")
    return { replies: [{ kind: "text", text: "Mình chỉ cần số điện thoại ở bước chốt đơn, nên không lưu số bạn vừa gửi.", removeKeyboard: true }] };
  if (!phone) return advance(ctx, draft, "Mình chỉ nhận số của chính bạn qua nút này. Muốn dùng số khác thì bạn gõ số giúp mình nhé.");
  const digits = phone.replace(/\D/g, "");
  const local = validPhone(vietnamPhoneFromWaId(digits) ?? digits);
  if (!local) return advance(ctx, draft, "Số này không phải số Việt Nam nên cửa hàng chưa dùng được.");
  const result = await advance(ctx, { ...draft, phone: local });
  return { ...result, replies: [...phoneReceived(ctx, local), ...result.replies] };
}

/** Vị trí khách gửi (Telegram). Ngoài bước chọn quán thì không dùng và không giữ lại. */
export async function shareLocation(ctx: FlowContext, point: GeoPoint): Promise<FlowResult> {
  void point;
  return { replies: [{ kind: "text", text: "Mình chỉ cần vị trí ở bước chọn quán, nên không dùng và không lưu vị trí bạn vừa gửi.", removeKeyboard: true }] };
}

/** Nút của bước chốt đơn khi không có bản nháp còn hạn: mời bắt đầu lại. */
const restart = (): FlowResult => ({ patch: { checkout: null }, replies: [withCheckoutButton("Phiên chốt đơn đã hết hạn hoặc đã thay đổi. Bấm “Chốt đơn” để bắt đầu lại nhé.")] });

export async function chooseFulfillment(ctx: FlowContext, fulfillment: "pickup" | "delivery"): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  if (draft.step !== "fulfillment")
    return advance(ctx, draft, "Bạn đã chọn cách nhận món. Muốn đổi, hãy bấm “Huỷ chốt đơn” rồi chọn lại.");
  return advance(ctx, { ...draft, fulfillment, ...(fulfillment === "pickup" ? { address: undefined } : {}) });
}

export async function useProfileName(ctx: FlowContext): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  const name = validName(ctx.state.profileName);
  if (!draft || draft.step !== "name" || !name) return draft ? advance(ctx, draft) : restart();
  return advance(ctx, { ...draft, customerName: name });
}

const EDITABLE_FIELD = { name: "customerName", phone: "phone", address: "address", fulfillment: "fulfillment" } as const;

/** Các lựa chọn sửa chỉ áp dụng cho bản xem lại hiện tại của người gửi. */
export async function editCheckoutReview(ctx: FlowContext, token: string, choice: ReviewChoice): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  if (draft.step !== "review" || draft.review?.token !== token)
    return advance(ctx, draft, "Lựa chọn này thuộc bản xem lại cũ. Mình gửi lại bước chốt đơn hiện tại nhé.");
  if (choice === "back") return advance(ctx, draft);
  if (choice === "menu") {
    const row = (field: ReviewChoice, title: string) => ({ id: BUTTON.reviewEdit(token, field), title });
    return { replies: [{
      kind: "list",
      text: "Bạn muốn sửa mục nào? Các thông tin còn lại và giỏ hàng được giữ lại.",
      buttonLabel: "Chọn thông tin",
      rows: [
        row("name", "Đổi tên người nhận"),
        row("phone", "Đổi số điện thoại"),
        ...(draft.fulfillment === "delivery" ? [row("address", "Đổi địa chỉ giao")] : []),
        row("fulfillment", "Đổi cách nhận"),
        row("back", "Quay lại xem đơn"),
      ],
    }] };
  }
  if (choice === "address" && draft.fulfillment !== "delivery")
    return advance(ctx, draft, "Đơn nhận tại quán không cần địa chỉ giao hàng.");
  return advance(ctx, { ...draft, [EDITABLE_FIELD[choice]]: undefined, review: undefined, step: choice });
}

/**
 * Tin chữ trong lúc chốt đơn: chỉ các bước tên, số điện thoại, địa chỉ nhận chữ. Bước khác trả null để
 * tin đi tới agent như bình thường (khách vẫn sửa giỏ được; giỏ đổi thì nút "Đặt đơn" cũ bị từ chối).
 */
export async function checkoutText(ctx: FlowContext, value: string): Promise<FlowResult | null> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  // Gõ "huỷ chốt đơn" (hoặc bấm phím này trên bàn phím chia sẻ số) có tác dụng như nút, không thành tên người nhận.
  if (normalizeVietnamese(value) === normalizeVietnamese(CANCEL_CHECKOUT_BUTTON.title) && (draft || ctx.state.channel === "telegram"))
    return cancelCheckout(ctx.state.channel, true);
  if (!draft) return null;
  // "mã KFC20" khi đang được hỏi tên/số điện thoại/địa chỉ là mã giảm giá, không phải câu trả lời cho bước đó.
  const earlyCode = draft.step !== "review" ? promotionCodeMention(value) : null;
  if (earlyCode) return advance(ctx, { ...draft, promotionCode: earlyCode }, `Mình ghi nhận mã ${earlyCode}, sẽ kiểm ở bước xem lại đơn.`);
  // Hỏi có mã nào: trả lời rồi hỏi lại đúng bước đang dở, không lưu câu hỏi thành tên hay địa chỉ.
  if (ctx.commerce.runningPromotions && asksAboutPromotions(value))
    return advance(ctx, draft, promotionListText(await ctx.commerce.runningPromotions(), "checkout"));
  if (draft.step === "name") {
    const name = validName(value);
    return name ? advance(ctx, { ...draft, customerName: name }) : advance(ctx, draft, "Tên cần từ 2 đến 100 ký tự và có chữ cái.");
  }
  if (draft.step === "phone") {
    const phone = validPhone(value);
    if (!phone) return advance(ctx, draft, "Số điện thoại Việt Nam chưa hợp lệ (10 số, bắt đầu bằng 0 hoặc +84).");
    const result = await advance(ctx, { ...draft, phone });
    return { ...result, replies: [...phoneReceived(ctx, phone), ...result.replies] };
  }
  if (draft.step === "address") {
    const address = validAddress(value);
    return address ? advance(ctx, { ...draft, address }) : advance(ctx, draft, "Địa chỉ cần từ 10 đến 300 ký tự.");
  }
  if (draft.step === "review") {
    // B4: mã giảm giá nhập ở bước xem lại; server kiểm mã khi báo giá lại và khi đặt đơn.
    if (removePromotionMention(value))
      return draft.promotionCode
        ? advance(ctx, { ...draft, promotionCode: undefined, review: undefined }, "Đã bỏ mã giảm giá.")
        : advance(ctx, draft, "Đơn này chưa áp mã giảm giá nào.");
    const code = promotionCodeMention(value, { bare: true });
    if (code) return advance(ctx, { ...draft, promotionCode: code, review: undefined }, appliedNote(code));
  }
  return null;
}

export function cancelCheckout(channel?: ConversationState["channel"], typed = false): FlowResult {
  const done = "Đã huỷ bước chốt đơn.", next = "Giỏ hàng vẫn giữ nguyên; bạn có thể hỏi thêm món hoặc chốt đơn lại.";
  // Trên Telegram, gõ chữ có thể đến từ bàn phím chia sẻ số: gỡ bàn phím đó bằng một tin riêng.
  const replies: OutboundMessage[] = channel === "telegram" && typed
    ? [{ kind: "text", text: done, removeKeyboard: true }, withCheckoutButton(next, channel)]
    : [withCheckoutButton(`${done} ${next}`, channel)];
  return { patch: { checkout: null }, replies };
}

/** Telegram: mời lưu thông tin nhận hàng khi khác bản đã lưu. Khách không bấm thì không lưu gì. */
function offerToSave(ctx: FlowContext, draft: CheckoutDraft, orderId: string): OutboundMessage[] {
  if (ctx.state.channel !== "telegram" || !fitsButtonId(BUTTON.saveContact(orderId))) return [];
  const saved = ctx.state.savedContact;
  const same = saved?.customerName === draft.customerName && saved?.phone === draft.phone
    && (draft.fulfillment === "pickup" || saved?.address === draft.address);
  if (same) return [];
  return [{
    kind: "buttons",
    text: `Lưu tên, số điện thoại${draft.fulfillment === "delivery" ? " và địa chỉ" : ""} cho lần đặt sau? Thông tin được giữ tối đa 90 ngày kể từ tin nhắn cuối của bạn, và xóa được bất cứ lúc nào.`,
    buttons: [{ id: BUTTON.saveContact(orderId), title: "Lưu cho lần sau" }],
  }];
}

/** Đặt đơn bằng đúng khoá của lần xem lại gần nhất. Bấm lại nút của đơn đã đặt không tạo đơn mới. */
export async function placeOrder(ctx: FlowContext, token: string): Promise<FlowResult> {
  const last = ctx.state.lastOrder;
  // An exact retry returns its receipt. A new order must wait for any newer cart proposal.
  const pending = last?.token === token ? null : await pendingCartChange(ctx);
  if (pending) return pending;
  if (last?.token === token)
    return { replies: [text(`Đơn ${orderCode(last.orderId)} đã được đặt rồi (tổng ${money(last.total)}), bạn không cần bấm lại nhé.`)] };
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  if (draft.step !== "review" || draft.review?.token !== token)
    return advance(ctx, draft, "Nút này thuộc bản xem lại cũ, mình gửi lại bước chốt đơn hiện tại:");
  if (!ctx.commerce.orderingEnabled())
    return { patch: { checkout: null }, replies: [text(`Hiện cửa hàng chưa nhận đặt đơn qua ${appName(ctx.state)}.`)] };
  try {
    const order = await ctx.commerce.placeOrder(ctx.userId, {
      cartId: draft.review.cartId, cartSignature: draft.review.cartSignature,
      customerName: draft.customerName!, phone: draft.phone!, fulfillment: draft.fulfillment!,
      address: draft.fulfillment === "delivery" ? draft.address ?? "" : "",
      idempotencyKey: token, expectedTotal: draft.review.expectedTotal, shopRevision: draft.review.shopRevision,
      ...(draft.promotionCode && draft.review.promotionRevision
        ? { promotionCode: draft.promotionCode, promotionRevision: draft.review.promotionRevision } : {}),
    });
    const placedAt = (ctx.now ?? (() => new Date()))().toISOString();
    return {
      patch: { checkout: null, lastOrder: { token, orderId: order.orderId, total: order.total, placedAt } },
      replies: [
        text(`Đặt đơn thành công. Mã đơn ${orderCode(order.orderId)}, tổng ${money(order.total)}. Cửa hàng đã nhận đơn; mình sẽ nhắn khi đơn được chuẩn bị nhé.`),
        ...offerToSave(ctx, draft, order.orderId),
      ],
    };
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    // Giỏ, giá, món hoặc điều kiện cửa hàng đã đổi: cho khách xem lại với số liệu mới, không đặt theo số liệu cũ.
    if (["CART_CHANGED", "PRICE_CHANGED", "ITEM_UNAVAILABLE", "SHOP_CHANGED", "SHOP_CLOSED", "MINIMUM_ORDER", "EMPTY_CART",
      "PROMOTION_CHANGED", "PROMOTION_UNAVAILABLE", "PROMOTION_MINIMUM"].includes(error.code))
      return advance(ctx, { ...draft, review: undefined }, error.message);
    return { replies: [text(error.message)] };
  }
}
