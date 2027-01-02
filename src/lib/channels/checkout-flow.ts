import { createHash, randomUUID } from "node:crypto";
import { checkoutCancelIntent } from "@/lib/agent/order-cancel-request";
import { writtenNumber } from "@/lib/agent/providers/mock-message";
import { DomainError } from "@/lib/domain-error";
import { accepts, type GeoPoint } from "@/lib/store-distance";
import { buttonGrid } from "./button-grid";
import { gateKeyword } from "./compliance-gate";
import { proposalMessage } from "./messages";
import type { ChannelCommercePort, ChannelQuote } from "./commerce";
import { BUTTON, CANCEL_CHECKOUT_BUTTON, DEMO_PRICE_NOTE, EDIT_CART_BUTTON, fitsButtonId, money, withCheckoutButton } from "./messages";
import type { CheckoutDraft, ConversationState, OutboundMessage } from "./types";
import { activeStores, areaKey, areaList, askStore, asksToShareLocation, BY_AREA, decideStore, LOCATION_CONSENT_VERSION, matchesStorePrompt, nearestList, SHARE_LOCATION, storeListPrompt } from "./store-step";
import { notAName } from "./receiver-name";
import { vietnamPhoneFromWaId } from "./whatsapp/identity";
import type { ButtonAction, ReviewChoice, SavedContactChoice, StoreAction } from "./messages";
import { normalizeVietnamese } from "@/lib/menu-search";
import { REDACTED } from "@/lib/privacy";
import { asksAboutPromotions, parsePromotionRemoval, promotionCodeMention } from "@/lib/promotions/promotion-mention";
import { promotionListText } from "@/lib/promotions/promotion-list";
import { asksAboutStores, storeAnswer } from "@/lib/store-question";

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
  /** Sự kiện tuân thủ cần ghi cùng lượt này. */
  event?: { type: "LOCATION_CONSENT"; detail: string };
}

const text = (value: string): OutboundMessage => ({ kind: "text", text: value });
/** Tên ứng dụng chat của khách trong câu trả lời (khách cũ không có `channel` là khách WhatsApp). */
const appName = (state: Pick<ConversationState, "channel">) => (state.channel === "telegram" ? "Telegram" : "WhatsApp");
const ask = (value: string, extra: { id: string; title: string }[] = []): OutboundMessage =>
  ({ kind: "buttons", text: value, buttons: [...extra, CANCEL_CHECKOUT_BUTTON] });

const askProfile = (prefix: string, name: string, token: string) =>
  ask(`${prefix}Tên người nhận: ${name}\nBấm “Dùng tên này” hoặc nhắn tên khác.`,
    [{ id: `${BUTTON.profileName}:${token}`, title: "Dùng tên này" }]);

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

/** Gắn mã sau khi chọn bước tiếp theo, kể cả ở danh sách quán và câu hỏi làm rõ. */
export function bindCheckoutCancel(state: ConversationState, result: FlowResult): FlowResult {
  const draft = result.patch && "checkout" in result.patch ? result.patch.checkout : state.checkout;
  if (!draft || !result.replies.some((reply) => reply.kind === "buttons" && reply.buttons.some((b) => b.id === BUTTON.cancelCheckout)))
    return result;
  const cancelToken = draft.cancelToken ?? randomUUID();
  return {
    ...result,
    // Bổ sung mã cho bản nháp cũ ngay trong lần ghi của bước này, giữ nguyên thời điểm bắt đầu.
    patch: draft.cancelToken ? result.patch : { ...result.patch, checkout: { ...draft, cancelToken } },
    replies: result.replies.map((reply) => reply.kind !== "buttons" ? reply : {
      ...reply,
      buttons: reply.buttons.map((b) => b.id === BUTTON.cancelCheckout ? { ...b, id: `${b.id}:${cancelToken}` } : b),
    }),
  };
}

const validName = (value: string | undefined) => {
  const name = value?.replace(/\s+/g, " ").trim() ?? "";
  return name.length >= 2 && name.length <= 100 && /\p{L}/u.test(name) ? name : null;
};
// Đối chiếu đúng tên đã hiển thị mà không lưu thêm bản sao tên hay đưa tên vào mã nút.
const nameHash = (token: string, name: string) => createHash("sha256").update(token).update(name).digest("hex");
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
    ...(quote.store && draft.fulfillment === "delivery" ? [`Quán giao: ${quote.store.name}`] : []),
    draft.fulfillment === "delivery" ? `Giao tới: ${draft.address}` : quote.store ? `Nhận tại: ${quote.store.name}, ${quote.store.address}` : "Nhận tại quán",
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

/** Gỡ bàn phím gửi vị trí: Telegram chỉ gỡ bằng một tin mới, nên tin này đi trước câu trả lời. */
const closeLocationKeyboard = (value: string): OutboundMessage => ({ kind: "text", text: value, removeKeyboard: true });

/** Chuyển sang bước còn thiếu; rời bước chọn quán thì gỡ bàn phím gửi vị trí nếu nó còn trên màn hình. */
async function advance(ctx: FlowContext, { locationKeyboard, ...draft }: CheckoutDraft, note?: string): Promise<FlowResult> {
  // Mỗi lần hỏi lại có mã mới, cả khi vẫn ở cùng một bước.
  const result = await nextStep(ctx, { ...draft, profileOffer: undefined, storePromptKey: undefined }, note);
  if (!locationKeyboard || result.patch?.checkout?.locationKeyboard) return result;
  return { ...result, replies: [closeLocationKeyboard("Đã đóng bước gửi vị trí."), ...result.replies] };
}

/** Cửa hàng từ chối báo giá: nói lý do và đưa khách về đúng bước có thể sửa. */
function quoteRefused(ctx: FlowContext, draft: CheckoutDraft, error: unknown, note?: string): FlowResult | Promise<FlowResult> {
  if (!(error instanceof DomainError)) throw error;
  const prefix = note ? note + "\n" : "";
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
  // Quán vừa đóng hoặc bị ẩn: chỉ hỏi lại quán.
  if (error.code === "STORE_UNAVAILABLE") return advance(ctx, { ...draft, storeId: undefined, review: undefined }, prefix + error.message);
  // Cửa hàng đóng, tắt hình thức này hoặc chưa đủ tiền tối thiểu: cho chọn lại hình thức nhận.
  return advance(ctx, { ...draft, fulfillment: undefined, address: undefined }, prefix + error.message);
}

