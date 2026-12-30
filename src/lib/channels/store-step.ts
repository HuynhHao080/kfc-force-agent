import { createHash, createHmac, randomUUID } from "node:crypto";
import { normalizeVietnamese } from "@/lib/menu-search";
import { accepts, distanceLabel, nearestStores, NEAREST_COUNT, offers, openingLabel, type Fulfillment, type GeoPoint } from "@/lib/store-distance";
import { storeLines } from "@/lib/store-question";
import type { Store, StoreView } from "@/lib/types/store";
import { buttonGrid, paged, type Button } from "./button-grid";
import type { FlowContext, FlowResult } from "./checkout-flow";
import { BUTTON, CANCEL_CHECKOUT_BUTTON, type StoreAction } from "./messages";
import type { CheckoutDraft, OutboundMessage } from "./types";

/**
 * Bước chọn quán khi chốt đơn trên Telegram (R-STORE-03): máy chủ xếp và kiểm quán, khách là người chọn, AI không tham gia.
 * Chưa bật quán nào thì không có bước này.
 */

export const SHARE_LOCATION = "Gửi vị trí của tôi";
export const BY_AREA: Button = { id: BUTTON.storeAreas(0), title: "Chọn theo khu vực" };

// 20 ký tự để cả nút dài nhất (store:<uuid>:<mã>) chỉ cần 63 byte trên Telegram.
// Mỗi danh sách có khoá riêng. Gắn mã với từng nút để không cần giữ danh sách quán gần khách.
const storeTag = (key: string, id: string) => createHmac("sha256", key).update(id).digest("base64url").slice(0, 20);

export function storeListPrompt(draft: CheckoutDraft, list: OutboundMessage, ...before: OutboundMessage[]): FlowResult {
  const storePromptKey = randomUUID();
  const reply = list.kind !== "buttons" ? list : {
    ...list,
    buttons: list.buttons.map((button) => button.id === BUTTON.cancelCheckout ? button : {
      ...button, id: `${button.id}:${storeTag(storePromptKey, button.id)}`,
    }),
  };
  return { patch: { checkout: { ...draft, storePromptKey } }, replies: [...before, reply] };
}

export function matchesStorePrompt(draft: CheckoutDraft, action: StoreAction): boolean {
  if (draft.step !== "store" || !draft.storePromptKey || !action.tag) return false;
  const id = action.kind === "store" ? BUTTON.store(action.id)
    : action.kind === "storeAreas" ? BUTTON.storeAreas(action.page) : BUTTON.storeArea(action.key, action.page);
  return action.tag === storeTag(draft.storePromptKey, id);
}

export type StoreDecision =
  /** Chưa bật quán nào, hoặc kênh khác Telegram: đơn vào điểm nhận món chung. */
  | { kind: "general" }
  /** `several`: khách có quán khác để đổi. `note`: đơn chuyển sang quán này vì quán khách muốn không nhận đơn. */
  | { kind: "store"; store: Store; several: boolean; note?: string }
  | { kind: "ask"; note?: string }
  | { kind: "no_method"; message: string }
  | { kind: "all_closed"; message: string };

export const activeStores = async (ctx: FlowContext): Promise<StoreView[]> =>
  ctx.state.channel === "telegram" ? (await ctx.commerce.stores?.()) ?? [] : [];

const methodName = (fulfillment: Fulfillment) => (fulfillment === "pickup" ? "nhận tại quán" : "giao hàng");

/** Vì sao quán khách muốn không dùng được. Quán đang ẩn không có trong danh sách nên không nêu tên. */
function whyNot(views: StoreView[], id: string, fulfillment: Fulfillment, remembered: boolean): string {
  const view = views.find(({ store }) => store.id === id);
  if (!view) return `${remembered ? "Quán lần trước của bạn" : "Quán bạn chọn"} không còn nhận đơn.`;
  const reason = offers(view, fulfillment) ? openingLabel(view) : `đang tắt hình thức ${methodName(fulfillment)}`;
  return remembered ? `Lần trước bạn chọn ${view.store.name}: ${reason}.` : `${view.store.name} ${reason}.`;
}

/**
 * Đơn này thuộc quán nào, hay phải hỏi khách. Đọc lại tình trạng quán ở mỗi bước chốt đơn.
 * `remembered`: quán trong thông tin đã lưu, chỉ dùng khi khách chưa chọn quán cho đơn này.
 */
export async function decideStore(ctx: FlowContext, draft: CheckoutDraft & { fulfillment: Fulfillment }, remembered?: string): Promise<StoreDecision> {
  const { fulfillment } = draft, wanted = draft.storeId ?? remembered;
  const views = await activeStores(ctx);
  if (!views.length) return { kind: "general" };
  const offered = views.filter((view) => offers(view, fulfillment));
  if (!offered.length) return { kind: "no_method", message: `Các quán đang tắt hình thức ${methodName(fulfillment)}. Bạn chọn cách khác nhé.` };
  const open = offered.filter((view) => accepts(view, fulfillment));
  if (!open.length) return { kind: "all_closed", message: [
    "Hiện chưa có quán nào nhận đơn:",
    ...storeLines(offered, (view) => `${view.store.name}: ${openingLabel(view)}`),
    "Giỏ hàng vẫn giữ nguyên; bạn chốt đơn lại khi quán mở cửa nhé.",
  ].join("\n") };
  const several = offered.length > 1, found = open.find(({ store }) => store.id === wanted);
  if (found) return { kind: "store", store: found.store, several };
  const note = wanted ? whyNot(views, wanted, fulfillment, !draft.storeId) : undefined;
  return several ? { kind: "ask", note } : { kind: "store", store: open[0].store, several, note };
}

