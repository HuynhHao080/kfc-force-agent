import type { Order, OrderStatus } from "./types/order";
export const orderStatusLabels: Record<OrderStatus, string> = {
  PENDING: "Chờ xác nhận",
  CONFIRMED: "Đã ghi nhận",
  SUBMITTED: "Đã gửi",
  PREPARING: "Đang chuẩn bị",
  READY: "Sẵn sàng nhận",
  DELIVERING: "Đang giao (demo)",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã huỷ",
};
export function nextOrderStatuses(
  order: Pick<Order, "status" | "fulfillment">,
): OrderStatus[] {
  switch (order.status) {
    case "CONFIRMED":
      return ["PREPARING", "CANCELLED"];
    case "PREPARING":
      return [order.fulfillment === "delivery" ? "DELIVERING" : "READY"];
    case "READY":
    case "DELIVERING":
      return ["COMPLETED"];
    default:
      return [];
  }
}

/**
 * Tên và số điện thoại trên trang quản trị. Lúc đặt đơn hai thông tin này là bắt buộc, nên thiếu nghĩa là đã bị xoá:
 * khách nhắn "xóa dữ liệu" (C-DP-3) hoặc tới hạn giữ 90 ngày (C-DP-5).
 */
export const orderContactLabel = (order: Pick<Order, "customerName" | "phone">): string =>
  [order.customerName, order.phone].filter(Boolean).join(" · ") || "Đã xoá thông tin khách";

/** Nơi nhận món trên trang quản trị; đơn giao hàng đã xoá địa chỉ không được hiện như đơn đến lấy. */
export function orderPlaceLabel(order: Pick<Order, "fulfillment" | "shippingAddress">): string {
  const address = order.shippingAddress?.address;
  if (address) return String(address);
  return order.fulfillment === "delivery" ? "Đã xoá địa chỉ giao hàng" : "Khách tự đến lấy";
}