/** Hỏi bước còn thiếu hoặc gửi bản xem lại theo báo giá mới nhất. */
async function nextStep(ctx: FlowContext, draft: CheckoutDraft, note?: string): Promise<FlowResult> {
  let prefix = note ? note + "\n" : "";
  if (draft.step === "phone" && !draft.phone) {
    return {
      patch: { checkout: draft },
      replies: [askPhone(ctx, prefix + "Bạn nhắn số điện thoại Việt Nam muốn dùng để nhận đơn nhé.")],
    };
  }
  if (!draft.fulfillment) {
    const token = randomUUID();
    const next: CheckoutDraft = { ...draft, step: "fulfillment", fulfillmentToken: token, review: undefined };
    return { patch: { checkout: next }, replies: [ask(prefix + "Bạn muốn nhận món thế nào?", [
      { id: `${BUTTON.pickup}:${token}`, title: "Nhận tại quán" },
      { id: `${BUTTON.delivery}:${token}`, title: "Giao hàng" },
    ])] };
  }
  const { fulfillment } = draft;
  const saved = !draft.contactAsked && !draft.customerName && !draft.phone ? ctx.state.savedContact : undefined;
  const decision = await decideStore(ctx, { ...draft, fulfillment }, saved?.storeId);
  if (decision.kind === "no_method") return advance(ctx, { ...draft, fulfillment: undefined, address: undefined }, prefix + decision.message);
  if (decision.kind === "all_closed") return { patch: { checkout: null }, replies: [withCheckoutButton(prefix + decision.message, ctx.state.channel)] };
  if (decision.kind === "ask") {
    // Cửa hàng chung đang đóng, chưa đủ tiền hay có món hết thì báo ngay, không xin vị trí của khách rồi mới từ chối.
    try {
      await ctx.commerce.quote(ctx.userId, fulfillment);
    } catch (error) {
      return quoteRefused(ctx, draft, error, note);
    }
    const next: CheckoutDraft = { ...draft, step: "store", storeId: undefined, review: undefined, locationKeyboard: true };
    return { patch: { checkout: next }, replies: [askStore(fulfillment, [note, decision.note].filter(Boolean).join("\n"))] };
  }
  const store = decision.kind === "store" ? decision.store : undefined;
  if (decision.kind === "store" && decision.note) prefix += decision.note + "\n";
  draft = { ...draft, storeId: store?.id };
  if (saved) {
    // Khách có thể lưu từ một đơn khác trong khi câu hỏi này còn trên màn hình.
    const contactOffer = { token: randomUUID(), revision: saved.revision ?? saved.savedAt };
    const address = fulfillment === "delivery" ? saved.address : undefined;
    const place = store ? `\n${fulfillment === "delivery" ? "Quán giao" : "Nhận tại"}: ${store.name}` : "";
    return {
      patch: { checkout: { ...draft, step: "contact", contactOffer, review: undefined } },
      replies: [ask(`${prefix}Dùng lại thông tin nhận hàng đã lưu?\n${saved.customerName} · ${saved.phone}${address ? `\n${address}` : ""}${place}`, [
        { id: BUTTON.savedContact("use", contactOffer.token), title: "Dùng thông tin này" },
        { id: BUTTON.savedContact("new", contactOffer.token), title: "Nhập thông tin khác" },
        { id: BUTTON.savedContact("forget", contactOffer.token), title: "Xóa thông tin đã lưu" },
      ])],
    };
  }
  if (!draft.customerName) {
    const profile = validName(ctx.state.profileName);
    const token = randomUUID();
    const next: CheckoutDraft = { ...draft, step: "name", review: undefined,
      profileOffer: { token, ...(profile ? { nameHash: nameHash(token, profile) } : {}) } };
    return { patch: { checkout: next }, replies: [profile ? askProfile(prefix, profile, token) : ask(prefix + "Bạn cho mình xin tên người nhận nhé.")] };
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
    quote = await ctx.commerce.quote(ctx.userId, fulfillment, draft.promotionCode, draft.storeId);
  } catch (error) {
    return quoteRefused(ctx, draft, error, note);
  }
  const previous = draft.step === "review" ? draft.review : undefined;
  // Re-sending the same review must keep its button usable, even after a tap on a previous review.
  const unchanged = previous?.cartId === quote.cartId && previous.cartSignature === quote.cartSignature
    && previous.expectedTotal === quote.total && previous.shopRevision === quote.shopRevision
    && previous.promotionRevision === quote.promotion?.revision && previous.storeRevision === quote.store?.revision;
  const review = unchanged ? previous
    : { token: randomUUID(), cartId: quote.cartId, cartSignature: quote.cartSignature, expectedTotal: quote.total, shopRevision: quote.shopRevision,
      ...(quote.promotion ? { promotionRevision: quote.promotion.revision } : {}), ...(quote.store ? { storeRevision: quote.store.revision } : {}) };
  const next: CheckoutDraft = { ...draft, step: "review", review };
  const order = { id: BUTTON.order(review.token), title: "Đặt đơn" }, edit = { id: BUTTON.reviewEdit(review.token, "menu"), title: "Sửa thông tin" };
  const body = prefix + reviewText(next, quote);
  return {
    ...(unchanged ? {} : { patch: { checkout: next } }),
    replies: [decision.kind === "store" && decision.several
      ? buttonGrid(body, [[order, { id: BUTTON.reviewEdit(review.token, "store"), title: "Đổi quán" }], [edit, CANCEL_CHECKOUT_BUTTON]])
      : ask(body, [order, edit])],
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
  const storeId = contact.storeId ?? (samePerson ? saved?.storeId : undefined);
  const savedAt = (ctx.now ?? (() => new Date()))().toISOString();
  return {
    patch: { savedContact: { customerName: contact.customerName, phone: contact.phone, ...(address ? { address } : {}), ...(storeId ? { storeId } : {}), savedAt, revision: randomUUID() } },
    replies: [text(`Đã lưu thông tin nhận hàng của đơn ${orderCode(orderId)}. Lần sau bạn bấm “Dùng thông tin này” khi chốt đơn; ở bước đó cũng có nút xóa.`)],
  };
}

export function staleCheckoutChoice(state: ConversationState, now: Date, note?: string): FlowResult {
  if (!activeCheckout(state, now)) return { replies: [withCheckoutButton("Phiên chốt đơn đã hết hạn hoặc đã thay đổi. Bấm “Chốt đơn” để bắt đầu lại nhé.", state.channel)] };
  return { replies: [{
    kind: "buttons",
    text: note ?? "Nút này đã cũ. Mình chưa thay đổi thông tin nhận hàng. Bạn xem lại bước hiện tại nhé.",
    buttons: [{ id: BUTTON.checkout, title: "Tiếp tục chốt đơn" }],
  }] };
}

/** Chỉ dùng, bỏ qua hoặc xoá đúng thông tin đã hiện ở câu hỏi của bản nháp này. */
export async function chooseSavedContact(ctx: FlowContext, choice: SavedContactChoice, token?: string): Promise<FlowResult> {
  const now = ctx.now?.() ?? new Date();
  const draft = activeCheckout(ctx.state, now);
  const saved = ctx.state.savedContact;
  if (draft?.step !== "contact" || !saved || !token || draft.contactOffer?.token !== token ||
      draft.contactOffer.revision !== (saved.revision ?? saved.savedAt))
    return staleCheckoutChoice(ctx.state, now);
  const next: CheckoutDraft = { ...draft, contactAsked: true, contactOffer: undefined };
  if (choice === "use")
    return advance(ctx, { ...next, customerName: saved.customerName, phone: saved.phone, ...(draft.fulfillment === "delivery" && saved.address ? { address: saved.address } : {}) });
  // Quán đang dùng là quán đã lưu thì hỏi lại cả quán; quán khách vừa tự chọn cho đơn này thì giữ.
  const fresh: CheckoutDraft = { ...next, storeId: draft.storeId === saved.storeId ? undefined : draft.storeId };
  if (choice === "new") return advance(ctx, fresh);
  const result = await advance(ctx, fresh, "Đã xóa thông tin nhận hàng đã lưu.");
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

/** Nút hay chữ của bước chọn quán khi đơn đang ở bước khác: giữ nguyên quán, nói cách đổi. */
const notChoosing = (ctx: FlowContext, draft: CheckoutDraft) =>
  advance(ctx, draft, draft.storeId ? "Đơn này đã có quán. Muốn đổi, bạn bấm “Đổi quán” ở bước xem lại đơn nhé." : undefined);

/** Nút cũ không được tính lại báo giá hay tự chọn quán cho bản nháp khác. */
export async function chooseStorePrompt(ctx: FlowContext, action: StoreAction): Promise<FlowResult> {
  const now = ctx.now?.() ?? new Date();
  const draft = activeCheckout(ctx.state, now);
  if (draft && matchesStorePrompt(draft, action)) {
    if (action.kind === "store") return chooseStore(ctx, action.id);
    return browseStores(ctx, action.page, action.kind === "storeArea" ? action.key : undefined);
  }
  // Khi khách đã chọn quán, nhắc lại đúng tên đang hỏi mà không cấp nút mới.
  if (draft?.step === "name" && draft.storeId && draft.profileOffer) {
    const name = validName(ctx.state.profileName);
    const { token, nameHash: offered } = draft.profileOffer;
    if (name && nameHash(token, name) === offered)
      return { replies: [askProfile("Đơn này đã có quán. Muốn đổi, bạn bấm “Đổi quán” ở bước xem lại đơn nhé.\n", name, token)] };
  }
  const stale = staleCheckoutChoice(ctx.state, now);
  if (!draft?.locationKeyboard) return stale;
  return {
    patch: { checkout: { ...draft, locationKeyboard: undefined } },
    replies: [closeLocationKeyboard("Đã ẩn bàn phím gửi vị trí."), ...stale.replies],
  };
}

/** Khách chọn quán bằng tên hoặc nút đã kiểm tra. */
async function chooseStore(ctx: FlowContext, id: string): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  const { fulfillment, locationKeyboard, ...rest } = draft;
  if (draft.step !== "store" || !fulfillment) return notChoosing(ctx, draft);
  const view = (await activeStores(ctx)).find(({ store }) => store.id === id);
  // Quán vừa đóng, bị ẩn hoặc tắt hình thức này: bước chọn quán nói lý do và hỏi lại.
  if (!view || !accepts(view, fulfillment)) return advance(ctx, { ...draft, storeId: id });
  const chosen = `Đã chọn ${view.store.name}.`;
  const result = await advance(ctx, { ...rest, fulfillment, storeId: id }, locationKeyboard ? undefined : chosen);
  return locationKeyboard ? { ...result, replies: [closeLocationKeyboard(chosen), ...result.replies] } : result;
}

/** Khách xem quán theo khu vực; `key` là khu vực đã chọn. */
async function browseStores(ctx: FlowContext, page: number, key?: string): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  const { fulfillment, locationKeyboard, ...rest } = draft;
  if (draft.step !== "store" || !fulfillment) return notChoosing(ctx, draft);
  // Mọi quán vừa đóng, hoặc chỉ còn một quán: không còn gì để chọn, đi tiếp như khi vào bước này.
  if ((await decideStore(ctx, { ...draft, fulfillment })).kind !== "ask") return advance(ctx, draft);
  const list = areaList(await activeStores(ctx), fulfillment, page, key);
  const before = locationKeyboard ? [closeLocationKeyboard("Bạn chọn quán theo khu vực nhé.")] : [];
  return storeListPrompt({ ...rest, fulfillment }, list, ...before);
}

/**
 * Vị trí khách gửi (Telegram): tính khoảng cách một lần rồi bỏ. `point` không được đi vào `patch`, `event` hay log (R-STORE-04).
 * Ngoài bước chọn quán thì không dùng; đang chốt đơn thì hỏi lại bước đang dở.
 */
export async function shareLocation(ctx: FlowContext, point: GeoPoint): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (draft?.step !== "store" || !draft.fulfillment) {
    const unused = closeLocationKeyboard("Mình chỉ cần vị trí ở bước chọn quán, nên không dùng và không lưu vị trí bạn vừa gửi.");
    const current = draft ? await advance(ctx, draft) : undefined;
    return { ...current, replies: [unused, ...(current?.replies ?? [])] };
  }
  const { fulfillment } = draft, checkout: CheckoutDraft = { ...draft, locationKeyboard: undefined };
  const received = closeLocationKeyboard("Đã nhận vị trí. Mình tính xong khoảng cách và không giữ lại.");
  const event = { type: "LOCATION_CONSENT" as const, detail: LOCATION_CONSENT_VERSION };
  // Mọi quán vừa đóng, hoặc chỉ còn một quán: không còn gì để chọn, đi tiếp như khi vào bước này.
  if ((await decideStore(ctx, { ...draft, fulfillment })).kind !== "ask") {
    const next = await advance(ctx, checkout);
    return { ...next, event, replies: [received, ...next.replies] };
  }
  const list = nearestList(await activeStores(ctx), point, fulfillment);
  return { ...storeListPrompt(checkout, list, received), event };
}

/** Nút của bước chốt đơn khi không có bản nháp còn hạn: mời bắt đầu lại. */
const restart = (): FlowResult => ({ patch: { checkout: null }, replies: [withCheckoutButton("Phiên chốt đơn đã hết hạn hoặc đã thay đổi. Bấm “Chốt đơn” để bắt đầu lại nhé.")] });

/** Chỉ chuyển bước theo nút mà máy chủ đã gửi cho chính câu hỏi hiện tại. */
export async function chooseCheckoutPrompt(
  ctx: FlowContext,
  action: Extract<ButtonAction, { kind: "fulfillment" | "profileName" | "nameDung" }>,
): Promise<FlowResult> {
  const now = ctx.now?.() ?? new Date();
  const draft = activeCheckout(ctx.state, now);
  if (!draft || !action.token) return staleCheckoutChoice(ctx.state, now);
  if (action.kind === "fulfillment") {
    if (draft.fulfillmentToken !== action.token) return staleCheckoutChoice(ctx.state, now);
    if (draft.step === "fulfillment") return chooseFulfillment(ctx, action.value);
    // Chỉ nhắc lại báo giá còn nguyên của chính nháp này. Không cấp mã đặt đơn mới.
    if (draft.step === "review") {
      const review = await advance(ctx, draft, "Bạn đã chọn cách nhận món. Muốn đổi, hãy bấm “Sửa thông tin”.");
      if (!review.patch) return review;
    }
    return staleCheckoutChoice(ctx.state, now);
  }
  if (draft.step !== "name" || draft.profileOffer?.token !== action.token)
    return staleCheckoutChoice(ctx.state, now);
  if (action.kind === "nameDung") return advance(ctx, { ...draft, customerName: "Dung" });
  const name = validName(ctx.state.profileName);
  if (!name || nameHash(action.token, name) !== draft.profileOffer.nameHash)
    return advance(ctx, draft, "Tên hồ sơ đã thay đổi. Bạn kiểm tra lại tên người nhận nhé.");
  return acceptProfileName(ctx);
}

export async function chooseFulfillment(ctx: FlowContext, fulfillment: "pickup" | "delivery"): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  if (draft.step !== "fulfillment")
    return advance(ctx, draft, "Bạn đã chọn cách nhận món. Muốn đổi, hãy bấm “Huỷ chốt đơn” rồi chọn lại.");
  return advance(ctx, { ...draft, fulfillment, ...(fulfillment === "pickup" ? { address: undefined } : {}) });
}

