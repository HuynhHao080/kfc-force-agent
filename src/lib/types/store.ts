import type { ShopHours, ShopView } from "./shop";
/** Quán demo do nhóm nhập ở trang quản trị. Tách khỏi ShopSettings: bản cũ gặp trường lạ trong ShopSettings sẽ chặn mọi đơn. */
export interface Store {
  id: string;
  name: string;
  area: string;
  address: string;
  phone: string;
  latitude: number;
  longitude: number;
  acceptingOrders: boolean;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  scheduleEnabled: boolean;
  hours: ShopHours[];
  isActive: boolean;
  revision: string;
  updatedAt: string;
}
export interface StoreView {
  store: Store;
  availability: ShopView["availability"];
}
