import type { Order } from "@/lib/types/order";

/**
 * Đơn sau khi khách xoá dữ liệu (C-DP-3): chuyển sang mã ẩn danh, bỏ tên, số điện thoại, địa chỉ, ghi chú và đánh giá.
 * Chỉ còn món (dòng đơn giữ nguyên), tiền, trạng thái và thời điểm, đủ cho báo cáo doanh thu.
 */
export function erasedOrder(order: Order, anonymousUserId: string): Order {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- these fields are dropped on purpose.
  const { customerName, phone, shippingAddress, note, feedback, ...kept } = order;
  return { ...kept, userId: anonymousUserId };
}

/** Đơn còn đang xử lý: bếp còn cần tên, số điện thoại, địa chỉ để giao/nhận món. */
export const isActiveOrder = (order: Pick<Order, "status">) => order.status !== "COMPLETED" && order.status !== "CANCELLED";