// Giữ tên export cũ cho những nơi gọi trực tiếp bước nhận tên.
export { acceptProfileName as useProfileName };

async function acceptProfileName(ctx: FlowContext): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  const name = validName(ctx.state.profileName);
  if (!draft || draft.step !== "name" || !name) return draft ? advance(ctx, draft) : restart();
  return advance(ctx, { ...draft, customerName: name });
}

const EDITABLE_FIELD = { name: "customerName", phone: "phone", address: "address", fulfillment: "fulfillment", store: "storeId" } as const;

/** Nút của bản xem lại cũ chỉ nhắc khách, không thay mã của câu hỏi đang hiện. */
async function staleReview(ctx: FlowContext, draft: CheckoutDraft, note: string): Promise<FlowResult> {
  if (draft.step === "review") {
    // Chỉ hiện lại nút đặt đơn khi báo giá hiện tại vẫn khớp.
    const current = await advance(ctx, draft, note);
    if (!current.patch) return current;
  }
  const hint = draft.step === "phone" ? "Bạn nhắn số điện thoại Việt Nam để nhận đơn nhé." : "Bạn tiếp tục ở bước hiện tại nhé.";
  return staleCheckoutChoice(ctx.state, ctx.now?.() ?? new Date(), `${note} ${hint}`);
}

/** Đối chiếu lại khi ghi, kể cả lúc kho dữ liệu yêu cầu thử lại trên phiên bản mới. */
export function reconcileReview(before: ConversationState, current: ConversationState, result: FlowResult, now: Date): FlowResult {
  const receipt = result.patch?.lastOrder;
  if (receipt) {
    // Máy chủ đã tạo đơn. Luôn trả biên nhận, chỉ dọn đúng nháp đã đặt và giữ biên nhận mới hơn.
    const patch: NonNullable<FlowResult["patch"]> = {};
    if (current.checkout?.step === "review" && current.checkout.review?.token === receipt.token) patch.checkout = null;
    if (current.lastOrder?.token === before.lastOrder?.token) patch.lastOrder = receipt;
    return { ...result, patch };
  }
  if (current.revision !== before.revision || (result.patch?.checkout && !activeCheckout(current, now)))
    return staleCheckoutChoice(current, now);
  return result;
}

function reviewMenu(draft: CheckoutDraft, token: string, note = ""): OutboundMessage {
  const row = (field: ReviewChoice, title: string) => ({ id: BUTTON.reviewEdit(token, field), title });
  return {
    kind: "list",
    text: note + "Bạn muốn sửa mục nào? Các thông tin còn lại và giỏ hàng được giữ lại.",
    buttonLabel: "Chọn thông tin",
    rows: [
      row("name", "Đổi tên người nhận"),
      row("phone", "Đổi số điện thoại"),
      ...(draft.fulfillment === "delivery" ? [row("address", "Đổi địa chỉ giao")] : []),
      row("fulfillment", "Đổi cách nhận"),
      row("back", "Quay lại xem đơn"),
    ],
  };
}

/** Các lựa chọn sửa chỉ áp dụng cho bản xem lại hiện tại của người gửi. */
export async function editCheckoutReview(ctx: FlowContext, token: string, choice: ReviewChoice): Promise<FlowResult> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (!draft) return restart();
  if (draft.step !== "review" || draft.review?.token !== token)
    return staleReview(ctx, draft, "Lựa chọn này thuộc bản xem lại cũ.");
  if (choice === "back") return advance(ctx, draft);
  if (choice === "menu") return { replies: [reviewMenu(draft, token)] };
  if (choice === "address" && draft.fulfillment !== "delivery")
    return advance(ctx, draft, "Đơn nhận tại quán không cần địa chỉ giao hàng.");
  return advance(ctx, { ...draft, [EDITABLE_FIELD[choice]]: undefined, review: undefined, step: choice });
}

/** Gõ đúng tên quán hoặc tên khu vực ở bước chọn quán có tác dụng như bấm nút; chữ khác vẫn đi tới agent. */
async function typedStore(ctx: FlowContext, value: string): Promise<FlowResult | null> {
  const views = await activeStores(ctx), typed = normalizeVietnamese(value);
  const named = views.find(({ store }) => normalizeVietnamese(store.name) === typed);
  if (named) return chooseStore(ctx, named.store.id);
  return views.some(({ store }) => normalizeVietnamese(store.area) === typed) ? browseStores(ctx, 0, areaKey(value)) : null;
}

/** Trả lời về các quán khi khách chưa chốt đơn, kèm nút cho việc làm tiếp theo. */
async function storesOutsideCheckout(ctx: FlowContext, answer: string): Promise<OutboundMessage> {
  const message = `${answer}\nBạn chọn quán ở bước chốt đơn nhé.`;
  return (await ctx.commerce.cart(ctx.userId)) ? withCheckoutButton(message, ctx.state.channel)
    : { kind: "buttons", text: message, buttons: [{ id: BUTTON.nav("menu"), title: "Xem thực đơn" }] };
}

const NAME_LABEL = /^(?:họ (?:và )?tên|tên(?: người nhận)?|ho ten|ten)\s*:\s*/iu;
const PHONE_FIELD = /(?:sđt|sdt|số điện thoại|so dien thoai|điện thoại|phone)\s*:\s*/iu;
const PHONE_LABEL = new RegExp("^" + PHONE_FIELD.source, "iu");
const PHONE_SUFFIX = new RegExp("(?:^|[\\s,;|–-])" + PHONE_FIELD.source + "$", "iu");
// “La Ngà”, “La Khê” là tên đất, nên “la” không dấu chỉ là từ nối khi ngay sau là số nhà.
const ADDRESS_LABEL = /^(?:địa chỉ|dia chi|đc|dc)(?: giao hàng| giao hang)?(?:\s+(?:mới|moi|khác|khac|cụ thể|cu the))?(?:\s+(?:của|cua)\s+(?:mình|minh|tôi|toi|em))?(?:\s*:\s*|\s+(?:là\s+|la\s+(?=\d)))/iu;
const PHONE_IN_LINE = /(?<!\d)(?:0|\+?84)(?:[\s.()-]*\d){9}(?!\d)/;
const STREET = /^(?:so (?:nha )?)?\d+[a-z]?(?: |$)|^(?:duong|hem|ngo|chung cu|toa nha) /;
const LOCALITY = /^(?:phuong|p|quan|q|huyen|xa|tinh|tp|thanh pho|khu pho|ap|thon) /;

const WHOLE_CART = /^(?:xem|kiem tra|(?:xoa|bo|don)(?: (?:toan bo|tat ca|het))?|lam (?:trong|rong)) gio(?: hang)?$/;
const CART_ACTION = /^(?:cho (?:minh|toi|em) |(?:minh|toi|em) muon )?(?:them|bot|giam|tang|doi|bo|xoa)(?: |$)/;
const ITEM_SWAP = /\bdoi .+? (?:sang|thanh) .+/;
const ITEM_COUNT = /^\d+ (?:phan|ly|lon|mieng|combo|ga|pepsi|burger)(?: |$)/;

// Giữ dấu để phân biệt "Tầng 2" với "tăng 2", "Lý" với "ly" và "Phan" với "phần".
const FLOOR = /^tầng\s+\d/iu;
const NUMBERED_STREET = /^\d+\s+(?:phan|lý)\s+\p{L}+\s+\p{L}+/iu;
const FAMILY_NAME = /^(?:Dương|Ngô)\s/iu;
const TANG_NAME = /^tăng(?:\s+\p{L}+){2,4}$/iu;
// Chữ khách gõ đúng là động từ sửa giỏ. "Đối", "đội", "tầng", "bờ" chỉ giống sau khi bỏ dấu nên không có ở đây.
const CART_VERBS = new Set(["thêm", "them", "bớt", "bot", "giảm", "giam", "tăng", "tang", "đổi", "doi", "đợi", "bỏ", "bo", "xóa", "xoá", "xoa"]);
const NUMBERED_ACTION = /(?<!\p{L})(?:thêm|them|bớt|bot|giảm|giam|tăng|đổi|bỏ|xóa|xoá|xoa)\s+\d/iu;
const UNACCENTED_ACTION = /(?<!\p{L})(?:tang|doi|bo)\s+\d/iu;
const FOOD = /\b(?:ga|com|burger|pepsi|7up|lipton|combo|khoai|mi|trung|sup|salad|popcorn|tenders?|banh|tom|nuoc|tra|ca phe|sua|cay|gion|ran)\b/;
// Nơi chốn gõ không dấu, so trên chữ khách gõ đã bỏ dấu.
const PLACE = /^(?:doi dien |doi \d|tang (?:\d|tret|ham|lung)|bo (?:ke|song|ho|de) )/;
const LANDMARK = /^(?:đối diện|doi dien|đội\s+\d|doi\s+\d|tầng\s|bờ kè|bo ke)/iu;
const SHORT_NAME = /^(?:[Bb]o(?:\s+\p{Lu}\p{L}*)*|Tăng\s+\p{Lu}\p{L}*)$/u;
// "5 Phan Trung, Biên Hòa": tên đường trùng chữ với món trứng. Không viết hoa thì cần nhãn "Địa chỉ:".
const PHAN_STREET = /^\d+[a-z]?\s+Phan\s+\p{Lu}\p{L}*\s*,/u;
const LABELLED_PHAN_STREET = /^\d+[a-z]?\s+phan\s+\p{L}+\s*,/iu;
const DELIVERY_NOTE = /^(?:bo|de|giao(?: hang)?) (?:o|tai|truoc|ngoai|sau|cho bao ve|cho le tan)(?: |$)/;
// Chỉ bỏ lời dẫn ở đầu câu. Nếu gặp giữa câu, giữ tin trong checkout để hỏi lại.
const DELIVERY_PHRASE = /(?:giao(?:\s+(?:hàng|hang))?|ship)\s+(?:(?:cho|giúp|giup|giùm|gium|hộ|ho)\s+(?:mình|minh|tôi|toi|em)\s+)?(?:tới|toi|đến|den|ở|o|tại|tai|về|ve|qua|sang|lên|len|xuống|xuong)(?=\s|:|$)/iu;
const DELIVERY_TO = new RegExp("^" + DELIVERY_PHRASE.source + "\\s*:?\\s*", "iu");
const MENTIONS_DELIVERY = new RegExp("(?:^|[\\s,;|])" + DELIVERY_PHRASE.source, "iu");
const HOUSE_NUMBER = /^(?:(?:số|so)(?:\s+(?:nhà|nha))?\s+)?\d+[a-z]?(?:\/\d+[a-z]?)*\s+/iu;
// Nơi nhận không có số nhà. So trên chữ khách gõ để "chợ" không lẫn với "cho", "quán" không lẫn với "quận".
const NAMED_PLACE = /^(?:ktx|k[ýy] t[úu]c x[áa]|b[ệe]nh vi[ệe]n|tr[ườu][ờo]ng|đ[ạa]i h[ọo]c|dai hoc|chợ|si[êe]u th[ịi]|vincom|lotte|aeon|big ?c|c[ôo]ng ty|c[ôo]ng vi[êe]n|kh[áa]ch s[ạa]n|b[ếe]n xe|khu (?:ph[ốo]|c[ôo]ng nghi[ệe]p|d[âa]n c[ưu]|đ[ôo] th[ịi]|do thi)|t[òo]a nh[àa]|chung c[ưu]|qu[áa]n|c[ổo]ng)(?=\s|$)/iu;
// Câu hỏi và đổi ý không có dấu "?". Chỉ nhận "ở đâu vậy", vì bỏ dấu thì "ở đầu hẻm" cũng thành "o dau".
const PLAIN_QUESTION = /\b(?:bao nhieu|bao lau|bao gio|khi nao|luc nao|the nao|cho nao|o dau (?:vay|the|a)|phi (?:ship|giao))\b|^(?:cho (?:(?:minh|toi|em) )?)?xem (?:thuc don|menu|mon)\b|(?<!hang )\b(?:khong|ko)(?: (?:vay|a|ban|shop|nhi|em|anh|chi))*$/;
const CHANGE_OF_MIND = /\b(?:khong|ko|khoi|thoi) (?:muon )?(?:mua|dat|lay|giao)(?: mon| don)?(?: nua| dau|$)|^(?:thoi )?huy(?: (?:don|di|nha|nhe|giup minh))*$/;
const ADDRESS_CHOICE = /(?:^|[\s,;|])(?:hay|hoặc|hoac)(?=[\s,;|]|$)/iu;

