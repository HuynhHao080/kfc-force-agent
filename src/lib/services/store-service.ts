import { randomUUID } from "node:crypto";
import type { IMenuRepository } from "@/lib/db/repositories/interfaces/menu-repository.interface";
import { DomainError } from "@/lib/domain-error";
import { normalizeVietnamese } from "@/lib/menu-search";
import { withUserLock } from "@/lib/server/user-lock";
import { shopAvailability } from "@/lib/shop-settings";
import type { Store, StoreView } from "@/lib/types/store";
import { saveStoreSchema, type SaveStore } from "@/lib/validation/store";
import { SHOP_ORDER_GATE } from "./shop-service";
const MAX_STORES = 200;
/** Các quán demo khách chọn được trong chat (R-STORE-01). Chưa có quán nào thì cả hệ thống chạy như một cửa hàng. */
export class StoreService {
  constructor(private repository: IMenuRepository) {}
  /** Mọi quán, cả quán đang ẩn; xếp theo khu vực rồi tên. */
  async list(now = Date.now()): Promise<StoreView[]> {
    return (await this.repository.getStores())
      .sort((a, b) => a.area.localeCompare(b.area, "vi") || a.name.localeCompare(b.name, "vi") || a.id.localeCompare(b.id))
      .map((store) => ({ store, availability: shopAvailability(store, now) }));
  }
  async active(now = Date.now()): Promise<StoreView[]> {
    return (await this.list(now)).filter(({ store }) => store.isActive);
  }
  /** Cùng khoá với checkout, để quán không đổi giữa lúc kiểm và lúc ghi đơn. */
  async save(input: SaveStore, beforeSave?: () => Promise<void>): Promise<Store> {
    const { id, revision, ...fields } = saveStoreSchema.parse(input);
    return withUserLock(SHOP_ORDER_GATE, async () => {
      await beforeSave?.();
      const stores = await this.repository.getStores();
      // Hai nút trùng tên thì khách không biết mình đang chọn quán nào.
      const name = normalizeVietnamese(fields.name);
      if (fields.isActive && stores.some((other) => other.isActive && other.id !== id && normalizeVietnamese(other.name) === name))
        throw new DomainError("STORE_NAME_TAKEN", "Đã có quán đang bật dùng tên này. Hãy đặt tên khác.", 409);
      if (!id && stores.length >= MAX_STORES)
        throw new DomainError("STORE_LIMIT", `Tối đa ${MAX_STORES} quán; có thể sửa lại quán đang ẩn.`);
      const store: Store = { ...fields, id: id ?? randomUUID(), hours: [...fields.hours].sort((a, b) => a.day - b.day),
        revision: randomUUID(), updatedAt: new Date().toISOString() };
      await this.repository.saveStore(store, revision);
      return store;
    });
  }
  /** Quán nhận được đơn này ngay lúc này. Checkout gọi trong SHOP_ORDER_GATE. */
  async orderTerms(id: string, fulfillment: "pickup" | "delivery", revision?: string): Promise<Store> {
    const store = (await this.repository.getStores()).find((entry) => entry.id === id);
    if (!store?.isActive)
      throw new DomainError("STORE_UNAVAILABLE", "Quán này không còn nhận đơn. Vui lòng chọn quán khác.", 409);
    const { open, canPickup, canDelivery } = shopAvailability(store, Date.now());
    if (!open)
      throw new DomainError("STORE_UNAVAILABLE", `${store.name} đang ngoài giờ hoặc tạm ngừng nhận đơn. Vui lòng chọn quán khác.`, 409);
    if (!(fulfillment === "pickup" ? canPickup : canDelivery))
      throw new DomainError("STORE_UNAVAILABLE", `${store.name} đang tắt hình thức nhận món này. Vui lòng chọn quán khác.`, 409);
    if (revision !== undefined && revision !== store.revision)
      throw new DomainError("STORE_CHANGED", "Thông tin quán vừa thay đổi. Vui lòng kiểm tra lại đơn.", 409);
    return store;
  }
}
