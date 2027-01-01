import type { ChannelId, OutboundMessage } from "./types";

/** Tiền VND theo cách hiển thị của web ("45.000 ₫"). */
export const money = (value: number) =>
  new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND", maximumFractionDigits: 0 }).format(value);

/** Ghi ở mọi bản xem trước đề xuất và đơn (C-BR-5, docs/compliance.md). */
export const DEMO_PRICE_NOTE = "Giá demo, chưa thanh toán.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVIEW_CHOICES = ["menu", "back", "fulfillment", "store", "name", "phone", "address"] as const;
export type ReviewChoice = (typeof REVIEW_CHOICES)[number];
const NAV_TARGETS = ["home", "menu", "cart", "orders", "help"] as const;
export type NavTarget = (typeof NAV_TARGETS)[number];
const SAVED_CONTACT_CHOICES = ["use", "new", "forget"] as const;
export type SavedContactChoice = (typeof SAVED_CONTACT_CHOICES)[number];
/** Mã món, nhóm món, đơn trong id nút. */
const RECORD_ID = /^[a-zA-Z0-9_-]{1,100}$/;
/** Khoá của khu vực trong id nút (`areaKey`, store-step.ts). */
const AREA_KEY = /^[0-9a-f]{12}$/;
const PAGE = /^\d{1,3}$/;
const STORE_TAG = /^[a-zA-Z0-9_-]{20}$/;
/** Telegram giới hạn id nút 64 byte; mã quá dài thì bỏ nút đó, không bao giờ cắt mã. */
export const fitsButtonId = (id: string) => Buffer.byteLength(id, "utf8") <= 64;

/** Id của nút. Server chỉ tin id đã kiểm tra hình dạng; quyền thực thi vẫn do luồng xác nhận/checkout quyết định. */
export const BUTTON = {
  confirm: (id: string) => `confirm:${id}`,
  skip: (id: string) => `skip:${id}`,
  checkout: "checkout:start",
  cancelCheckout: "checkout:cancel",
  reviewEdit: (token: string, choice: ReviewChoice) => `review-edit:${token}:${choice}`,
  pickup: "fulfillment:pickup",
  delivery: "fulfillment:delivery",
  profileName: "name:profile",
  /** "Tên là Dung", kèm mã của lần chốt đơn đang hỏi (C-WA-3c). */
  nameDung: "name:dung",
  order: (token: string) => `order:${token}`,
  /** Quyền xoá dữ liệu (C-DP-3): xác nhận xoá theo mã của lần yêu cầu, hoặc giữ lại. */
  erase: (token: string) => `erase:${token}`,
  keepData: "erase:keep",
  /** Khách nói bằng câu thường muốn ngừng nhận tin/gặp nhân viên: chọn lại bằng nút (C-WA-3, C-WA-6). */
  channel: (choice: ChannelChoice) => `channel:${choice}`,
  /** Xem và chọn món bằng nút (Telegram, browse-flow.ts). */
  nav: (to: NavTarget) => `nav:${to}`,
  category: (id: string, page: number) => `cat:${id}:${page}`,
  item: (id: string, quantity: number) => `item:${id}:${quantity}`,
  reorder: (orderId: string) => `reorder:${orderId}`,
  /** "Đặt lại đơn này" trong tin báo đơn hoàn tất: như `reorder`, nhưng tin báo đó được giữ lại. */
  again: (orderId: string) => `again:${orderId}`,
  /** Một trang nút "Bỏ …" của giỏ. */
  cart: (page: number) => `cart:${page}`,
  /** Bớt một dòng trong giỏ: `keep` là số phần giữ lại, 0 là bỏ hết. */
  line: (id: string, keep: number) => `line:${id}:${keep}`,
  /** "Chọn món khác" trên thẻ món: bỏ đúng đề xuất của thẻ đó rồi mở lại thực đơn. */
  other: (id: string) => `other:${id}`,
  /** Thông tin nhận hàng khách cho lưu (Telegram, checkout-flow.ts). */
  savedContact: (choice: SavedContactChoice, token: string) => `contact:${choice}:${token}`,
  /** "Lưu cho lần sau": mang mã của đơn trong lời mời, để nút cũ không lưu nhầm thông tin của đơn đặt sau đó. */
  saveContact: (orderId: string) => `contact:save:${orderId}`,
  /** Chọn quán khi chốt đơn (Telegram, store-step.ts). */
  store: (id: string) => `store:${id}`,
  storeAreas: (page: number) => `store-areas:${page}`,
  storeArea: (key: string, page: number) => `store-area:${key}:${page}`,
} as const;

