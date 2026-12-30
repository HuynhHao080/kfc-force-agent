import type { PendingConfirmation } from "@/lib/agent/confirmation";
import type { OrderStatus } from "@/lib/types/order";
import type { Promotion } from "@/lib/types/promotion";
import type { StoreView } from "@/lib/types/store";
import { DomainError } from "@/lib/domain-error";
import { withUserLock } from "@/lib/server/user-lock";
import { SHOP_ORDER_GATE } from "@/lib/services/shop-service";
import { channelOfCustomerId } from "./channel-ids";

export interface ChannelCartLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface ChannelQuote {
  cartId: string;
  cartSignature: string;
  lines: ChannelCartLine[];
  subtotal: number;
  /** Tiền giảm của mã đã áp (0 nếu không có mã). */
  discount: number;
  /** Mã đã áp, do PromotionService kiểm; `revision` gửi kèm khi đặt đơn để checkout kiểm lại. */
  promotion?: { code: string; title: string; revision: string };
  deliveryFee: number;
  total: number;
  /** Revision điều kiện cửa hàng khách đã xem; checkout từ chối nếu cửa hàng đổi điều kiện sau đó. */
  shopRevision: string;
  /** Quán của đơn, đọc từ server; `revision` gửi kèm khi đặt đơn để checkout kiểm lại. */
  store?: { id: string; name: string; address: string; revision: string };
}

/** Đề xuất vừa lưu và tổng giỏ nếu khách xác nhận, hoặc lý do server từ chối (câu cho khách). */
export type ProposalResult = { pending: PendingConfirmation; cartTotal: number } | { refused: string };

/** Xem và chọn món bằng nút (Telegram). Chỉ đọc, trừ `propose`/`reduce`/`reorder`: ba hàm này lưu đề xuất chờ xác nhận, không đổi giỏ. */
export interface ChannelBrowsePort {
  /** Nhóm món còn món bán được, theo thứ tự của cửa hàng. */
  menu(): Promise<{ id: string; name: string; items: { id: string; name: string; price: number; description?: string }[] }[]>;
  /** Tên mọi món, kể cả món tạm hết, để nhận ra tên món khách gõ. */
  dishNames?(): Promise<string[]>;
  propose(userId: string, items: { itemId: string; quantity: number }[]): Promise<ProposalResult>;
  /** Bớt một dòng trong giỏ còn `keep` phần, 0 là bỏ cả dòng. */
  reduce(userId: string, lineId: string, keep: number): Promise<ProposalResult>;
  /** Đơn của chính khách, mới nhất trước. */
  orders(userId: string, limit: number): Promise<{ id: string; status: OrderStatus; total: number; items: { name: string; quantity: number }[] }[]>;
  reorder(userId: string, orderId: string): Promise<ProposalResult>;
  /** Thông tin nhận hàng và quán của một đơn, chỉ khi đơn là của khách này. */
  orderContact(userId: string, orderId: string): Promise<{ customerName: string; phone: string; address?: string; storeId?: string } | null>;
}

/**
 * Các thao tác giỏ/đơn mà kênh chat cần ngoài agent. Local và AWS đều dùng service của ứng dụng
 * (local JSON hoặc DynamoDB), cùng kiểm tra như web: chữ ký giỏ, điều kiện cửa hàng, idempotency.
 */
export interface ChannelCommercePort {
  /** Giỏ hiện tại; null khi trống. */
  cart(userId: string): Promise<{ lines: (ChannelCartLine & { id: string })[]; subtotal: number } | null>;
  /** Lời báo cho khách khi giỏ có món vừa hết hoặc đã ngừng bán (theo menu lúc này); undefined khi không có. */
  soldOut?(userId: string): Promise<string | undefined>;
  /** Mã giảm giá đang chạy, để trả lời khi khách hỏi giữa lúc chốt đơn. Chỉ đọc. */
  runningPromotions?(): Promise<Promotion[]>;
  /** Các quán demo đang bật kèm tình trạng lúc này. Chỉ đọc; không có hoặc rỗng thì không hỏi quán. */
  stores?(): Promise<StoreView[]>;
  pendingConfirmation(userId: string): Promise<PendingConfirmation | null>;
  /** Chỉ rút đề xuất huỷ còn hiệu lực của chính khách, không thay đổi đơn hoặc giỏ. */
  withdrawOrderCancel(userId: string, code?: string): Promise<"withdrawn" | "mismatch" | "none">;
  /** Như DELETE /api/chat: chỉ bỏ đúng đề xuất khách đang thấy. */
  skipProposal(userId: string, confirmationId: string): Promise<"skipped" | "changed" | "none">;
  /** Ném DomainError khi giỏ trống, có món vừa hết (ITEM_UNAVAILABLE), cửa hàng đóng hoặc chưa đủ tiền tối thiểu. */
  /** Ném DomainError mã PROMOTION_* khi mã không dùng được (hết hạn, chưa đạt tối thiểu…), STORE_UNAVAILABLE khi quán không nhận đơn; giỏ và đơn không đổi. */
  quote(userId: string, fulfillment: "pickup" | "delivery", promotionCode?: string, storeId?: string): Promise<ChannelQuote>;
  placeOrder(userId: string, input: {
    cartId: string; cartSignature: string; customerName: string; phone: string;
    fulfillment: "pickup" | "delivery"; address: string; idempotencyKey: string; expectedTotal: number; shopRevision: string;
    promotionCode?: string; promotionRevision?: string; storeId?: string; storeRevision?: string;
  }): Promise<{ orderId: string; total: number; status: string }>;
  /** false khi chạy chế độ chuyển khách sang website KFC (không nhận đơn xuống bếp). */
  orderingEnabled(): boolean;
  browse?: ChannelBrowsePort;
}

