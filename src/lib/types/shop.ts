export interface ShopHours { day: number; closed: boolean; opensAt: string; closesAt: string }
export interface ShopSettings {
  name: string;
  address: string;
  phone: string;
  announcement: string;
  acceptingOrders: boolean;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  deliveryFee: number;
  minimumSubtotal: number;
  scheduleEnabled: boolean;
  hours: ShopHours[];
  revision: string;
  updatedAt: string;
}
export interface ShopView {
  configured: boolean;
  settings: ShopSettings;
  availability: { open: boolean; canPickup: boolean; canDelivery: boolean; message: string; checkedAt: string };
}
/** Bản chụp nơi nhận đơn. `id` chỉ có khi khách chọn một quán; không có là điểm nhận món chung (R-STORE-02). */
export type OrderStoreSnapshot = Pick<ShopSettings, "name" | "address" | "phone" | "revision"> & { id?: string };