export type ChannelChoice = "stop" | "human" | "continue";

export type BrowseAction =
  | { kind: "nav"; to: NavTarget }
  | { kind: "category"; id: string; page: number }
  | { kind: "item"; id: string; quantity: number }
  | { kind: "cart"; page: number }
  | { kind: "line"; id: string; keep: number }
  | { kind: "reorder"; orderId: string; fromNotice?: true }
  | { kind: "other"; id: string };

const BROWSE_KINDS: ReadonlySet<string> = new Set<BrowseAction["kind"]>(["nav", "category", "item", "cart", "line", "reorder", "other"]);
export const isBrowseAction = (action: ButtonAction): action is BrowseAction => BROWSE_KINDS.has(action.kind);

export type StoreAction =
  | { kind: "store"; id: string; tag?: string }
  | { kind: "storeAreas"; page: number; tag?: string }
  | { kind: "storeArea"; key: string; page: number; tag?: string };

export type ButtonAction =
  | BrowseAction
  | StoreAction
  | { kind: "savedContact"; choice: SavedContactChoice; token?: string }
  | { kind: "saveContact"; orderId: string }
  | { kind: "erase"; token: string }
  | { kind: "keepData" }
  | { kind: "reviewEdit"; token: string; choice: ReviewChoice }
  | { kind: "channel"; choice: ChannelChoice }
  | { kind: "confirm"; id: string }
  | { kind: "skip"; id: string }
  | { kind: "checkout" }
  | { kind: "cancelCheckout"; token?: string }
  | { kind: "fulfillment"; value: "pickup" | "delivery"; token?: string }
  | { kind: "profileName"; token?: string }
  | { kind: "nameDung"; token?: string }
  | { kind: "order"; token: string };

export function parseButton(replyId: string | undefined): ButtonAction | null {
  if (!replyId) return null;
  const separator = replyId.indexOf(":");
  const kind = separator < 0 ? replyId : replyId.slice(0, separator);
  const value = separator < 0 ? "" : replyId.slice(separator + 1);
  if (kind === "review-edit") {
    const [token, selection, extra] = value.split(":");
    const choice = REVIEW_CHOICES.find((candidate) => candidate === selection);
    return UUID.test(token) && choice && extra === undefined ? { kind: "reviewEdit", token, choice } : null;
  }
  if (kind === "cat" || kind === "item" || kind === "line") {
    const [id, amount, extra] = value.split(":");
    if (!RECORD_ID.test(id) || !/^\d{1,3}$/.test(amount ?? "") || extra !== undefined) return null;
    if (kind === "cat") return { kind: "category", id, page: Number(amount) };
    return kind === "item" ? { kind: "item", id, quantity: Number(amount) } : { kind: "line", id, keep: Number(amount) };
  }
  if (kind === "cart" && /^\d{1,3}$/.test(value)) return { kind: "cart", page: Number(value) };
  if (kind === "nav") {
    const to = NAV_TARGETS.find((candidate) => candidate === value);
    return to ? { kind: "nav", to } : null;
  }
  if (kind === "contact") {
    const orderId = value.startsWith("save:") ? value.slice("save:".length) : "";
    if (RECORD_ID.test(orderId)) return { kind: "saveContact", orderId };
    const [selection, token, extra] = value.split(":");
    const choice = SAVED_CONTACT_CHOICES.find((candidate) => candidate === selection);
    if (!choice || extra !== undefined) return null;
    if (token === undefined) return { kind: "savedContact", choice }; // Nút cũ chỉ được mời xem lại.
    return UUID.test(token) ? { kind: "savedContact", choice, token } : null;
  }
  if (kind === "store" || kind === "store-areas" || kind === "store-area") {
    // Vẫn nhận ra nút cũ thiếu mã để mời khách tiếp tục từ đúng bản nháp.
    const parts = value.split(":");
    const key = kind === "store-area" ? parts.shift() : undefined;
    const [target, tag, extra] = parts;
    if (extra !== undefined || (tag !== undefined && !STORE_TAG.test(tag))) return null;
    if (kind === "store") return UUID.test(target) ? { kind, id: target, tag } : null;
    if (!PAGE.test(target)) return null;
    const page = Number(target);
    if (kind === "store-areas") return { kind: "storeAreas", page, tag };
    return key && AREA_KEY.test(key) ? { kind: "storeArea", key, page, tag } : null;
  }
  if (kind === "reorder" && RECORD_ID.test(value)) return { kind: "reorder", orderId: value };
  if (kind === "again" && RECORD_ID.test(value)) return { kind: "reorder", orderId: value, fromNotice: true };
  if (kind === "other" && UUID.test(value)) return { kind: "other", id: value };
  if (kind === "confirm" && UUID.test(value)) return { kind: "confirm", id: value };
  if (kind === "skip" && UUID.test(value)) return { kind: "skip", id: value };
  if (kind === "order" && UUID.test(value)) return { kind: "order", token: value };
  if (replyId === BUTTON.keepData) return { kind: "keepData" };
  if (kind === "erase" && UUID.test(value)) return { kind: "erase", token: value };
  if (replyId === BUTTON.checkout) return { kind: "checkout" };
  // Nút cũ không có mã vẫn được nhận diện để hướng dẫn khách tiếp tục, không dùng để huỷ.
  if (replyId === BUTTON.cancelCheckout) return { kind: "cancelCheckout" };
  if (replyId.startsWith(BUTTON.cancelCheckout + ":")) {
    const token = replyId.slice(BUTTON.cancelCheckout.length + 1);
    return UUID.test(token) ? { kind: "cancelCheckout", token } : null;
  }
  if (kind === "fulfillment" || kind === "name") {
    const [choice, token, extra] = value.split(":");
    // Nút gửi trước khi nâng cấp chỉ dùng để nhắc khách quay lại bước hiện tại.
    if (extra !== undefined || (token !== undefined && !UUID.test(token))) return null;
    if (kind === "fulfillment" && (choice === "pickup" || choice === "delivery"))
      return { kind, value: choice, token };
    if (kind === "name" && choice === "profile") return { kind: "profileName", token };
    if (kind === "name" && choice === "dung") return { kind: "nameDung", token };
    return null;
  }
  if (kind === "channel" && (value === "stop" || value === "human" || value === "continue")) return { kind: "channel", choice: value };
  return null;
}

