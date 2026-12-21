"use client";
import { useEffect, useRef, useState } from "react";
import type { ShopView } from "@/lib/types/shop";
import type { Basket } from "@/lib/storefront-types";
import { money } from "@/lib/storefront-types";
import type { Address } from "@/lib/types/user";
import type { CustomerProfile } from "@/lib/types/account";
import { formatSavedAddress } from "@/lib/address-format";
import type { AppliedPromotion, CheckoutQuote } from "@/lib/types/promotion";

export interface CheckoutInput {
  cartId: string;
  cartSignature: string;
  customerName: string;
  phone: string;
  fulfillment: "pickup" | "delivery";
  address: string;
  note: string;
  expectedTotal: number;
  confirm: true;
  shopRevision?: string;
  promotionCode?: string;
  promotionRevision?: string;
}
const checkoutSteps = ["Cách nhận món", "Thông tin nhận món", "Xem lại đơn"] as const;

export function CheckoutDialog({
  inConversation = false,
  basket,
  profile,
  savedAddresses,
  shop,
  busy,
  error,
  onClose,
  onSubmit,
  onQuote,
  onCheckOrder,
}: {
  inConversation?: boolean;
  basket: Basket;
  profile: CustomerProfile | null;
  savedAddresses: Address[];
  shop: ShopView | null;
  busy: boolean;
  error: string;
  onCheckOrder?: () => void;
  onClose: () => void;
  onSubmit: (input: CheckoutInput) => void;
  onQuote: (input: {
    cartId: string;
    cartSignature: string;
    fulfillment: "pickup" | "delivery";
    promotionCode: string;
    shopRevision?: string;
  }) => Promise<CheckoutQuote>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const reviewConfirmation = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const initialAddress = savedAddresses.find((entry) => entry.isDefault);
  const startsWithDelivery = !!shop && !shop.availability.canPickup && shop.availability.canDelivery;
  const [selectedAddress, setSelectedAddress] = useState(
    initialAddress?.id ?? "",
  );
  const [customerName, setCustomerName] = useState(startsWithDelivery && initialAddress ? initialAddress.recipientName : profile?.fullName ?? "");
  const [phone, setPhone] = useState(startsWithDelivery && initialAddress ? initialAddress.phone : "");
  const [address, setAddress] = useState(
    initialAddress ? formatSavedAddress(initialAddress) : "",
  );
  const [note, setNote] = useState("");
  const appliedDelivery = useRef(startsWithDelivery);
  const [code, setCode] = useState("");
  const quoteContext = `${basket.cart?.id ?? ""}:${basket.signature ?? ""}:${shop?.settings.revision ?? ""}:${shop?.availability.canPickup}:${shop?.availability.canDelivery}`;
  const [appliedQuote, setAppliedQuote] = useState<{ promotion: AppliedPromotion; context: string } | null>(null);
  const applied = appliedQuote?.context === quoteContext ? appliedQuote.promotion : null;
  const setApplied = (promotion: AppliedPromotion | null) =>
    setAppliedQuote(promotion ? { promotion, context: quoteContext } : null);
  const [applying, setApplying] = useState(false);
  const applyingRef = useRef(false);
  const [promotionError, setPromotionError] = useState("");
  const clearReviewConfirmation = () => {
    // This checkbox is uncontrolled so the browser can enforce its required state.
    if (reviewConfirmation.current) reviewConfirmation.current.checked = false;
  };
  const applyAddress = (id: string) => {
    clearReviewConfirmation();
    setSelectedAddress(id);
    const selected = savedAddresses.find((entry) => entry.id === id);
    if (selected) {
      setCustomerName(selected.recipientName);
      setPhone(selected.phone);
      setAddress(formatSavedAddress(selected));
    } else setAddress("");
  };
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">(
    startsWithDelivery ? "delivery" : "pickup",
  );
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (inConversation) heading.current?.focus();
  }, [inConversation, step]);
  const deliveryFee = shop?.settings.deliveryFee ?? 15000;
  const allowed = !!shop && (fulfillment === "pickup" ? shop.availability.canPickup : shop.availability.canDelivery) && (basket.cart?.subtotal ?? 0) >= shop.settings.minimumSubtotal;
  const showFulfillment = !inConversation || step === 0;
  const showDetails = !inConversation || step === 1;
  const showReview = !inConversation || step === 2;
  const needsPromotion = !inConversation || step !== 0;
  const canContinue = !busy && !applying && allowed && basket.items.length > 0 && (!needsPromotion || !code.trim() || !!applied);
  const total =
    (basket.cart?.subtotal ?? 0) -
    (applied?.discount ?? 0) +
    (fulfillment === "delivery" ? deliveryFee : 0);
  const applyPromotion = async () => {
    if (applyingRef.current || busy) return;
    applyingRef.current = true;
    setApplying(true);
    setPromotionError("");
    setApplied(null);
    try {
      const quote = await onQuote({
        cartId: basket.cart?.id ?? "",
        cartSignature: basket.signature ?? "",
        fulfillment,
        promotionCode: code.trim().toUpperCase(),
        shopRevision: shop?.settings.revision,
      });
      setApplied(quote.promotion);
      setCode(quote.promotion?.code ?? "");
    } catch (e) {
      setPromotionError(
        e instanceof Error ? e.message : "Chưa áp dụng được mã.",
      );
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  };
  const form = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!canContinue || applyingRef.current || (showReview && !reviewConfirmation.current?.checked)) return;
          if (inConversation && step === 0) {
            setStep(1);
            return;
          }
          const fields = new FormData(event.currentTarget);
          const contact = showDetails ? {
            customerName: String(fields.get("customerName") ?? ""),
            phone: String(fields.get("phone") ?? ""),
            address: String(fields.get("address") ?? ""),
            note: String(fields.get("note") ?? ""),
          } : { customerName, phone, address: fulfillment === "delivery" ? address : "", note };
          if (inConversation && step === 1) {
            setCustomerName(contact.customerName);
            setPhone(contact.phone);
            setAddress(contact.address);
            setNote(contact.note);
            setStep(2);
            return;
          }
          onSubmit({
            cartId: basket.cart?.id ?? "",
            cartSignature: basket.signature ?? "",
            fulfillment,
            ...contact,
            expectedTotal: total,
            confirm: true,
            shopRevision: shop?.settings.revision,
            ...(applied
              ? {
                  promotionCode: applied.code,
                  promotionRevision: applied.revision,
                }
              : {}),
          });
        }}
      >
        <div className="section-heading">
          <div>
            <span className="eyebrow">{inConversation ? `Bước ${step + 1}/3` : "BƯỚC CUỐI CÙNG"}</span>
            <h2 id="checkout-title" ref={heading} tabIndex={inConversation ? -1 : undefined}>
              {inConversation ? checkoutSteps[step] : "Chốt đơn, lên món!"}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Đóng thanh toán"
            disabled={busy || applying}
            onClick={inConversation ? onClose : () => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        <p className="muted small">
          Đơn demo được lưu trong ứng dụng. Chưa gửi đến nhà hàng, chưa thu
          tiền.
        </p>
        <fieldset disabled={busy || applying || !basket.items.length} className="checkout-fields">
          <legend className="sr-only">Thông tin nhận món</legend>
          <label hidden={!showDetails}>
            Họ và tên
            <input
              name="customerName"
              disabled={!showDetails}
              value={customerName}
              onChange={(event) => {
                setCustomerName(event.target.value);
                clearReviewConfirmation();
              }}
              autoComplete="name"
              required
              minLength={2}
              maxLength={100}
              placeholder="Nguyễn Minh Anh"
            />
          </label>
          <label hidden={!showDetails}>
            Số điện thoại
            <input
              name="phone"
              disabled={!showDetails}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                clearReviewConfirmation();
              }}
              type="tel"
              autoComplete="tel"
              required
              pattern="(0|\+84)[0-9]{9}"
              placeholder="0901234567"
            />
          </label>
          <div
            className="fulfillment-toggle"
            role="group"
            aria-label="Cách nhận món"
            hidden={!showFulfillment}
          >
            <button
              type="button"
              disabled={!shop?.availability.canPickup}
              aria-pressed={fulfillment === "pickup"}
              onClick={() => setFulfillment("pickup")}
            >
              Tự đến lấy · miễn phí
            </button>
            <button
              type="button"
              disabled={!shop?.availability.canDelivery}
              aria-pressed={fulfillment === "delivery"}
              onClick={() => {
                setFulfillment("delivery");
                if (!appliedDelivery.current) {
                  appliedDelivery.current = true;
                  if (selectedAddress) applyAddress(selectedAddress);
                }
              }}
            >
              Giao tận nơi · {money(deliveryFee)}
            </button>
          </div>
          {showDetails && <>
          {fulfillment === "delivery" && (
            <>
              {!!savedAddresses.length && (
                <label>
                  Địa chỉ đã lưu
                  <select
                    value={selectedAddress}
                    onChange={(event) => applyAddress(event.target.value)}
                  >
                    <option value="">Nhập địa chỉ khác</option>
                    {savedAddresses.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label}
                        {entry.isDefault ? " · Mặc định" : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Địa chỉ giao hàng
                <textarea
                  name="address"
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value);
                    clearReviewConfirmation();
                  }}
                  autoComplete="street-address"
                  required
                  minLength={10}
                  maxLength={300}
                  placeholder="Số nhà, đường, phường/xã, tỉnh/thành phố"
                />
              </label>
            </>
          )}
          {fulfillment === "pickup" && shop && <p className="notice-box">Nhận món tại: {shop.settings.address}{shop.settings.phone ? " · " + shop.settings.phone : ""}</p>}
          <label>
            Ghi chú <span className="muted">(không bắt buộc)</span>
            <textarea
              name="note"
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                clearReviewConfirmation();
              }}
              maxLength={300}
              placeholder="Bạn muốn dặn thêm điều gì?"
            />
          </label>
          <div className="promotion-checkout">
            <label>
              Mã giảm giá
              <input
                value={code}
                maxLength={24}
                autoCapitalize="characters"
                placeholder="Nhập mã được cung cấp"
                onChange={(e) => {
                  setCode(e.target.value);
                  setApplied(null);
                  setPromotionError("");
                }}
              />
            </label>
            <div className="address-book-actions">
              <button
                type="button"
                className="text-button"
                disabled={!code.trim() || !allowed}
                onClick={() => void applyPromotion()}
              >
                Áp dụng mã
              </button>
              {!!code && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setCode("");
                    setApplied(null);
                    setPromotionError("");
                  }}
                >
                  Bỏ mã giảm giá
                </button>
              )}
            </div>
            {promotionError && (
              <p className="error-box" role="alert">
                {promotionError}
              </p>
            )}
            {applied && (
              <p role="status" className="notice-box">
                {applied.code} · {applied.title}: giảm {money(applied.discount)}{" "}
                tiền món.
              </p>
            )}
            {code.trim() && !applied && !promotionError && (
              <p className="small muted">
                {appliedQuote && appliedQuote.context !== quoteContext
                  ? "Giỏ đã thay đổi. Hãy áp dụng lại hoặc bỏ mã trước khi xác nhận đơn."
                  : "Áp dụng hoặc bỏ mã trước khi xác nhận đơn."}
              </p>
            )}
          </div>
          </>}
          {showReview && <>
          {inConversation && (
            <p className="notice-box">
              <strong>{fulfillment === "delivery" ? "Giao tận nơi" : "Tự đến lấy"}</strong>
              <br />{customerName} · {phone}
              <br />{fulfillment === "delivery" ? address : shop?.settings.address}
              {note && <><br />Ghi chú: {note}</>}
            </p>
          )}
          {basket.items.length ? <div className="checkout-summary">
            {basket.items.map((item) => (
              <div key={item.id}>
                <span>
                  {item.quantity} × {item.nameSnapshot}
                </span>
                <strong>{money(item.subtotal)}</strong>
              </div>
            ))}
            {applied && (
              <div>
                <span>Giảm giá · {applied.code}</span>
                <strong>−{money(applied.discount)}</strong>
              </div>
            )}
            <div>
              <span>Phí giao hàng</span>
              <strong>{money(fulfillment === "delivery" ? deliveryFee : 0)}</strong>
            </div>
            <div className="total-row">
              <strong>Tổng thanh toán</strong>
              <strong>{money(total)}</strong>
            </div>
          </div> : <p role="status" className="notice-box">
            {onCheckOrder
              ? "Giỏ hiện tại đang trống. Hãy kiểm tra đơn vừa gửi để xem kết quả đã lưu."
              : "Giỏ hiện tại đang trống. Hãy đóng cửa sổ và chọn món trước khi đặt đơn."}
          </p>}
          <p className="small muted">
            Thanh toán khi nhận món. Đơn demo không phát sinh giao dịch.
          </p>
          <label className="checkbox-label">
            <input
              key={quoteContext + total + fulfillment + (applied?.revision ?? "")}
              ref={reviewConfirmation}
              type="checkbox"
              required
            />{" "}
            Tôi đã kiểm tra món và thông tin nhận hàng.
          </label>
          </>}
        </fieldset>
        {inConversation && showReview && code.trim() && !applied && (
          <p role="status" className="notice-box">Giỏ đã thay đổi. Quay lại để áp dụng lại hoặc bỏ mã giảm giá.</p>
        )}
        {!allowed && <p role="status" className="notice-box">{!shop ? "Chưa kiểm tra được cửa hàng. Hãy làm mới dữ liệu." :
          !shop.availability.open ? shop.availability.message : !(fulfillment === "pickup" ? shop.availability.canPickup : shop.availability.canDelivery) ? "Hình thức nhận món này đang tạm tắt. Hãy chọn hình thức khác nếu có." :
          "Tiền món tối thiểu: " + money(shop.settings.minimumSubtotal)}</p>}
        {error && (
          <p role="alert" className="error-box">
            {error}
          </p>
        )}
        {onCheckOrder && error && (
          <button type="button" className="text-button" disabled={busy || applying} onClick={onCheckOrder}>
            Kiểm tra đơn vừa gửi
          </button>
        )}
        {inConversation && step !== 0 && (
          <button type="button" className="text-button" disabled={busy || applying} onClick={() => setStep(step === 2 ? 1 : 0)}>
            Quay lại
          </button>
        )}
        <button type="submit" disabled={!canContinue} className="button primary full-width">
          {busy ? "Đang xử lý…" : !basket.items.length ? "Giỏ hiện tại đang trống" : showReview
            ? `Xác nhận đặt đơn · ${money(total)}`
            : step === 0 ? "Tiếp tục" : "Xem lại đơn"}
        </button>
      </form>
  );

  if (inConversation) return <section className="conversation-checkout" aria-labelledby="checkout-title">{form}</section>;

  return (
    <dialog
      ref={dialog}
      className="checkout-dialog customer-checkout-dialog"
      aria-labelledby="checkout-title"
      onCancel={(event) => {
        if (busy || applying) event.preventDefault();
      }}
      onClose={onClose}
    >
      {form}
    </dialog>
  );
}