/** Cổng dùng service container của ứng dụng (nạp khi cần, không nạp lúc import). */
export function servicesCommercePort(): ChannelCommercePort & { browse: ChannelBrowsePort } {
  const load = () => import("@/lib/agent/agent-core").then((module) => module.services);
  const pendingOf = async (userId: string) => {
    const services = await load();
    const { activeConfirmation } = await import("@/lib/agent/confirmation");
    const session = await services.sessionService.getActiveSession(userId);
    const saved = session ? await services.sessionService.getConversationContext(session.id) : null;
    return activeConfirmation(saved?.context);
  };
  /** Món trong giỏ không còn bán được theo menu hiện tại (nhân viên vừa báo hết, hoặc món đã ngừng bán). */
  const soldOutIn = async (view: { items: { menuItemId: string; nameSnapshot: string }[] }) => {
    const [services, { soldOutNotice, unavailableItems }] = await Promise.all([load(), import("@/lib/sold-out")]);
    const menu = await services.menuService.getMenuItems();
    const unavailable = unavailableItems(view.items.map((line) => line.menuItemId), menu,
      new Map(view.items.map((line) => [line.menuItemId, line.nameSnapshot])));
    return unavailable.length
      ? soldOutNotice(unavailable, menu, "Giỏ có món chưa đặt được: ", "Bạn nhắn để bỏ hoặc đổi món đó, rồi bấm “Chốt đơn” lại nhé.")
      : undefined;
  };
  /** Đề xuất nằm trong phiên chat của khách; khách bấm nút trước khi nhắn chữ thì chưa có phiên. */
  const sessionIdOf = async (userId: string) => {
    const { sessionService } = await load();
    const active = await sessionService.getActiveSession(userId);
    if (active) return active.id;
    const now = new Date().toISOString();
    const session = { id: `session_${Date.now()}_${userId}`, userId, platform: channelOfCustomerId(userId) ?? "web" as const, status: "ACTIVE" as const, createdAt: now, updatedAt: now };
    await sessionService.createSession(session);
    return session.id;
  };
  const propose: ChannelBrowsePort["propose"] = async (userId, items) => {
    const { proposeMenuItems } = await import("@/lib/agent/agent-core");
    return proposeMenuItems(userId, await sessionIdOf(userId), items);
  };
  const browse: ChannelBrowsePort = {
    async menu() {
      const { menuService } = await load();
      const [categories, items] = await Promise.all([menuService.getActiveCategories(), menuService.getAvailableMenuItems()]);
      return [...categories].sort((a, b) => a.displayOrder - b.displayOrder).flatMap((category) => {
        const own = items.filter((item) => item.categoryId === category.id);
        return own.length ? [{ id: category.id, name: category.name, items: own.map(({ id, name, price, description }) => ({ id, name, price, ...(description ? { description } : {}) })) }] : [];
      });
    },
    async dishNames() {
      return (await (await load()).menuService.getMenuItems()).map((item) => item.name);
    },
    propose,
    async reduce(userId, lineId, keep) {
      const { proposeCartReduction } = await import("@/lib/agent/agent-core");
      return proposeCartReduction(userId, await sessionIdOf(userId), lineId, keep);
    },
    async orders(userId, limit) {
      const { orderService } = await load();
      const latest = [...await orderService.getUserOrders(userId)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
      return Promise.all(latest.map(async (order) => ({
        id: order.id, status: order.status, total: order.total,
        items: (await orderService.getOrderItems(order.id)).map((line) => ({ name: line.nameSnapshot, quantity: line.quantity })),
      })));
    },
    async reorder(userId, orderId) {
      try {
        // Cùng kiểm tra với "đặt lại" trên web: đúng chủ đơn, giỏ đang trống, món còn bán. Giá lấy theo thực đơn hiện tại.
        const { items } = await (await load()).reorderService.preview(userId, orderId);
        return await propose(userId, items.map((line) => ({ itemId: line.menuItemId, quantity: line.quantity })));
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        return { refused: error.message };
      }
    },
    async orderContact(userId, orderId) {
      const order = await (await load()).orderService.getOrderById(orderId);
      if (!order || order.userId !== userId || !order.customerName || !order.phone) return null;
      const address = order.fulfillment === "delivery" && typeof order.shippingAddress?.address === "string" ? order.shippingAddress.address.trim() : "";
      return { customerName: order.customerName, phone: order.phone, ...(address ? { address } : {}), ...(order.store?.id ? { storeId: order.store.id } : {}) };
    },
  };
  return {
    browse,
    async cart(userId) {
      const view = await (await load()).cartService.getCartView(userId);
      if (!view?.items.length) return null;
      return {
        lines: view.items.map((line) => ({ id: line.id, name: line.nameSnapshot, quantity: line.quantity, unitPrice: line.unitPrice })),
        subtotal: view.cart.subtotal,
      };
    },
    async soldOut(userId) {
      const view = await (await load()).cartService.getCartView(userId);
      return view?.items.length ? soldOutIn(view) : undefined;
    },
    async runningPromotions() {
      return (await load()).promotionService.running();
    },
    async stores() {
      return (await load()).storeService.active();
    },
    pendingConfirmation: pendingOf,
    async withdrawOrderCancel(userId, code) {
      const { sessionService } = await load();
      const { activeConfirmation } = await import("@/lib/agent/confirmation");
      const { readPendingOrderCancel } = await import("@/lib/agent/order-cancel");
      const { orderCode } = await import("./checkout-flow");
      // Cùng khoá với lúc xác nhận. Đọc lại trong khoá, không dùng đề xuất từ lượt trước.
      return withUserLock(SHOP_ORDER_GATE, async () => {
        const session = await sessionService.getActiveSession(userId);
        if (!session) return "none";
        const saved = await sessionService.getConversationContext(session.id);
        const context = saved?.context;
        const confirmation = activeConfirmation(context);
        const pending = readPendingOrderCancel(context);
        if (!confirmation || !pending || pending.confirmationId !== confirmation.id) return "none";
        if (Array.isArray(context?.pendingActions) && context.pendingActions.length) return "none";
        if (code && code !== orderCode(pending.orderId)) return "mismatch";
        await sessionService.saveConversationContext({
          sessionId: session.id,
          context: { ...context, pendingOrderCancel: null, pendingConfirmation: null },
          updatedAt: new Date().toISOString(),
        });
        return "withdrawn";
      });
    },
    async skipProposal(userId, confirmationId) {
      const pending = await pendingOf(userId);
      if (!pending) return "none";
      if (pending.id !== confirmationId) return "changed";
      const { invalidateProposal } = await import("@/lib/server/invalidate-proposal");
      await invalidateProposal(userId);
      return "skipped";
    },
    async quote(userId, fulfillment, promotionCode, storeId) {
      const services = await load();
      const { CartDomainError } = await import("@/lib/services/cart-service");
      const view = await services.cartService.getCartView(userId);
      if (!view?.items.length) throw new CartDomainError("EMPTY_CART", "Giỏ hàng đang trống.");
      // Không đưa nút "Đặt đơn" cho giỏ có món vừa hết: checkout sẽ từ chối và khách bị vòng lại đúng bước này.
      const soldOut = await soldOutIn(view);
      if (soldOut) throw new CartDomainError("ITEM_UNAVAILABLE", soldOut);
      // Lấy điều kiện cửa hàng hiện tại; checkout sau đó kiểm lại đúng revision này.
      const shop = await services.shopService.view();
      const terms = await services.shopService.checkoutTerms(fulfillment, view.cart.subtotal, shop.settings.revision);
      const deliveryFee = fulfillment === "delivery" ? terms.deliveryFee : 0;
      const store = storeId ? await services.storeService.orderTerms(storeId, fulfillment) : undefined;
      // Cùng phép tính với checkout: giảm trên tạm tính, không trừ vào phí giao.
      const promotion = promotionCode ? await services.promotionService.evaluate(promotionCode, view.cart.subtotal) : undefined;
      const discount = promotion?.discount ?? 0;
      return {
        cartId: view.cart.id,
        cartSignature: view.signature,
        lines: view.items.map((line) => ({ name: line.nameSnapshot, quantity: line.quantity, unitPrice: line.unitPrice })),
        subtotal: view.cart.subtotal,
        discount,
        ...(promotion ? { promotion: { code: promotion.code, title: promotion.title, revision: promotion.revision } } : {}),
        deliveryFee,
        total: view.cart.subtotal - discount + deliveryFee,
        shopRevision: terms.revision,
        ...(store ? { store: { id: store.id, name: store.name, address: store.address, revision: store.revision } } : {}),
      };
    },
    async placeOrder(userId, input) {
      const services = await load();
      const { createOrderSchema } = await import("@/lib/validation/order");
      // Cùng schema với POST /api/orders: tên, số điện thoại Việt Nam, địa chỉ giao hàng, xác nhận.
      const order = await services.checkoutService.checkout(userId, createOrderSchema.parse({ ...input, note: "", confirm: true }));
      const { invalidateProposal } = await import("@/lib/server/invalidate-proposal");
      await invalidateProposal(userId);
      return { orderId: order.id, total: order.total, status: order.status };
    },
    orderingEnabled: () => process.env.KFC_PURCHASE_ASSISTANT !== "1",
  };
}