/**
 * Đề xuất thay đổi giỏ kèm nút. Nội dung nút luôn có tóm tắt của server (nguồn đúng về món, số lượng, giá);
 * câu của agent đứng trước nếu chưa chứa đủ tóm tắt đó. Luôn kèm dòng "Giá demo, chưa thanh toán." (C-BR-5).
 */
export function proposalMessage(reply: string, pending: { id: string; summary: string[] }): OutboundMessage {
  const summary = pending.summary.map((line) => "- " + line).join("\n");
  const covered = pending.summary.every((line) => reply.includes(line));
  const body = covered ? reply.trim() : `${reply.trim()}\n\nĐề xuất đang chờ bạn xác nhận:\n${summary}`.trim();
  const text = `${body}\n${DEMO_PRICE_NOTE}`;
  return {
    kind: "buttons",
    text,
    buttons: [
      { id: BUTTON.confirm(pending.id), title: "Xác nhận thao tác" },
      { id: BUTTON.skip(pending.id), title: "Bỏ qua" },
    ],
  };
}

/** Mở giỏ, nơi mỗi món có nút "Bỏ …" (Telegram, browse-flow.ts). */
export const EDIT_CART_BUTTON = { id: BUTTON.nav("cart"), title: "Bỏ món" };

/** Câu trả lời kèm nút "Chốt đơn" khi giỏ có món và không có đề xuất đang chờ; trên Telegram có thêm nút thêm món và bỏ món. */
export function withCheckoutButton(text: string, channel?: ChannelId): OutboundMessage {
  const checkout = { id: BUTTON.checkout, title: "Chốt đơn" };
  if (channel !== "telegram") return { kind: "buttons", text, buttons: [checkout] };
  return { kind: "buttons", text, buttons: [checkout, { id: BUTTON.nav("menu"), title: "Thêm món" }, EDIT_CART_BUTTON], rows: [3] };
}

export const CANCEL_CHECKOUT_BUTTON = { id: BUTTON.cancelCheckout, title: "Huỷ chốt đơn" };
