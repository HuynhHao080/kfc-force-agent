export const kitchenStatuses = ["CONFIRMED", "PREPARING", "READY", "DELIVERING"] as const;
export type KitchenStatus = (typeof kitchenStatuses)[number];
export interface KitchenCard {
  id: string;
  status: KitchenStatus;
  fulfillment: "pickup" | "delivery";
  createdAt: string;
  updatedAt: string;
  note: string;
  items: { menuItemId: string; name: string; quantity: number }[];
  /** Quán ghi trong đơn. Không có khi đơn vào điểm nhận món chung. */
  store?: { id: string; name: string };
}
/** "all": mọi đơn; "none": điểm nhận món chung; còn lại là mã quán. */
export type KitchenStoreFilter = "all" | "none" | (string & {});
export interface KitchenBoard {
  generatedAt: string;
  sampleLimit: number;
  sampledOrders: number;
  fulfillment: "all" | "pickup" | "delivery";
  store: KitchenStoreFilter;
  /** Quán đang bật, và quán đã ẩn mà còn đơn đang làm. Không phụ thuộc bộ lọc. */
  stores: { id: string; name: string }[];
  matchedActiveOrders: number;
  excludedActiveOrders: number;
  counts: Record<KitchenStatus, number>;
  cards: KitchenCard[];
  preparation: { menuItemId: string; name: string; waiting: number; preparing: number; total: number }[];
}