// Khách gõ có dấu thì phải đúng dấu: “Cư xá”, “Sài Gòn”, “Hà Nội Mới”, “Chợ Mới” không phải “cũ”, “sai”, “nơi mới”, “chỗ mới”.
const SPELLED = new Set(["cũ", "sai", "mới", "khác", "nơi", "chỗ", "đó", "đây", "đấy"]);
const SPELLED_PLAIN = new Set([...SPELLED].map(normalizeVietnamese));
const PLAIN_PLACE = /(?<!\p{L})(?:sai gon|ha noi|cu (?:xa|the|chi|lao))(?!\p{L})/giu;

function placeWords(line: string): string {
  const typed = line.normalize("NFC").replace(PLAIN_PLACE, (name) => name.replace(" ", "")).replace(/\p{L}+/gu, (word) => {
    const plain = normalizeVietnamese(word), spelled = word.toLowerCase();
    return !SPELLED_PLAIN.has(plain) || spelled === plain || SPELLED.has(spelled) ? word : plain + "x";
  });
  return normalizeVietnamese(typed).replace(/\bdia chi giao(?: hang)?\b/g, "dia chi");
}

// Số giờ, số ngày và số phần ăn không phải số nhà.
const COUNTED = /^\d+(?:h\d*\b| ?(?:gio|phut|tieng|lat|chut|ngay|tuan|thang|lan|nguoi|suat|phan|mon|ly|lon|mieng|cai|hop|combo)\b)/;

/** Vị trí nơi giao đầu tiên nêu đủ rõ: số nhà kèm tên đường, hoặc “giao tới …” kèm tên nơi chốn. Không có thì trả -1. */
function destinationAt(line: string): number {
  for (const { index } of line.matchAll(/(?<![\p{L}\d/.:])\d|(?<=^|[,;|:\r\n]\s*)\p{L}/gu)) {
    const rest = line.slice(index), place = rest.replace(DELIVERY_TO, ""), text = normalizeVietnamese(place);
    if ((place !== rest && NAMED_PLACE.test(place)) || /^cu xa /.test(text) || NUMBERED_STREET.test(place)) return index;
    if (!COUNTED.test(text) && !FOOD.test(text.split(" ", 3).join(" ")) && reviewStreet(place)) return index;
  }
  return -1;
}

// Nói địa chỉ sai hoặc phủ định một số nhà. Không chọn một vế trong câu sửa sai, kể cả khi vế kia đủ rõ.
function rejectsAddress(text: string): boolean {
  return /\b(?:sai|nham) (?:dia chi|dc|noi nhan)\b/.test(text)
    || /\b(?:dia chi|dc)(?: nay| do| cua (?:minh|toi|em))? (?:bi |da )?(?:sai|nham|(?:khong|chua) dung|thay doi|doi roi)\b/.test(text)
    || /\b(?:khong|ko) (?:con |phai |la |o )+\d/.test(text)
    || /(?<!hang )\b(?:dung|khong|ko|khoi) (?:co |can |muon )?(?:giao|ship|gui|chuyen)(?: hang)?(?: (?:toi|den|ve|qua|sang|o|tai))? \d+\b(?! (?:gio|phut))/.test(text);
}

// Từ chối nơi vừa nhắc tới, hoặc chỉ nhắc lại nơi cũ.
function pointsToOldPlace(text: string): boolean {
  return /(?<!hang )\b(?:dung|khong|ko|khoi) (?:co |can |muon )?(?:(?:giao|ship)(?: hang)?(?: lai)?(?: (?:toi|den|ve|qua|sang|o|tai))?|(?:gui|chuyen)(?: hang)? (?:toi|den|ve|qua|sang)) (?:day|do|kia|dia chi|(?:cho|noi) (?:nay|do|kia))\b/.test(text)
    || /\b(?:khong|ko) phai (?:la )?(?:o )?(?:day|do|kia|dia chi|(?:cho|noi) (?:nay|do|kia))\b/.test(text)
    || /\b(?:dia chi|dc|noi nhan|noi giao|dia diem|cho) (?:cu|da luu|lan truoc|hom qua|hom truoc)\b/.test(text)
    || /\b(?:giao|ship|gui|toi|den|ve|qua) nha cu\b/.test(text);
}

// Báo đổi chỗ mà không kèm nơi mới. “Cho mỗi người …” không phải “chỗ mới”.
function saysPlaceChanged(text: string): boolean {
  return /\b(?:cho|noi|dia diem|noi nhan|noi giao) (?:khac|moi)\b(?! nguoi\b)|\bdia chi khac\b/.test(text)
    || /\b(?:dia chi|dc) moi(?: cua (?:minh|toi|em))?(?: la)?(?: nha| nhe| a)?$/.test(text)
    || /\b(?:khong|ko) (?:con )?o (?:(?:dia chi|cho|noi) )?(?:do|day|cu)\b(?! thi\b)/.test(text)
    || /\b(?:chuyen (?:cho|nha|noi o)|doi cho)(?: (?:roi|giup|nha|nhe)\b|$)/.test(text)
    || /\b(?:doi|chuyen|sua) (?:cho|noi|dia diem) (?:nhan|giao)\b/.test(text)
    || /\b(?:giao|ship|qua|sang|toi|den|ve) nha ban (?:minh|toi|em)\b/.test(text);
}

// Ba mẫu dưới cũng có thể là lời dặn sau địa chỉ, nên chỉ xét ở vế mở đầu, bỏ qua lời chào như “bạn ơi”.
const SALUTATION = /^(?:(?:da|alo|hi|hello|ban|shop|quan|em|anh|chi|ad|minh|oi|a|nha|nhe)(?: |$))+$/;
const SAME_AS_BEFORE = /^(?:(?:dc|van|cux?|lai) )*nhu (?:cu|lan truoc|hom qua|hom truoc)\b|\b(?:giao|ship|dia chi)\b.*\bnhu (?:cu|lan truoc|hom qua|hom truoc)\b/;
const NOT_AN_ADDRESS = /(?<!hang )\b(?:dung|khong|ko|khoi) (?:co |can |muon )?(?:giao|ship|(?:gui|chuyen) (?:toi|den|ve|qua))\b|\b(?:khong|ko) phai (?:la )?(?:o|nha|duong|hem|ngo)\b/;

/**
 * Khách nhắc tới nơi giao mà chưa nói rõ giao ở đâu. Khi tin có số nhà, tên đường rõ ràng thì phần sau là lời dặn,
 * ví dụ “24 Lê Lợi, không giao cho bảo vệ”. `asAddress` là false khi tin chưa được đọc như một địa chỉ.
 */
function needsNewAddress(line: string, asAddress = true): boolean {
  const body = line.replace(ADDRESS_LABEL, "").trim() || line;
  const text = placeWords(body), at = destinationAt(body);
  // “Cũ” viết hoa giữa câu là tên riêng, ví dụ “quán Chỗ Cũ, 12 …”.
  const before = at < 0 ? text : placeWords(body.slice(0, at).replace(/(?<=\p{L}\s)Cũ(?!\p{L})/gu, ""));
  if (rejectsAddress(text) || pointsToOldPlace(before)) return true;
  if (asAddress && at >= 0) return false;
  if (saysPlaceChanged(text)) return true;
  const opening = body.split(/[,;|\r\n]/).map(placeWords).find((part) => part && !SALUTATION.test(part)) ?? "";
  return SAME_AS_BEFORE.test(opening) || (asAddress && NOT_AN_ADDRESS.test(opening));
}

// Câu đủ dài hoặc có số đầu dòng vẫn có thể là câu hỏi, kể cả sau nhãn “Địa chỉ:”.
function addressQuestion(value: string): boolean {
  const text = normalizeVietnamese(value);
  return /[?？]/u.test(value)
    || ADDRESS_CHOICE.test(value)
    || /^\d+\/\d+\s+(?:giao|ship|đặt|dat|lúc|luc)\s/iu.test(value)
    || /\b(?:kiem tra|tra cuu|xem|theo doi) (?:trang thai |tinh trang |ma )?don\b(?! (?:o|tai) )/.test(text)
    || PLAIN_QUESTION.test(text) || CHANGE_OF_MIND.test(text)
    || /\b(?:trang thai don|tinh trang don|don hang (?:dang )?(?:o dau|toi dau|den dau))\b/.test(text)
    || /\b(?:an gi|mon nao|combo nao|goi mon gi|gia bao nhieu|may gio|duoc khong)\b/.test(text);
}

function cartRequest(line: string): boolean {
  const text = normalizeVietnamese(line);
  return !FLOOR.test(line) && (WHOLE_CART.test(text) || CART_ACTION.test(text) || ITEM_COUNT.test(text));
}

// Cả tin riêng và tin gộp đều có thể chứa chữ khách gõ theo nhãn trên nút.
function checkoutCommand(line: string): boolean {
  const text = normalizeVietnamese(line).replace(/^(?:(?:cho|giup) (?:minh|toi|em) |(?:minh|toi|em) muon )/, "");
  return /^(?:chot don|dat don|dat hang|xac nhan|sua thong tin|chon theo khu vuc|nhan tai quan|giao hang|xem thuc don|xem menu|bo qua|bo ma)(?: |$)/.test(text)
    || /^(?:tang so luong|tang them|huy giup|huy bo|huy thao tac)(?: |$)/.test(text)
    || /^(?:ok|menu)$/.test(text) || /^h(?:ủy|uỷ)(?:\s|$)/iu.test(line);
}

