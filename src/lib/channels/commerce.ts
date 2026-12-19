import type { PendingConfirmation } from "@/lib/agent/confirmation";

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
}

/**
 * Các thao tác giỏ/đơn mà kênh chat cần ngoài agent. Local và AWS đều dùng service của ứng dụng
 * (local JSON hoặc DynamoDB), cùng kiểm tra như web: chữ ký giỏ, điều kiện cửa hàng, idempotency.
 */
export interface ChannelCommercePort {
  /** Giỏ hiện tại; null khi trống. */
  cart(userId: string): Promise<{ lines: ChannelCartLine[]; subtotal: number } | null>;
  /** Lời báo cho khách khi giỏ có món vừa hết hoặc đã ngừng bán (theo menu lúc này); undefined khi không có. */
  soldOut?(userId: string): Promise<string | undefined>;
  pendingConfirmation(userId: string): Promise<PendingConfirmation | null>;
  /** Như DELETE /api/chat: chỉ bỏ đúng đề xuất khách đang thấy. */
  skipProposal(userId: string, confirmationId: string): Promise<"skipped" | "changed" | "none">;
  /** Ném DomainError khi giỏ trống, có món vừa hết (ITEM_UNAVAILABLE), cửa hàng đóng hoặc chưa đủ tiền tối thiểu. */
  /** Ném DomainError mã PROMOTION_* khi mã không dùng được (hết hạn, chưa đạt tối thiểu…); giỏ và đơn không đổi. */
  quote(userId: string, fulfillment: "pickup" | "delivery", promotionCode?: string): Promise<ChannelQuote>;
  placeOrder(userId: string, input: {
    cartId: string; cartSignature: string; customerName: string; phone: string;
    fulfillment: "pickup" | "delivery"; address: string; idempotencyKey: string; expectedTotal: number; shopRevision: string;
    promotionCode?: string; promotionRevision?: string;
  }): Promise<{ orderId: string; total: number; status: string }>;
  /** false khi chạy chế độ chuyển khách sang website KFC (không nhận đơn xuống bếp). */
  orderingEnabled(): boolean;
}

/** Cổng dùng service container của ứng dụng (nạp khi cần, không nạp lúc import). */
export function servicesCommercePort(): ChannelCommercePort {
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
  return {
    async cart(userId) {
      const view = await (await load()).cartService.getCartView(userId);
      if (!view?.items.length) return null;
      return {
        lines: view.items.map((line) => ({ name: line.nameSnapshot, quantity: line.quantity, unitPrice: line.unitPrice })),
        subtotal: view.cart.subtotal,
      };
    },
    async soldOut(userId) {
      const view = await (await load()).cartService.getCartView(userId);
      return view?.items.length ? soldOutIn(view) : undefined;
    },
    pendingConfirmation: pendingOf,
    async skipProposal(userId, confirmationId) {
      const pending = await pendingOf(userId);
      if (!pending) return "none";
      if (pending.id !== confirmationId) return "changed";
      const { invalidateProposal } = await import("@/lib/server/invalidate-proposal");
      await invalidateProposal(userId);
      return "skipped";
    },
    async quote(userId, fulfillment, promotionCode) {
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
