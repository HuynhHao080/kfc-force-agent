import { hoursToday } from "./shop-settings";
import type { StoreView } from "./types/store";

/** Toạ độ khách gửi. Chỉ đi qua các hàm thuần ở đây rồi bỏ; không ghi vào đâu (R-STORE-04). */
export interface GeoPoint { latitude: number; longitude: number }
export type Fulfillment = "pickup" | "delivery";

const EARTH_RADIUS_KM = 6371;
export const NEAREST_COUNT = 3;

/** Đường chim bay (công thức haversine). */
export function distanceKm(a: GeoPoint, b: GeoPoint): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitude = radians(b.latitude - a.latitude), longitude = radians(b.longitude - a.longitude);
  const chord = Math.sin(latitude / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitude / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(chord)));
}

export function distanceLabel(km: number): string {
  if (km < 0.1) return "dưới 0,1 km";
  return `khoảng ${km.toLocaleString("vi-VN", { maximumFractionDigits: km >= 100 ? 0 : 1 })} km`;
}

/** Quán có bật hình thức này, chưa xét giờ mở cửa. */
export const offers = ({ store }: StoreView, fulfillment: Fulfillment): boolean =>
  fulfillment === "pickup" ? store.pickupEnabled : store.deliveryEnabled;

/** Quán nhận được đơn theo hình thức này ngay lúc này. */
export const accepts = ({ availability }: StoreView, fulfillment: Fulfillment): boolean =>
  fulfillment === "pickup" ? availability.canPickup : availability.canDelivery;

/** 3 quán gần nhất có hình thức này; cả 3 đều không nhận đơn lúc này thì thêm quán gần nhất còn nhận. */
export function nearestStores(views: StoreView[], point: GeoPoint, fulfillment: Fulfillment): { view: StoreView; km: number }[] {
  const byDistance = views.filter((view) => offers(view, fulfillment))
    .map((view) => ({ view, km: distanceKm(point, view.store) }))
    .sort((a, b) => a.km - b.km || a.view.store.name.localeCompare(b.view.store.name, "vi"));
  const nearest = byDistance.slice(0, NEAREST_COUNT);
  if (nearest.some(({ view }) => accepts(view, fulfillment))) return nearest;
  const open = byDistance.find(({ view }) => accepts(view, fulfillment));
  return open ? [...nearest, open] : nearest;
}

/** Tình trạng quán theo giờ Việt Nam, tại đúng lúc máy chủ xét `availability`. */
export function openingLabel({ store, availability }: StoreView): string {
  if (availability.open) return "đang mở";
  if (!store.acceptingOrders) return "tạm ngừng nhận đơn";
  const today = hoursToday(store, Date.parse(availability.checkedAt));
  return !today || today.closed ? "hôm nay nghỉ" : `đang ngoài giờ (hôm nay ${today.opensAt}–${today.closesAt})`;
}