// Riêng chữ “giao”, “ship” chưa phải nơi giao: “giảm phí ship được không”, “thêm tương ớt khi giao nha”.
const WITH_PLACE = /\bdia chi\b|\bgui (?:den|toi|ve|qua)\b|\b(?:giao|ship|o|tai|ve) (?:so |nha )?\d+(?!\d| ?(?:h\d*|gio|phut)\b)|\b(?:minh|toi|em|nha) (?:dang )?o [a-z]|\b(?:phuong|quan|[pq]) ?\d/;

// Không lưu yêu cầu giỏ vào nơi giao, cũng không chuyển địa chỉ kèm theo cho agent.
// Xét cả hai thứ tự, kể cả khi khách không dùng dấu phẩy giữa hai yêu cầu.
function mixesCartAndDelivery(line: string, text: string): boolean {
  const destination = text.replace(/^doi (?:sang|thanh) /, "");
  if (!WITH_PLACE.test(text) && !MENTIONS_DELIVERY.test(line) && !/(?<!\p{L})nhà\s+(?:số\s+)?\d/iu.test(line)
    && !STREET.test(destination) && !NAMED_PLACE.test(line)) return false;

  for (const part of line.split(/[,;|\r\n]+|\s+(?:rồi|roi|và|va|xong)\s+/iu)) {
    const clause = part.trim();
    for (const word of clause.matchAll(/\p{L}+/gu)) {
      const verb = word[0].toLowerCase();
      if (!CART_VERBS.has(verb) || verb === "đợi") continue;
      const command = clause.slice(word.index);
      const folded = normalizeVietnamese(command);
      if (DELIVERY_NOTE.test(folded) || /^bo ma\b/.test(folded)) continue;
      if (/^doi (?:dien|dia chi|dc|ten|so dien thoai|sdt|noi nhan|cho giao|gio giao|sang|thanh)\b/.test(folded)) continue;
      // “Tăng Nhơn Phú” giữa địa chỉ không phải lệnh tăng món.
      if (word.index && !FOOD.test(folded) && !NUMBERED_ACTION.test(command)) continue;
      if (!placeOrName(command, "address")) return true;
    }
  }
  return false;
}

function contactCommand(line: string): boolean {
  return !!(checkoutCancelIntent(line) || parsePromotionRemoval(line) || promotionCodeMention(line)
    || asksAboutPromotions(line) || asksToShareLocation(line) || asksAboutStores(line) || gateKeyword(line)
    || checkoutCommand(line));
}

function clarify(missing?: string): FlowResult {
  const hint = missing ? "Bạn gửi riêng " + missing + " để tiếp tục chốt đơn nhé." : "Bạn gửi riêng từng thông tin hoặc yêu cầu nhé.";
  return { replies: [ask("Mình chưa lưu thông tin vừa rồi. " + hint,
    [{ id: BUTTON.checkout, title: "Tiếp tục chốt đơn" }])] };
}

// Dùng số điện thoại làm mốc, không tách từng dấu phẩy trong địa chỉ.
function inlineContact(value: string): string[] | null {
  const match = PHONE_IN_LINE.exec(value);
  if (!match) return null;
  const before = value.slice(0, match.index).replace(PHONE_SUFFIX, "").replace(/[\s,;|–-]+$/u, "");
  const after = value.slice(match.index + match[0].length).replace(/^[\s,;|–-]+/u, "");
  return [before, match[0], after].filter(Boolean);
}

async function mixedDetails(ctx: FlowContext, value: string): Promise<boolean> {
  const text = normalizeVietnamese(value);
  if (mixesCartAndDelivery(value, text) || PHONE_FIELD.test(value) || NUMBERED_ACTION.test(value)
    || (UNACCENTED_ACTION.test(value) && FOOD.test(text))
    || /\b(?:bo ma|huy chot don)\b/.test(text)) return true;
  for (const part of value.split(/[,;|]/).slice(1)) {
    const segment = part.trim();
    const note = normalizeVietnamese(segment);
    // "bỏ ở bảo vệ", "giao hàng ở cổng sau" là lời dặn đi kèm địa chỉ.
    if (DELIVERY_NOTE.test(note) && !FOOD.test(note)) continue;
    if (contactCommand(segment) || (await classifyCartLine(ctx, segment, "address")) !== "contact") return true;
  }
  return false;
}

// Một số lượng hoặc tên nước đứng riêng không cần tra thực đơn. Phải khớp trọn vế sau.
function simpleSwapTarget(target: string): boolean {
  const count = target.replace(/ (?:ly|lon|phan|mieng)$/, "");
  return /^\d{1,3}$/.test(count) || writtenNumber(count) !== undefined || /^(?:7up|pepsi|lipton)(?: lon)?$/.test(target);
}

const POLITE_ENDING = /(?: (?:nha|nhe|a|di|voi|luon|ban|shop|em|oi|giup|gium|ho|cho|minh|toi|nua|cam on|(?:duoc|dc) (?:khong|ko)))+$/;

// Đối chiếu cả hai vế với giỏ và thực đơn, tránh chuyển kèm nơi giao cho agent.
async function standaloneCartRequest(ctx: FlowContext, value: string): Promise<boolean> {
  const text = normalizeVietnamese(value);
  if (!/^[\p{L}\p{M}\d\s().!?-]+$/u.test(value)) return false;
  if (WHOLE_CART.test(text)) return true;
  const swap = ITEM_SWAP.test(text);
  const request = swap ? text.replace(POLITE_ENDING, "") : text;
  const parts = request.replace(CART_ACTION, "").replace(/ (?:khoi|trong|vao) gio(?: hang)?$/, "").split(/ (?:sang|thanh) /);
  if (swap && parts.length === 2 && simpleSwapTarget(parts[1])) parts.pop();
  const items = parts.map((item) => item.replace(/^\d{1,2} (?:(?:phan|ly|lon|mieng) )?/, ""));
  if (items.some((item) => !/[a-z]/.test(item))) return false;
  const cart = await ctx.commerce.cart(ctx.userId);
  const names = (cart?.lines ?? []).map((line) => normalizeVietnamese(line.name));
  const matches = () => items.every((item) => names.some((name) => (" " + name + " ").includes(" " + item + " ")));
  if (matches()) return true;
  if (!ctx.commerce.browse) return false;
  for (const group of await ctx.commerce.browse.menu())
    names.push(...group.items.map((item) => normalizeVietnamese(item.name)));
  return matches();
}

const ASKS_FOR = /^(?:(?:cho|lay|minh|toi|em|muon) )+/;
const COUNT = /^\d{1,2} (?:(?:phan|ly|lon|mieng) )?/;
const CART_WORDS = /^(?:(?:cho|lay|minh|toi|em|muon|them|bot|giam|tang|doi|bo|xoa|sang|thanh)(?: |$))+/;
const DISH_BREAK = /[,;|+\r\n]+|\s[-–—]\s|\s(?:và|va|với|voi)\s|\s(?=(?:giao|ship|mang|đem|dem|gửi|gui)\s)/iu;

const PLACE_LINK = /^(?:ở|o|tại|tai)\s+/iu;

function isDeliveryPlace(value: string): boolean {
  // Giữ cách viết số nhà (12/3, 24B) và loại số lượng của món tiếp theo.
  if (HOUSE_NUMBER.test(value)) return destinationAt(value) === 0;
  return NAMED_PLACE.test(value) || reviewStreet(value) === "address";
}

// Không có dấu ngăn thì phải nhận ra cả tên món lẫn nơi giao, kể cả “KTX khu B”.
function placeBesideDish(part: string, names: string[]): string | null {
  const line = part.trim().replace(DELIVERY_TO, "").replace(PLACE_LINK, "");
  const placeFirst = HOUSE_NUMBER.test(line) || isDeliveryPlace(line);
  const item = (text: string) => normalizeVietnamese(text).replace(CART_WORDS, "").replace(COUNT, "");
  const request = item(line);
  const dishFirst = names.some((name) => request.startsWith(name + " "));
  if (!placeFirst && !dishFirst) return null;
  for (const gap of line.matchAll(/\s+/gu)) {
    const left = line.slice(0, gap.index), right = line.slice(gap.index + gap[0].length);
    if (dishFirst && names.includes(item(left))) {
      const place = right.replace(PLACE_LINK, "");
      if (isDeliveryPlace(place)) return place;
    }
    if (!placeFirst) continue;
    // So hết tên món trước khi bỏ lời nhắn cuối câu: “Tỏi” trong “Gà Xốt Mắm Tỏi” cũng thành “toi”.
    const tail = normalizeVietnamese(right).replace(COUNT, "");
    const dish = names.some((name) => tail === name ||
      (tail.startsWith(name + " ") && !tail.slice(name.length).replace(POLITE_ENDING, "")));
    if (!dish || !isDeliveryPlace(left)) continue;
    // “24 Lê Lợi gần quán Cơm Gà Rán” dùng tên quán làm mốc.
    if (/\b(?:gan|canh|doi dien|sat|truoc|sau|quan|nha hang|tiem)$/.test(normalizeVietnamese(left))) return null;
    return left;
  }
  return null;
}

/**
 * “1 Cơm Gà Rán” có dạng số nhà kèm tên đường, nên phải so với thực đơn, kể cả món tạm hết.
 * Trả các phần không phải tên món (rỗng khi cả tin chỉ gồm tên món), hoặc null khi tin không có món nào.
 */