/** Phiên bản của câu xin phép dưới đây, ghi cùng sự kiện `LOCATION_CONSENT`. Sửa câu thì phải đổi phiên bản và giữ câu cũ trong docs/compliance.md (C-DP-9). */
export const LOCATION_CONSENT_VERSION = "vi-tri-3";

/** Câu hỏi quán, kèm lời xin phép dùng vị trí đứng ngay cạnh nút gửi vị trí. */
export const askStore = (fulfillment: Fulfillment, note?: string): OutboundMessage => ({
  kind: "buttons",
  text: [
    ...(note ? [note] : []),
    fulfillment === "pickup" ? "Bạn muốn nhận ở quán nào?" : "Quán nào giao cho bạn?",
    `Bấm “${SHARE_LOCATION}” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, `
      + "không lưu và không gửi cho AI. Không gửi được hoặc không muốn gửi thì bạn chọn theo khu vực nhé.",
  ].join("\n"),
  buttons: [BY_AREA, CANCEL_CHECKOUT_BUTTON],
  requestLocation: SHARE_LOCATION,
});

/**
 * Khách gõ câu trên nút gửi vị trí thay vì bấm, ví dụ khi nút chưa bấm được (gặp trên Telegram Web ngày 24/12/2026).
 * Chỉ nhận khi cả tin là câu đó, để địa chỉ hay câu khác có chữ "vị trí" không bị hiểu nhầm.
 */
const PERSON = "(?:minh|toi|em|anh|chi)";
const LOCATION_REQUEST = new RegExp(`^(?:(?:cho )?${PERSON} )?(?:muon )?(?:gui|chia se) (?:vi tri|dinh vi)(?: (?:cua )?${PERSON})?(?: (?:nhe|nha|di|a))?$`);
export const asksToShareLocation = (value: string) => LOCATION_REQUEST.test(normalizeVietnamese(value));

/** Khoá của khu vực trong id nút: theo tên, không theo thứ tự, nên nút cũ không bao giờ mở nhầm khu vực khác. */
export const areaKey = (area: string) => createHash("sha256").update(normalizeVietnamese(area)).digest("hex").slice(0, 12);

function areasOf(views: StoreView[]) {
  const areas = new Map<string, { key: string; name: string; views: StoreView[] }>();
  for (const view of views) {
    const key = areaKey(view.store.area), known = areas.get(key);
    if (known) known.views.push(view);
    else areas.set(key, { key, name: view.store.area, views: [view] });
  }
  return [...areas.values()];
}

/** Danh sách khu vực, hoặc các quán của khu vực `key`. Chỉ có một khu vực thì vào thẳng các quán; khu vực không còn thì về danh sách. */
export function areaList(views: StoreView[], fulfillment: Fulfillment, page: number, key?: string): OutboundMessage {
  const areas = areasOf(views.filter((view) => offers(view, fulfillment)));
  const area = areas.length === 1 ? areas[0] : areas.find((entry) => entry.key === key);
  if (!area) {
    const { shown, label, moves } = paged(areas, key ? 0 : page, BUTTON.storeAreas);
    return buttonGrid(`${key ? "Khu vực này không còn. " : ""}Bạn chọn khu vực nhé${label}.`, [
      ...shown.map((entry) => [{ id: BUTTON.storeArea(entry.key, 0), title: `${entry.name} (${entry.views.length} quán)` }]), moves, [CANCEL_CHECKOUT_BUTTON],
    ]);
  }
  const { shown, label, moves } = paged(area.views, page, (to) => BUTTON.storeArea(area.key, to));
  return buttonGrid([
    `Các quán ở ${area.name}${label}:`,
    ...shown.map((view) => `• ${storeLine(view)}`),
    ...(area.views.some((view) => accepts(view, fulfillment)) ? [] : ["Khu vực này chưa có quán nào đang nhận đơn."]),
  ].join("\n"), [
    ...pickButtons(shown, fulfillment), moves,
    areas.length > 1 ? [{ id: BUTTON.storeAreas(0), title: "Chọn khu vực khác" }] : [], [CANCEL_CHECKOUT_BUTTON],
  ]);
}

/** Các quán gần khách nhất. Toạ độ và khoảng cách chỉ nằm trong tin gửi cho khách, không được ghi lại. */
export function nearestList(views: StoreView[], point: GeoPoint, fulfillment: Fulfillment): OutboundMessage {
  const nearest = nearestStores(views, point, fulfillment);
  return buttonGrid([
    nearest.length > NEAREST_COUNT
      ? `${NEAREST_COUNT} quán gần bạn nhất chưa nhận đơn, nên mình thêm quán gần nhất đang nhận đơn. Khoảng cách tính theo đường chim bay:`
      : `${nearest.length} quán gần bạn nhất, tính theo đường chim bay:`,
    ...nearest.map(({ view, km }, index) => `${index + 1}. ${storeLine(view, distanceLabel(km))}`),
  ].join("\n"), [...pickButtons(nearest.map(({ view }) => view), fulfillment), [BY_AREA, CANCEL_CHECKOUT_BUTTON]]);
}

const storeLine = (view: StoreView, detail?: string) =>
  `${[view.store.name, ...(detail ? [detail] : []), openingLabel(view)].join(" · ")}\n   ${view.store.address}`;
/** Chỉ quán đang nhận đơn mới có nút. */
const pickButtons = (views: StoreView[], fulfillment: Fulfillment): Button[][] =>
  views.filter((view) => accepts(view, fulfillment)).map(({ store }) => [{ id: BUTTON.store(store.id), title: store.name }]);
