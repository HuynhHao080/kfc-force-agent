"use client";

import type { ReactNode } from "react";
import { AssistantUsage } from "@/components/storefront/assistant-usage";
import type { PendingConfirmation } from "@/lib/agent/confirmation";
import { orderStatusLabels } from "@/lib/order-workflow";
import { money, type ChatTurn } from "@/lib/storefront-types";
import type { AssistantUsage as Usage } from "@/lib/types/assistant-status";
import type { Order } from "@/lib/types/order";
import { ChatWindow } from "./chat-window";
import { ProposalCard } from "./proposal-card";

/** Orders still moving through the kitchen; their status is shown in the conversation (#25). */
export const activeOrders = (orders: Order[]) =>
  orders.filter((order) => order.status !== "COMPLETED" && order.status !== "CANCELLED");

const orderCode = (order: Order) => `#${order.id.slice(-8).toUpperCase()}`;

/**
 * Ordering by conversation (#25): the chat is the page. Proposals are confirmed in the
 * conversation with the same token rules as before; the cart and checkout stay one tap away.
 * Prices, totals and order status come from the server views the storefront already loads.
 */
export function ConversationView({
  messages,
  usage,
  pending,
  busy,
  disabled,
  readOnlyLlm,
  shopMessage,
  shopOpen,
  cartCount,
  cartTotal,
  orders,
  checkoutDisabled,
  checkout,
  onSend,
  onConfirm,
  onDismiss,
  onChooseProduct,
  onViewProduct,
  onOpenCart,
  onCheckout,
  onOpenOrder,
  onOpenMenu,
}: {
  messages: ChatTurn[];
  usage?: Usage;
  pending: PendingConfirmation | null;
  busy: boolean;
  disabled: boolean;
  readOnlyLlm?: boolean;
  shopMessage?: string;
  shopOpen: boolean;
  cartCount: number;
  cartTotal: number;
  orders: Order[];
  checkoutDisabled: boolean;
  checkout?: ReactNode;
  onSend: (message: string) => void;
  onConfirm: () => void;
  onDismiss: () => void;
  onChooseProduct?: (id: string) => void;
  onViewProduct?: (id: string) => void;
  onOpenCart: () => void;
  onCheckout: () => void;
  onOpenOrder: (id: string) => void;
  onOpenMenu: () => void;
}) {
  const active = activeOrders(orders);
  const chatDisabled = disabled || !!checkout;
  return (
    <section className="panel conversation-view" aria-labelledby="conversation-title">
      <div className="conversation-heading">
        <span className="assistant-avatar" aria-hidden="true">✦</span>
        <div>
          <h1 id="conversation-title">Đặt món</h1>
          <p role="status">
            <i className={shopOpen ? "green-dot" : "closed-dot"} aria-hidden="true" />{" "}
            {busy ? "Trợ lý đang trả lời…" : shopMessage ?? "Nhắn món bạn muốn, mình lo phần còn lại"}
          </p>
          {usage && <AssistantUsage usage={usage} />}
        </div>
        <button type="button" className="text-button" onClick={onOpenMenu}>
          Xem thực đơn
        </button>
      </div>
      <ChatWindow
        inputId="conversation-message"
        messages={messages}
        onSendMessage={onSend}
        isLoading={busy}
        disabled={chatDisabled}
        onChooseProduct={onChooseProduct}
        onViewProduct={onViewProduct}
        readOnlyLlm={readOnlyLlm}
        beforeInput={
          checkout ?? (
          <div className="conversation-cart" role="region" aria-label="Giỏ hàng">
            <button type="button" className="conversation-cart-summary" onClick={onOpenCart} disabled={chatDisabled}>
              <span>Giỏ hàng · {cartCount} món</span>
              <strong>{money(cartTotal)}</strong>
            </button>
            <button id="conversation-checkout-button" type="button" className="button primary" onClick={onCheckout} disabled={chatDisabled || checkoutDisabled || cartCount === 0}>
              Chốt đơn
            </button>
          </div>
          )
        }
      >
        {pending && (
          <ProposalCard className="pending-action conversation-card" pending={pending} disabled={chatDisabled || busy}
            onConfirm={onConfirm} onDismiss={onDismiss} />
        )}
        {active.map((order) => (
          <div key={order.id} className="conversation-card order-status-card" role="status">
            <div>
              <strong>Đơn {orderCode(order)}</strong>
              <span className="status-badge">{orderStatusLabels[order.status]}</span>
            </div>
            <p className="small muted">
              {order.fulfillment === "delivery" ? "Giao hàng" : "Nhận tại cửa hàng"} · {money(order.total)}
            </p>
            <button type="button" className="text-button" onClick={() => onOpenOrder(order.id)}>
              Xem chi tiết đơn
            </button>
          </div>
        ))}
      </ChatWindow>
      <div className="quick-prompts" aria-label="Gợi ý nhanh">
        <button disabled={chatDisabled || busy} onClick={() => onSend("Gợi ý giúp mình món cho 2 người dưới 200k")}>Gợi ý theo ngân sách</button>
        <button disabled={chatDisabled || busy} onClick={() => onSend("Xem giỏ hàng")}>Kiểm tra giỏ</button>
        <button disabled={chatDisabled || busy} onClick={() => onSend("Đặt lại như lần trước")}>Đặt lại như lần trước</button>
      </div>
    </section>
  );
}