async function besidesDishes(ctx: FlowContext, value: string): Promise<string[] | null> {
  const names = ((await ctx.commerce.browse?.dishNames?.()) ?? []).flatMap((name) => {
    // “1 Miếng Gà Rán” có thể được gõ là “Miếng Gà Rán” hoặc “Gà Rán”.
    const text = normalizeVietnamese(name);
    const withUnit = text.replace(/^\d{1,2} /, ""), item = text.replace(COUNT, "");
    return withUnit === item ? [item] : [item, withUnit];
  });
  if (!names.length) return null;
  const isDish = (part: string, whole: boolean) => {
    const asked = (" " + normalizeVietnamese(part)).replace(POLITE_ENDING, "").trim().replace(ASKS_FOR, "");
    const item = asked.replace(COUNT, "");
    if (!item) return false;
    // Không có số lượng thì “Trà”, “cơm gà” còn có thể là tên người hoặc tên quán làm mốc.
    if (item === asked && !whole) return item.includes(" ") && names.includes(item);
    if (item === asked && !item.includes(" ")) return false;
    return names.some((name) => name === item || (FOOD.test(item) && name.startsWith(item + " ")));
  };
  if (isDish(value, true)) return [];
  // Ưu tiên tên đầy đủ trước tên đã bỏ cỡ.
  const joined = [...new Set(names.flatMap((name) => [name, name.replace(/ (?:lon|vua|dai|tieu chuan|l)$/, "")]))]
    .sort((a, b) => b.length - a.length);
  let found = false;
  const rest = value.split(DISH_BREAK).flatMap((part) => {
    if (!part.trim()) return [];
    if (isDish(part, false)) return found = true, [];
    const place = placeBesideDish(part, joined);
    if (place) {
      found = true;
      // “Cơm Gà Rán 4 Phô Mai Viên” là hai món, dù phần sau trông giống số nhà và tên đường.
      return isDish(place, false) ? [] : [place];
    }
    // Bỏ lần lượt từng món, phần còn lại chỉ có động từ như “thêm”, “đổi … thành” thì không tính.
    let text = normalizeVietnamese(part);
    const before = text;
    for (const name of joined)
      text = text.replace(new RegExp("(^| )\\d{1,2} (?:(?:phan|ly|lon|mieng) )?" + name + "(?= |$)", "g"), "$1|");
    if (text === before) return [part.trim()];
    found = true;
    // Bỏ động từ vì “đổi 1 …” không dấu trùng với địa danh “đội 1”.
    return text.split("|").map((side) => (" " + side.trim()).replace(POLITE_ENDING, "").trim().replace(CART_WORDS, "")).filter(Boolean);
  });
  return found ? rest : null;
}

/** Phần đi kèm tên món có thể là nơi giao, số điện thoại hay tên người nhận nên không chuyển cho agent. */
function mayHoldContact(part: string): boolean {
  return MENTIONS_DELIVERY.test(part) || destinationAt(part) >= 0 || NAMED_PLACE.test(part) || reviewStreet(part) !== null
    || LOCALITY.test(normalizeVietnamese(part)) || PHONE_IN_LINE.test(part) || part.includes(REDACTED)
    || REVIEW_FIELDS.some(([, pattern]) => pattern.test(part));
}

/** Câu chỉ giống yêu cầu giỏ sau khi bỏ dấu, hoặc không nhắc tới đồ ăn. Gọi sau khi đã đối chiếu với thực đơn. */
function placeOrName(value: string, step: CheckoutDraft["step"]): boolean {
  const text = normalizeVietnamese(value);
  const words = value.normalize("NFC").toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  if (WHOLE_CART.test(text) || /^(?:cho|minh|toi|em) /.test(text)) return false;
  if (CART_ACTION.test(text)) {
    if (!CART_VERBS.has(words[0] ?? "")) return true;
    if (/^doi dien /i.test(value)) return true;
    if (FOOD.test(text)) return false;
    // So trên chữ khách gõ: "tang 3" là tầng, còn "tăng 3" vẫn là yêu cầu giỏ.
    return PLACE.test(words.join(" ")) || (step === "name" && SHORT_NAME.test(value));
  }
  // "10 ly thuong kiet", "3 Ga Biên Hòa": có số và chữ đếm nhưng phần sau không phải đồ ăn.
  const rest = words.slice(2);
  if (rest.length < 2 || FOOD.test(normalizeVietnamese(rest.join(" ")))) return false;
  const accented = /[^ -~]/.test(value);
  return accented ? words[1] === "ga" : words[1] === "phan" || words[1] === "ly";
}

// "2 Phan Ga Ran" vẫn là yêu cầu giỏ. Chỉ nhận tên hoặc đường trùng từ khoá
// sau khi đã đối chiếu phần đầu với giỏ và thực đơn, không đưa địa chỉ vào agent.
async function classifyCartLine(ctx: FlowContext, value: string, step: CheckoutDraft["step"], labelled = false) {
  const rest = await besidesDishes(ctx, value);
  if (rest && !rest.length) return "cart";
  // “Xóa 1 pepsi khỏi giỏ” không có nơi giao nên vẫn xét như yêu cầu sửa giỏ.
  if (rest && (rest.some(mayHoldContact) || !CART_ACTION.test(normalizeVietnamese(value)))) return "unclear";
  if (!cartRequest(value) || PHAN_STREET.test(value) || (labelled && LABELLED_PHAN_STREET.test(value))) return "contact";
  const first = value.split(/[,;|]/, 1)[0].trim();
  if (await standaloneCartRequest(ctx, first))
    return first === value ? "cart" : "unclear";
  if (placeOrName(first, step) || (step === "name" && TANG_NAME.test(value))) return "contact";
  const streetSpelling = /\p{M}/u.test(first.normalize("NFD")) || /^\d+\s+Phan\s+\p{Lu}\p{L}*\s+\p{Lu}/u.test(first);
  if (NUMBERED_STREET.test(first) && streetSpelling) return "contact";
  return "unclear";
}

// “em Dung” viết hoa là tên. “dung ngay”, “em dung” (có thể là “em dùng số này”) thì vẫn hỏi lại.
const CALLED_DUNG = /^(?:[Ee]m|[Mm][iì]nh|[Tt][oô]i|[Aa]nh|[Cc]h[iị])\s+Dung$/u;

