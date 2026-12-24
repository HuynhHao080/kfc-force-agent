import { shopDayLabels } from "@/lib/shop-settings";
import type { ShopHours } from "@/lib/types/shop";

/** Bảy dòng giờ mở cửa, dùng chung cho cửa hàng và từng quán demo. */
export function ShopHoursFields({ hours }: { hours: ShopHours[] }) {
  return <div className="shop-hours">
    {hours.map(day => <div key={day.day} className="shop-hours-row">
      <strong>{shopDayLabels[day.day]}</strong>
      <label className="checkbox-label"><input type="checkbox" name={"closed-" + day.day} defaultChecked={day.closed} /> Nghỉ</label>
      <label>Mở<input aria-label={"Giờ mở " + shopDayLabels[day.day]} name={"opens-" + day.day} defaultValue={day.opensAt} maxLength={5} placeholder="08:00" required /></label>
      <label>Đóng<input aria-label={"Giờ đóng " + shopDayLabels[day.day]} name={"closes-" + day.day} defaultValue={day.closesAt} maxLength={5} placeholder="22:00" required /></label>
    </div>)}
  </div>;
}

export function readShopHours(data: FormData): ShopHours[] {
  const text = (name: string) => String(data.get(name) ?? "");
  return Array.from({ length: 7 }, (_, day) => ({ day, closed: data.has("closed-" + day), opensAt: text("opens-" + day), closesAt: text("closes-" + day) }));
}