/** Các tin đến sát nhau có thể thành một lượt. Chỉ nhận trọn nhóm khi xác định được từng trường. */
async function contactBatch(ctx: FlowContext, draft: CheckoutDraft, lines: string[]): Promise<FlowResult> {
  const next = { ...draft };
  const parts: string[] = [];
  for (const line of lines) {
    const phone = validPhone(line.replace(PHONE_LABEL, ""));
    if (phone) {
      if (next.phone || draft.step === "address") return clarify();
      next.phone = phone;
      continue;
    }
    if (PHONE_IN_LINE.test(line) || await mixedDetails(ctx, line)) return clarify();
    const hasAddressLabel = ADDRESS_LABEL.test(line);
    const hasNameLabel = NAME_LABEL.test(line);
    const supplied = line.replace(hasAddressLabel ? ADDRESS_LABEL : NAME_LABEL, "").trim();
    if (needsNewAddress(supplied)) return clarify();
    const value = hasNameLabel ? supplied : supplied.replace(DELIVERY_TO, "");
    // Cả tin chỉ có “dung” thì Compliance Gate đã xử lý. Có nhãn hoặc đi kèm số điện thoại thì đó là tên Dung.
    const isDung = draft.step === "name" && !next.customerName && (/^dung$/i.test(value) || CALLED_DUNG.test(value));
    if (!value || (!isDung && contactCommand(value)) || (await classifyCartLine(ctx, value, draft.step, hasAddressLabel)) !== "contact") return clarify();
    const folded = normalizeVietnamese(value);
    // Chỉ coi "Phường", "Quận" là phần nối tiếp để tránh nhầm tên như Phương Anh.
    const street = LANDMARK.test(value) || (value !== supplied && NAMED_PLACE.test(value)) || (STREET.test(folded) && !FAMILY_NAME.test(value));
    // “Giao tới …” không đủ để coi phần còn lại là địa chỉ, ví dụ “giao tới mấy giờ”.
    if (value !== supplied && !street) return clarify("địa chỉ giao hàng");
    if (!hasNameLabel && (hasAddressLabel || street || (parts.length && LOCALITY.test(folded)))) {
      if (addressQuestion(value)) return clarify("địa chỉ giao hàng");
      if (draft.fulfillment !== "delivery" || draft.address || !/\p{L}/u.test(value)) return clarify();
      if (parts.length && (hasAddressLabel || street)) return clarify();
      parts.push(value);
      continue;
    }
    const name = validName(value);
    if (draft.step !== "name" || next.customerName || !name || !/^[\p{L}\p{M} .’'-]+$/u.test(name)
      || (!hasNameLabel && notAName(name))) return clarify();
    next.customerName = name;
  }
  if (parts.length) {
    const address = validAddress(parts.join(" "));
    if (!address) return clarify();
    next.address = address;
  }
  if ((draft.step === "name" && !next.customerName) || (draft.step === "phone" && !next.phone)) return clarify();
  const result = await advance(ctx, next);
  if (draft.step !== "phone" || !next.phone) return result;
  return { ...result, replies: [...phoneReceived(ctx, next.phone), ...result.replies] };
}

// Chỉ tách nhãn ở đầu tin. Giữ nguyên dấu tiếng Việt và dấu câu trong giá trị mới.
const REVIEW_FIELDS = [
  ["name", /^(?:họ (?:và )?tên|ho (?:va )?ten|tên|ten)(?: người nhận| nguoi nhan)?(?=\s|:|$)/iu],
  ["phone", /^(?:sđt|sdt|số điện thoại|so dien thoai|điện thoại|dien thoai|phone)(?=\s|:|$)/iu],
  ["address", /^(?:địa chỉ|dia chi|đc|dc)(?: giao(?: hàng| hang)?)?(?=\s|:|$)/iu],
] as const;

// Một số ở đầu câu cũng có thể là số phần ăn ("2 người ăn gì?").
// Chỉ coi địa chỉ không có nhãn là yêu cầu sửa nếu có dấu hiệu tên đường.
function reviewStreet(line: string): "address" | "unclear" | null {
  if (LANDMARK.test(line) || NUMBERED_STREET.test(line)) return "address";
  if (FAMILY_NAME.test(line)) return null;
  // Tách số nhà trước khi bỏ dấu để giữ được cấu trúc 12/3, 24B/2/6A.
  const number = HOUSE_NUMBER.exec(line)?.[0];
  const street = number ? line.slice(number.length) : line;
  const rest = normalizeVietnamese(street);
  if (/^(?:duong|hem|ngo|chung cu|toa nha) /.test(rest)) return "address";
  if (!number) return null;
  // Dấu gạch chéo cũng có thể là ngày giao hoặc phân số trong tên món.
  if (number.includes("/") && (addressQuestion(line) || FOOD.test(rest))) return "unclear";
  if (line.split(",").slice(1).some((part) => LOCALITY.test(normalizeVietnamese(part)))
    || /^\p{Lu}\p{L}*\s+\p{Lu}\p{L}*/u.test(street)
    || (number.includes("/") && /^\p{L}+\s+\p{L}+/u.test(street))) return "address";
  // Với tên đường viết thường chưa rõ, hỏi lại thay vì gửi thông tin nhận hàng cho agent.
  if (number.includes("/") || (/^[a-z]+ [a-z]+/.test(rest) && !/^(?:nguoi|suat|phan|mon|ly|lon|mieng) /.test(rest)
    && !FOOD.test(rest) && !addressQuestion(line))) return "unclear";
  return null;
}

async function reviewContactEdit(ctx: FlowContext, draft: CheckoutDraft, input: string): Promise<FlowResult | null> {
  const previous = draft.review;
  if (!previous) return restart();
  // Kể cả khi phải hỏi lại, không để nút cũ đặt đơn với thông tin khách đang sửa.
  const askField = (note = "Mình chưa đổi thông tin. "): FlowResult => {
    const review = { ...previous, token: randomUUID() };
    return { patch: { checkout: { ...draft, review } }, replies: [reviewMenu(draft, review.token, note)] };
  };

  const line = input.normalize("NFC").trim();
  const text = normalizeVietnamese(line);
  // “Nhầm địa chỉ rồi, hủy chốt đơn”: checkoutText hỏi lại bằng nút, không chuyển cho agent.
  const cancel = checkoutCancelIntent(line)?.kind;
  if ((cancel === "draft" || cancel === "clarify") && destinationAt(line) < 0) return null;
  const request = line.replace(/^(?:(?:mình muốn|minh muon|tôi muốn|toi muon|em muốn|em muon|cho mình|cho minh)\s+)?(?:đổi|doi|sửa|sua|cập nhật|cap nhat|thay đổi|thay doi)\s+/iu, "");
  if (/^(?:sua|doi|cap nhat|thay doi) thong tin(?: |$)/.test(text)) return askField("");
  const label = REVIEW_FIELDS.find(([, pattern]) => pattern.test(request));
  const phone = validPhone(line);
  const replacement = request !== line ? /^(?:sang|thành|thanh)\s+(.+)$/iu.exec(request)?.[1] : undefined;
  const destination = replacement ?? (DELIVERY_TO.test(request) ? request : line);
  const street = reviewStreet(destination);
  const address = DELIVERY_TO.test(destination) || street === "address";
  if (needsNewAddress(line, address || label?.[0] === "address")) {
    if (draft.fulfillment !== "delivery" || !draft.address)
      return askField("Đơn nhận tại quán không dùng địa chỉ giao hàng. ");
    // Giữ nguyên bản nháp và báo giá. Cả hai nút chỉ dùng được trên lần xem lại này.
    const review = { ...previous, token: randomUUID() };
    return {
      patch: { checkout: { ...draft, review } },
      replies: [ask(
        "Đơn vẫn đang ghi địa chỉ " + draft.address +
        "\nBạn muốn nhận ở đâu? Bấm “Đổi địa chỉ” rồi gửi địa chỉ mới nhé.",
        [
          { id: BUTTON.reviewEdit(review.token, "address"), title: "Đổi địa chỉ" },
          { id: BUTTON.reviewEdit(review.token, "back"), title: "Xem lại đơn" },
        ],
      )],
    };
  }
  // Không chuyển cả tin cho agent khi khách ghép nơi giao vào yêu cầu giỏ.
  const rest = label ? null : await besidesDishes(ctx, line);
  if (mixesCartAndDelivery(line, text) || rest?.some(mayHoldContact))
    return askField("Mình chưa sửa giỏ hay địa chỉ. Bạn gửi riêng yêu cầu sửa giỏ và địa chỉ nhận hàng nhé. ");
  if (rest) return null;
  if (!address && !phone && !PHONE_IN_LINE.test(line) && asksAboutStores(line)) return null;
  const extraField = line.split(/[,;|\r\n]/).slice(1).some((part) =>
    reviewStreet(part.trim()) || REVIEW_FIELDS.some(([, pattern]) => pattern.test(part.trim())));
  const mentionsDestination = MENTIONS_DELIVERY.test(line) || (NAMED_PLACE.test(destination) && !addressQuestion(line)) || street === "unclear"
    || /\b\d+[a-z]?\/\d+/iu.test(line) || /\b\d+[a-z]? (?:duong|hem|ngo|chung cu|toa nha) /.test(text);
  if (draft.fulfillment === "delivery" && (address || mentionsDestination || label?.[0] === "address")
    && ADDRESS_CHOICE.test(line))
    return askField("Mình vẫn giữ địa chỉ cũ. Bạn gửi riêng một địa chỉ nhận hàng nhé. ");
  const privateText = PHONE_IN_LINE.test(line) || line.includes(REDACTED) || extraField || mentionsDestination
    || /\b(?:ten nguoi nhan|sdt|so dien thoai|dia chi|(?:sua|doi|cap nhat) ten)\b/.test(text);
  if (!label && !phone && !address) return privateText ? askField() : null;
  if (/[\r\n]/.test(line) || line.includes(REDACTED)) return askField();
  if (!label && address && cartRequest(destination)) {
    const kind = await classifyCartLine(ctx, destination, "address");
    if (kind === "cart") return null;
    if (kind === "unclear") return askField();
  }

  const field = label?.[0] ?? (phone ? "phone" : "address");
  if (field === "address" && draft.fulfillment !== "delivery")
    return askField("Đơn nhận tại quán không dùng địa chỉ giao hàng. ");
  const tail = label ? request.replace(label[1], "").trim() : destination;
  if (label && (!tail || /^(?:giup|gium|ho) (?:minh|toi|em)(?: nhe| nha| a)?$/.test(normalizeVietnamese(tail))))
    return editCheckoutReview(ctx, previous.token, field);
  // “Thanh Đa”, “La Ngà” là tên đất: từ nối gõ không dấu chỉ được bỏ khi ngay sau là số nhà.
  const link = field === "address"
    ? /^(?:(?:mới|moi)(?=\s|:|$)\s*)?(?:(?:thành|sang|là)(?=\s|:|$)|(?:thanh|la)(?=\s+\d|\s*:))?\s*:?\s*/iu
    : /^(?:(?:mới|moi)(?=\s|:|$)\s*)?(?:(?:thành|thanh|sang|là|la)(?=\s|:|$))?\s*:?\s*/iu;
  const value = field === "address" && ADDRESS_LABEL.test(request) ? request.replace(ADDRESS_LABEL, "") : label ? tail.replace(link, "") : tail;
  if (!value || value.includes("?") || /\b(?:hoac|hay la|ten nguoi nhan|dia chi|so dien thoai|sdt)\b/.test(normalizeVietnamese(value))
      || value.split(/[,;|]/).some((part) => NAME_LABEL.test(part.trim()) || ADDRESS_LABEL.test(part.trim())))
    return askField();

  // Dùng lại kiểm tra của bước nhập, báo giá từ máy chủ và tạo mã mới cả khi tổng tiền giữ nguyên.
  const next = { ...draft, step: field, [EDITABLE_FIELD[field]]: undefined, review: undefined };
  const result = await contactBatch(ctx, next, [field === "address" ? "Địa chỉ: " + value : value]);
  return result.patch ? result : askField();
}

/** Câu ngắn ở bước xem lại: bỏ dấu và các từ đệm ở hai đầu. */
function shortReviewLine(value: string): string {
  return normalizeVietnamese(value)
    .replace(/^thoi /, "")
    .replace(/^(?:minh|toi|em) /, "")
    .replace(/ (?:nhe|nha|a|da|dau)$/, "")
    .replace(/ (?:giup|gium|ho) (?:minh|toi|em)$/, "");
}

// Bỏ dấu thì “đúng”, “dùng” cũng thành “dung” như “đừng”, “dừng”, nên phải loại khi chữ còn dấu.
const YES_OR_USE = /(?<![\p{L}\p{M}])(?:đúng|dùng)(?![\p{L}\p{M}])/iu;

// Chỉ nhận lời tạm dừng trọn câu ở bước xem lại. Không suy ra lệnh huỷ từ một phần tên hay địa chỉ.
function asksToPauseReview(value: string): boolean {
  if (YES_OR_USE.test(value.normalize("NFC"))) return false;
  const line = shortReviewLine(value);
  if (/^(?:khoan|tu tu|doi y roi|(?:muon )?tam dung)$/.test(line)) return true;
  if (/^(?:khoan|(?:muon )?tam dung|dung|khong|ko|chua) (?:muon |co )?(?:dat|chot|mua)(?: don| don hang| hang| mon)?(?: nua| voi)?$/.test(line)) return true;
  if (/^(?:khoan da )?(?:cho|doi) (?:minh |em |toi )?(?:chut|ti|xiu)(?: thoi gian)?$/.test(line)) return true;
  return /^(?:de |cho )?(?:minh |em |toi )?(?:(?:xem|kiem tra) lai(?: don)?|suy nghi(?: them)?|sua don)$/.test(line);
}

// “Hủy” không nói rõ huỷ gì. Chỉ xét ở bước xem lại, vì ở bước nhập tên thì “Huy” là tên người.
const saysOnlyCancel = (value: string) => /^(?:muon )?(?:huy|cancel)(?: bo)?(?: luon)?(?: di)?$/.test(shortReviewLine(value));

/** Trả null cho yêu cầu ngoài checkout, ví dụ khách muốn tiếp tục sửa giỏ. */
export async function checkoutText(ctx: FlowContext, value: string): Promise<FlowResult | null> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (draft?.step === "review") {
    const edit = await reviewContactEdit(ctx, draft, value);
    if (edit) return edit;
  }
  if (draft && (draft.step === "name" || draft.step === "phone" || draft.step === "address")) {
    value = value.normalize("NFC").trim();
    // Bộ lọc riêng tư có thể đã che cả số điện thoại và số nhà viết sát nhau.
    if (value.includes(REDACTED)) return clarify();
    if ((await besidesDishes(ctx, value))?.length === 0) return null;
    const lines = value.split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean);
    if (lines.length > 1) return contactBatch(ctx, draft, lines);
    if (validPhone(value.replace(PHONE_LABEL, ""))) return contactBatch(ctx, draft, [value]);
    const fields = inlineContact(value);
    if (fields) return contactBatch(ctx, draft, fields);
  }
  const cancel = checkoutCancelIntent(value);
  if (cancel?.kind === "draft" && (draft || ctx.state.channel === "telegram"))
    return cancelCheckout(ctx.state.channel, true);
  const resume = { id: BUTTON.checkout, title: "Tiếp tục chốt đơn" };
  if (cancel?.kind === "withdraw" || cancel?.kind === "unclearWithdrawal") {
    const result = cancel.kind === "withdraw" ? await ctx.commerce.withdrawOrderCancel(ctx.userId, cancel.code) : "unclear";
    const note = {
      withdrawn: "Đã rút yêu cầu huỷ đơn. Nút xác nhận cũ không còn hiệu lực.",
      mismatch: "Mã bạn gửi không khớp với yêu cầu huỷ đang chờ. Mình chưa thay đổi gì.",
      none: "Không có yêu cầu huỷ đơn nào đang chờ xác nhận.",
      unclear: "Mình chưa thay đổi gì. Để rút yêu cầu huỷ, nhắn “đừng huỷ đơn” kèm một mã trên phiếu nhé.",
    }[result];
    return { replies: [draft ? { kind: "buttons", text: note, buttons: [resume] } : text(note)] };
  }
  // Đơn đã đặt phải đi qua kiểm tra chủ đơn và nút xác nhận của agent.
  if (draft && cancel?.kind === "placed") return null;
  // Đang chờ xác nhận đổi giỏ thì “hủy” là bỏ đề xuất đó: để agent xử lý như trước.
  const unclearCancel = cancel?.kind === "clarify"
    || (draft?.step === "review" && saysOnlyCancel(value) && !(await ctx.commerce.pendingConfirmation(ctx.userId)));
  if (draft && (unclearCancel || (draft.step === "review" && asksToPauseReview(value)))) {
    const note = unclearCancel
      ? "Bạn muốn dừng chốt đơn này hay huỷ một đơn đã đặt? Mình chưa huỷ gì cả. " +
        "Để huỷ đơn đã đặt, nhắn “huỷ đơn” kèm mã trên phiếu. Để dừng đơn đang nhập và giữ giỏ, bấm “Huỷ chốt đơn”."
      : "Mình chưa đặt đơn. Giỏ và thông tin nhận hàng vẫn được giữ. Bạn muốn xem lại hay huỷ bước chốt đơn?";
    // Giữ nguyên báo giá và hạn của nháp, nhưng vô hiệu nút cũ trước khi worker xử lý nút cùng lượt.
    const replies = [ask(note, [resume])];
    if (draft.step !== "review" || !draft.review) return { replies };
    const review = { ...draft.review, token: randomUUID() };
    return { patch: { checkout: { ...draft, review } }, replies };
  }
  // Phím "Chọn theo khu vực" nằm trên bàn phím của Telegram nên tới đây dưới dạng chữ.
  if (normalizeVietnamese(value) === normalizeVietnamese(BY_AREA.title) && (await activeStores(ctx)).length)
    return draft ? browseStores(ctx, 0) : { patch: { checkout: null }, replies: [closeLocationKeyboard("Phiên chốt đơn đã hết hạn."), withCheckoutButton("Bấm “Chốt đơn” để bắt đầu lại nhé.", ctx.state.channel)] };
  // Gõ câu trên nút gửi vị trí: chỉ Telegram gửi được vị trí, nên chỉ cách bấm. Không gọi AI, không thành tên hay địa chỉ.
  if (asksToShareLocation(value) && (await activeStores(ctx)).length) {
    const later = "Mình chỉ cần vị trí ở bước chọn quán.";
    if (!draft) return { replies: [await storesOutsideCheckout(ctx, later)] };
    return advance(ctx, draft, draft.step === "store" ? `Vị trí chỉ gửi được bằng nút “${SHARE_LOCATION}”, gõ chữ thì mình không nhận được.` : later);
  }
  if (draft?.step === "store") {
    const typed = await typedStore(ctx, value);
    if (typed) return typed;
  }
  // Ở bước địa chỉ, tên quán có thể là mốc giao hàng.
  if (draft?.step !== "address" && asksAboutStores(value)) {
    const views = await activeStores(ctx);
    if (views.length) return draft ? advance(ctx, draft, storeAnswer(views)) : { replies: [await storesOutsideCheckout(ctx, storeAnswer(views))] };
  }
  if (!draft) return null;
  // “Không dùng mã nữa” cũng đủ dài để được nhận làm địa chỉ. Xử lý trước khi đọc thông tin nhận hàng.
  const removal = parsePromotionRemoval(value);
  if (removal) {
    if (!draft.promotionCode) return advance(ctx, draft, "Đơn này chưa áp mã giảm giá nào.");
    if (removal.code && removal.code !== draft.promotionCode)
      return advance(ctx, draft, `Mã bạn muốn bỏ không có trong đơn. Mình vẫn giữ mã ${draft.promotionCode}.`);
    return advance(ctx, { ...draft, promotionCode: undefined, review: undefined }, "Đã bỏ mã giảm giá.");
  }
  // "mã KFC20" khi đang được hỏi tên/số điện thoại/địa chỉ là mã giảm giá, không phải câu trả lời cho bước đó.
  const earlyCode = draft.step !== "review" ? promotionCodeMention(value) : null;
  if (earlyCode) return advance(ctx, { ...draft, promotionCode: earlyCode }, `Mình ghi nhận mã ${earlyCode}, sẽ kiểm ở bước xem lại đơn.`);
  // Hỏi có mã nào: trả lời rồi hỏi lại đúng bước đang dở, không lưu câu hỏi thành tên hay địa chỉ.
  if (ctx.commerce.runningPromotions && asksAboutPromotions(value))
    return advance(ctx, draft, promotionListText(await ctx.commerce.runningPromotions(), "checkout"));
  if (draft.step === "name" || draft.step === "phone" || draft.step === "address") {
    if (needsNewAddress(value))
      return clarify(draft.step === "address" ? "địa chỉ giao hàng" : undefined);
    if (draft.step === "address" && DELIVERY_TO.test(value)) return contactBatch(ctx, draft, [value]);
    if (checkoutCommand(value) || (draft.step === "address" && addressQuestion(value))) {
      const missing = { name: "tên người nhận", phone: "số điện thoại", address: "địa chỉ giao hàng" };
      return clarify(missing[draft.step]);
    }
    const kind = await classifyCartLine(ctx, value, draft.step);
    if (kind === "cart") return null;
    if (kind === "unclear" || await mixedDetails(ctx, value)) return clarify();
    if (NAME_LABEL.test(value) || ADDRESS_LABEL.test(value)) return contactBatch(ctx, draft, [value]);
  }
  if (draft.step === "name") {
    const name = validName(value);
    if (name && /[\d,;|]/u.test(name)) return clarify();
    if (name && notAName(name)) return clarify("tên người nhận");
    return name ? advance(ctx, { ...draft, customerName: name }) : advance(ctx, draft, "Tên cần từ 2 đến 100 ký tự và có chữ cái.");
  }
  if (draft.step === "phone")
    return advance(ctx, draft, "Số điện thoại Việt Nam chưa hợp lệ (10 số, bắt đầu bằng 0 hoặc +84).");
  if (draft.step === "address") {
    const address = validAddress(value);
    return address && /\p{L}/u.test(address) ? advance(ctx, { ...draft, address }) : advance(ctx, draft, "Địa chỉ cần từ 10 đến 300 ký tự và có chữ cái.");
  }
  if (draft.step === "review") {
    // B4: mã giảm giá nhập ở bước xem lại; server kiểm mã khi báo giá lại và khi đặt đơn.
    const code = promotionCodeMention(value, { bare: true });
    if (code) return advance(ctx, { ...draft, promotionCode: code, review: undefined }, appliedNote(code));
  }
  return null;
}

/** Chỉ câu chắc chắn nói về giỏ hoặc hỏi món. Câu còn mơ hồ phải coi như có thể là lời đổi nơi nhận. */
async function clearlyNotAddress(ctx: FlowContext, line: string): Promise<boolean> {
  if ((await besidesDishes(ctx, line))?.length === 0) return true;
  if (cartRequest(line)) return standaloneCartRequest(ctx, line);
  return addressQuestion(line) && /\b(?:an gi|uong gi|mon|combo|menu|thuc don)\b/.test(normalizeVietnamese(line))
    && !line.split(/\s+/).some((_, index, words) => NAMED_PLACE.test(words.slice(index).join(" ")));
}

/**
 * Tin ở bước xem lại sắp tới agent có thể là lời đổi nơi nhận mà checkout không nhận ra. Đổi mã để nút "Đặt đơn" cũ
 * chỉ mở lại bản xem đơn, và nhắc địa chỉ đang dùng. Lời nhắc không được lưu vào lịch sử của agent.
 */
export async function guardReviewAddress(ctx: FlowContext, input: string): Promise<FlowResult | null> {
  const draft = activeCheckout(ctx.state, ctx.now?.());
  if (draft?.step !== "review" || !draft.review || draft.fulfillment !== "delivery" || !draft.address) return null;
  if (await clearlyNotAddress(ctx, input.normalize("NFC").trim())) return null;
  const review = { ...draft.review, token: randomUUID() };
  return {
    patch: { checkout: { ...draft, review } },
    replies: [{
      kind: "buttons",
      text: `Đơn đang chờ đặt sẽ giao tới: ${draft.address}\nMuốn giao nơi khác, bạn bấm “Sửa thông tin”.`,
      buttons: [{ id: BUTTON.checkout, title: "Xem lại đơn" }, { id: BUTTON.reviewEdit(review.token, "menu"), title: "Sửa thông tin" }],
    }],
  };
}

export function cancelCheckoutFromButton(state: ConversationState, token: string | undefined, now: Date): FlowResult {
  const draft = activeCheckout(state, now);
  if (draft && token && token === draft.cancelToken) return cancelCheckout(state.channel, draft.locationKeyboard);
  const resume: OutboundMessage = draft
    ? { kind: "buttons", text: "Nút huỷ này đã cũ. Mình vẫn giữ thông tin bạn đang nhập.", buttons: [{ id: BUTTON.checkout, title: "Tiếp tục chốt đơn" }] }
    : withCheckoutButton("Lần chốt đơn này đã kết thúc hoặc hết hạn.", state.channel);
  // Khách vừa bấm huỷ nên không để bàn phím xin vị trí tiếp tục hiện dưới ô nhập.
  if (state.checkout?.locationKeyboard) return {
    patch: { checkout: draft ? { ...draft, locationKeyboard: undefined } : null },
    replies: [closeLocationKeyboard("Đã ẩn bàn phím gửi vị trí."), resume],
  };
  return { replies: [resume] };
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
    && (draft.fulfillment === "pickup" || saved?.address === draft.address) && (!draft.storeId || saved?.storeId === draft.storeId);
  if (same) return [];
  const kept = ["tên", "số điện thoại", ...(draft.fulfillment === "delivery" ? ["địa chỉ"] : []), ...(draft.storeId ? ["quán"] : [])];
  return [{
    kind: "buttons",
    text: `Lưu ${kept.length > 2 ? `${kept.slice(0, -1).join(", ")} và ${kept.at(-1)}` : kept.join(", ")} cho lần đặt sau? Thông tin được giữ tối đa 90 ngày kể từ tin nhắn cuối của bạn, và xóa được bất cứ lúc nào.`,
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
    return staleReview(ctx, draft, "Nút này thuộc bản xem lại cũ.");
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
      ...(draft.storeId && draft.review.storeRevision ? { storeId: draft.storeId, storeRevision: draft.review.storeRevision } : {}),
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
    // Quán vừa đóng hoặc bị ẩn: chọn quán khác; giỏ, tên, số điện thoại và địa chỉ giữ nguyên.
    if (error.code === "STORE_UNAVAILABLE") return advance(ctx, { ...draft, storeId: undefined, review: undefined }, error.message);
    // Giỏ, giá, món hoặc điều kiện cửa hàng đã đổi: cho khách xem lại với số liệu mới, không đặt theo số liệu cũ.
    if (["CART_CHANGED", "PRICE_CHANGED", "ITEM_UNAVAILABLE", "SHOP_CHANGED", "SHOP_CLOSED", "MINIMUM_ORDER", "EMPTY_CART",
      "PROMOTION_CHANGED", "PROMOTION_UNAVAILABLE", "PROMOTION_MINIMUM", "STORE_CHANGED"].includes(error.code))
      return advance(ctx, { ...draft, review: undefined }, error.message);
    return { replies: [text(error.message)] };
  }
}
