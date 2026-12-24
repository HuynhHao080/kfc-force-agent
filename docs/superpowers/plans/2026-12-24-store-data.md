# Dữ liệu quán (PR A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin nhập được nhiều quán demo; đơn hàng có thể thuộc về một quán, được máy chủ kiểm lại lúc tạo đơn; bếp lọc được theo quán.

**Architecture:** Quán là tập dữ liệu mới `stores`, tách khỏi `shopSettings`. `StoreService` dùng lại cách tính giờ của cửa hàng chung và cùng khoá `SHOP_ORDER_GATE`. Đơn hàng nhận thêm hai trường không bắt buộc, nên khách, web và WhatsApp chưa thấy gì đổi sau PR này.

**Tech Stack:** Next.js 16 route handler, TypeScript strict, zod 4, test offline bằng Node (`scripts/*.cjs`). Không thêm dependency.

**Spec:** [Thiết kế chọn quán trong chat](../specs/2026-12-24-telegram-store-picker-design.md), quy tắc 1, 14 đến 18, mục "Dữ liệu", "Quản trị và bếp". Phần chat nằm ở [kế hoạch PR B](2026-12-24-telegram-store-picker.md).

## Điều kiện trước khi code

- Hào đồng ý sửa dữ liệu dùng chung (ghi trong issue của PR A).
- #165 và #169 đã merge hoặc đã chốt, vì sửa cùng `kitchen-board-panel.tsx` và `admin-console.tsx`.
- Tới 05/01/2027 mà PR A chưa merge thì dừng, theo mốc trong thiết kế.

## Global Constraints

- Nhánh `feat/store-data` từ `main`. Commit có tiền tố `feat|fix|docs|chore|test:`, thể mệnh lệnh, tối đa 50 ký tự, không có dòng `Co-Authored-By`.
- Code và tên bằng tiếng Anh; bình luận, tài liệu và câu cho người dùng bằng tiếng Việt.
- **Không thêm trường vào `shopSettings`:** bản cũ gặp trường lạ sẽ chặn mọi đơn.
- Khi chưa có quán nào, mọi test hiện có phải xanh mà không sửa assertion.
- Tên, địa chỉ, số điện thoại của quán trong đơn luôn lấy từ máy chủ.
- Không đổi thứ tự khoá, không bỏ `SHOP_ORDER_GATE`. Lần gửi lại cùng khoá idempotency vẫn được trả đơn cũ **trước** mọi bước kiểm quán.
- `name`, `area`, `address` của quán không chứa "KFC" (C-BR-7).
- Dữ liệu test là giả; số điện thoại trong test chỉ dùng `0900000xxx`.
- Trước khi sửa route handler, đọc `node_modules/next/dist/docs/`.

## Review Focus

1. Client gửi mã quán không tồn tại, hoặc `CheckoutService` không được nối `StoreService`: phải từ chối, không được lặng lẽ tạo đơn ở điểm nhận chung. (Task 3)
2. Khách bấm đặt đơn lần hai sau khi quán đã đóng: trả lại đúng đơn cũ. (Task 3)
3. Hai người cùng sửa một quán: một người lưu được, người kia được báo tải lại. (Task 2)
4. Hai quán đang bật trùng tên: khách không phân biệt được nút, nên máy chủ từ chối tên thứ hai. (Task 2)
5. Quán đã ẩn nhưng còn đơn đang làm: bếp vẫn lọc và thấy được đơn đó. (Task 4)

---

### Task 1: Kiểu dữ liệu, kiểm đầu vào và toạ độ

**Files:**
- Create: `src/lib/types/store.ts`, `src/lib/validation/store.ts`, `src/lib/store-coordinates.ts`
- Modify: `src/lib/validation/shop.ts` (tách phần kiểm giờ thành `checkShopHours`), `src/lib/shop-settings.ts` (chỉ nới kiểu tham số), `package.json`
- Test: `scripts/test-stores.cjs` (mới)

**Interfaces — Produces:**

```ts
// types/store.ts
export interface Store {
  id: string; name: string; area: string; address: string; phone: string;
  latitude: number; longitude: number;
  acceptingOrders: boolean; pickupEnabled: boolean; deliveryEnabled: boolean;
  scheduleEnabled: boolean; hours: ShopHours[];
  isActive: boolean; revision: string; updatedAt: string;
}
export interface StoreView { store: Store; availability: ShopView["availability"] }
// validation/store.ts
export const saveStoreSchema;              // strict; `id` và `revision` (uuid) có cả hai (sửa) hoặc không có cả hai (tạo)
export type SaveStore = z.infer<typeof saveStoreSchema>;
// validation/shop.ts
export function checkShopHours(hours: ShopHours[], ctx: z.RefinementCtx): void;
// store-coordinates.ts (chạy được ở trình duyệt)
export function parseCoordinates(value: string): { latitude: number; longitude: number } | null;
// shop-settings.ts
type OpeningFields = Pick<ShopSettings, "acceptingOrders" | "pickupEnabled" | "deliveryEnabled" | "scheduleEnabled" | "hours">;
export function shopAvailability(settings: OpeningFields, now: number): ShopView["availability"];
```

Giới hạn: `name` và `area` 2–60 ký tự, `address` 5–300, `phone` như cửa hàng chung (được để trống), vĩ độ 8–24, kinh độ 102–118.

- [ ] **Step 1: Viết test** trong `scripts/test-stores.cjs`, phần đầu file theo `scripts/test-telegram-ordering.cjs` (`offline-network-guard`, `register-typescript`, thư mục dữ liệu tạm):

```js
const storeInput = (changes = {}) => ({ name: "Quán demo A", area: "Khu A", address: "Số 1 đường Thử Nghiệm", phone: "",
  latitude: 10.95, longitude: 106.82, acceptingOrders: true, pickupEnabled: true, deliveryEnabled: true,
  scheduleEnabled: false, hours: defaultShopSettings().hours, isActive: true, ...changes });

test("01 store input: KFC names, swapped coordinates and bad hours are refused", () => {
  const ok = (changes) => saveStoreSchema.safeParse(storeInput(changes)).success;
  assert.equal(ok(), true);
  for (const field of ["name", "area", "address"]) assert.equal(ok({ [field]: "Quán kfc số 1" }), false, field);
  assert.equal(ok({ latitude: 106.82, longitude: 10.95 }), false);
  assert.equal(ok({ hours: defaultShopSettings().hours.map((day) => ({ ...day, opensAt: "22:00", closesAt: "08:00" })) }), false);
  assert.equal(ok({ id: crypto.randomUUID() }), false, "id without revision");
  assert.equal(ok({ unknown: true }), false);
});
test("02 coordinates pasted from Google Maps", () => {
  assert.deepEqual(parseCoordinates("10.95, 106.82"), { latitude: 10.95, longitude: 106.82 });
  assert.deepEqual(parseCoordinates(" (10.95,106.82) "), { latitude: 10.95, longitude: 106.82 });
  for (const bad of ["", "10.95", "106.82, 10.95", "10,95 106,82", "abc, def", "10.95, 106.82, 3"]) assert.equal(parseCoordinates(bad), null, bad);
});
```

- [ ] **Step 2:** `node scripts/test-stores.cjs` → FAIL, chưa có module.
- [ ] **Step 3:** Viết các file theo Interfaces. `updateShopSchema` gọi `checkShopHours`, giữ nguyên câu lỗi.
- [ ] **Step 4:** `package.json`: thêm `"test:stores": "node scripts/test-stores.cjs"` và chèn `npm run test:stores` ngay sau `npm run test:data` trong `check`.
- [ ] **Step 5:** `npm run test:stores` và `npm test` → PASS; `npm run typecheck` → sạch.
- [ ] **Step 6:** Commit `feat: Thêm kiểu dữ liệu và kiểm quán demo`.

### Task 2: Lưu quán, sao lưu và khôi phục

**Files:**
- Create: `src/lib/services/store-service.ts`
- Modify: `src/lib/db/repositories/interfaces/menu-repository.interface.ts`, `.../mock-repository.ts`, `.../dynamodb-repository.ts`, `src/lib/agent/agent-core.ts` (`services.storeService`), `scripts/local-data.cjs`
- Test: `scripts/test-stores.cjs`, `scripts/test-local-data.cjs`

**Interfaces — Produces:**

```ts
// IMenuRepository
getStores(): Promise<Store[]>;
saveStore(store: Store, expectedRevision?: string): Promise<void>;   // sai phiên bản, hoặc tạo trùng id: DomainError STORE_CHANGED 409
// StoreService
list(now?: number): Promise<StoreView[]>;      // cả quán ẩn, xếp theo khu vực rồi tên
active(now?: number): Promise<StoreView[]>;    // chỉ quán đang bật
save(input: SaveStore, beforeSave?: () => Promise<void>): Promise<Store>;
orderTerms(id: string, fulfillment: "pickup" | "delivery", revision?: string): Promise<Store>;
```

`save` chạy trong `withUserLock(SHOP_ORDER_GATE)`, gọi `beforeSave` trước khi đọc dữ liệu, như `ShopService.save`. `orderTerms` kiểm theo thứ tự: không có, đã ẩn, đang đóng hoặc tắt hình thức → `STORE_UNAVAILABLE` 409; có `revision` và khác → `STORE_CHANGED` 409. Local: `Map` tên `stores`. DynamoDB: `PK = "STORES"`, `SK = id`, cùng kiểu ghi có điều kiện với `savePromotion`.

- [ ] **Step 1: Viết test:**

```js
test("03 two people edit one store: one save wins", async () => {
  const created = await stores.save(storeInput());
  const edit = { ...storeInput({ address: "Số 2 đường Thử Nghiệm" }), id: created.id, revision: created.revision };
  const results = await Promise.allSettled([stores.save(edit), stores.save(edit)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "STORE_CHANGED");
});
test("04 a second active store cannot take the same name; a hidden one can", async () => {
  await assert.rejects(() => stores.save(storeInput({ name: "quan demo a" })), (e) => e.code === "STORE_NAME_TAKEN" && e.status === 409);
  await stores.save(storeInput({ name: "Quán demo A", isActive: false }));
});
test("05 orderTerms: missing, hidden, paused, closed now, method off, changed", async () => {
  // mỗi trường hợp: assert.rejects với code STORE_UNAVAILABLE; riêng revision cũ của quán đang mở: STORE_CHANGED
});
test("06 a stopped admin session cannot save", async () => {
  await assert.rejects(() => stores.save(storeInput({ name: "Quán demo Z" }), async () => { throw new DomainError("EXPIRED", "expired", 401); }), (e) => e.status === 401);
  assert.equal((await stores.list()).some(({ store }) => store.name === "Quán demo Z"), false);
});
```

Trong `scripts/test-local-data.cjs`: lưu một quán trước bước sao lưu; sau khôi phục, `stores.list()` trả đúng quán đó; bản chụp đã xoá `menuRepository.stores` vẫn qua `validateSnapshot`.

- [ ] **Step 2:** Chạy hai file test → FAIL (`stores.save is not a function`, và `Invalid snapshot map.`).
- [ ] **Step 3:** Viết `StoreService` và hai adapter. `scripts/local-data.cjs`: thêm `"stores"` vào `FIELDS.menuRepository` **và** vào danh sách map không bắt buộc.
- [ ] **Step 4:** `npm run test:stores`, `npm run test:data`, `npm run typecheck` → PASS.
- [ ] **Step 5:** Commit `feat: Lưu quán demo và sao lưu cùng dữ liệu`.

### Task 3: Đơn hàng thuộc về một quán

**Files:**
- Modify: `src/lib/validation/order.ts`, `src/lib/types/shop.ts`, `src/lib/services/checkout-service.ts`, `src/lib/agent/agent-core.ts`
- Test: `scripts/test-stores.cjs`

**Interfaces:**
- Consumes: `StoreService.orderTerms` (Task 2).
- Produces: `createOrderSchema` thêm `storeId?: uuid`, `storeRevision?: uuid`, phải có cả hai; `OrderStoreSnapshot` thêm `id?: string`; `new CheckoutService(orders, carts, menu, promotions?, shop?, stores?)`.

- [ ] **Step 1: Viết test** (dựng giỏ như `reorderFixture` trong `scripts/test-chat.cjs`):

```js
test("07 an order keeps a copy of its store, also after the store is edited or hidden", async () => {
  // checkout với { storeId, storeRevision } →
  assert.deepEqual(order.store, { id: store.id, name: store.name, address: store.address, phone: store.phone, revision: store.revision });
  // sửa địa chỉ, ẩn quán → checkout.detail(...).store không đổi
});
test("08 a store that closed, was hidden or changed creates no order and keeps the cart", async () => {
  // STORE_UNAVAILABLE ×3 (đóng, ẩn, tắt hình thức), STORE_CHANGED ×1; sau mỗi lần: getCartView còn đủ món, getUserOrders rỗng
});
test("09 a made-up store id is refused, also when no StoreService is wired", async () => {
  await assert.rejects(() => checkout.checkout(owner, { ...input, storeId: crypto.randomUUID(), storeRevision: crypto.randomUUID() }), (e) => e.code === "STORE_UNAVAILABLE");
  await assert.rejects(() => new CheckoutService(orders, carts, menu).checkout(owner, { ...input, storeId, storeRevision }), (e) => e.code === "STORE_UNAVAILABLE");
});
test("10 same key: the first order comes back after the store closed; another store is a conflict", async () => {
  assert.deepEqual(await checkout.checkout(owner, input), first);
  await assert.rejects(() => checkout.checkout(owner, { ...input, storeId: other.id, storeRevision: other.revision }), (e) => e.code === "IDEMPOTENCY_CONFLICT");
});
test("11 without storeId the order is exactly as before", async () => {
  assert.equal("id" in order.store, false);
  assert.equal(createOrderSchema.safeParse({ ...body, storeId: crypto.randomUUID() }).success, false, "id without revision");
});
```

- [ ] **Step 2:** `npm run test:stores` → FAIL ở 07–10.
- [ ] **Step 3:** Trong `checkoutUnlocked`: thêm `storeId` và `storeRevision` vào mã băm **chỉ khi có** (như `shopRevision`, để đơn cũ vẫn khớp mã băm); gọi `orderTerms` ngay sau `checkoutTerms` ở cả hai chỗ đang kiểm cửa hàng; ghi bản chụp của quán thay cho cửa hàng chung.
- [ ] **Step 4:** `npm run test:stores`, `npm test`, `npm run test:whatsapp-checkout`, `npm run test:telegram-ordering` → PASS.
- [ ] **Step 5:** Commit `feat: Kiểm quán khi tạo đơn`.

### Task 4: Bảng bếp theo quán

**Files:**
- Modify: `src/lib/types/kitchen.ts`, `src/lib/kitchen-board.ts`, `src/lib/services/admin-service.ts`, `src/app/api/admin/kitchen/route.ts`, `src/components/admin/kitchen-board-panel.tsx`
- Test: `scripts/test-stores.cjs`

**Interfaces — Produces:**

```ts
type KitchenStoreFilter = "all" | "none" | string;      // string: mã quán; "none": Điểm nhận món chung
interface KitchenCard { /* … */ store?: { id: string; name: string } }        // không có khi đơn không thuộc quán nào
interface KitchenBoard { /* … */ store: KitchenStoreFilter; stores: { id: string; name: string }[] }
buildKitchenBoard(rows, fulfillment?, store?: KitchenStoreFilter);
AdminService.kitchen(fulfillment?, store?);
// GET /api/admin/kitchen?fulfillment=&store=   store: "all" | "none" | uuid, khác thì 400
```

`stores` gồm quán đang bật và quán có trong đơn đang làm, tính trước khi lọc. Tên lấy từ bản chụp trong đơn nếu quán đã ẩn.

- [ ] **Step 1: Viết test:** `12 the board filters by store and by "none"` (3 đơn: quán A, quán B, không quán → mỗi bộ lọc trả đúng 1 thẻ, `matchedActiveOrders` khớp, thẻ không quán không có khoá `store`); `13 a hidden store with work in progress stays in the filter` (ẩn quán A → `board.stores` vẫn có A; đơn hoàn tất → A biến mất).
- [ ] **Step 2:** `npm run test:stores` → FAIL ở 12, 13.
- [ ] **Step 3:** Viết phần máy chủ, rồi giao diện: thẻ hiện tên quán hoặc *Điểm nhận món chung*; ô chọn *Quán* cạnh ô *Hình thức*. Cả hai chỉ hiện khi `board.stores` có ít nhất một quán. Đổi quán phải vào `key` của lần tải, để không hiện dữ liệu của bộ lọc trước.
- [ ] **Step 4:** `npm run test:stores`, `npm test`, `npm run lint`, `npm run typecheck` → PASS.
- [ ] **Step 5:** Commit `feat: Lọc bảng bếp theo quán`.

### Task 5: Nhập quán ở trang quản trị

**Files:**
- Create: `src/app/api/admin/stores/route.ts`, `src/components/admin/stores-panel.tsx`
- Modify: `src/components/admin/admin-console.tsx`
- Test: `scripts/smoke-chat.cjs`

**Interfaces:**
- Consumes: `saveStoreSchema`, `parseCoordinates` (Task 1), `services.storeService` (Task 2).
- Produces: `GET /api/admin/stores` → `{ stores: StoreView[] }`; `POST` (tạo) → 201 `Store`; `PATCH` (sửa, ẩn) → 200 `Store`. Cả ba qua `adminApi`; hai lệnh ghi truyền `requireAdminSession` cho `save`, theo `api/admin/promotions/route.ts`.

- [ ] **Step 1: Viết test trong smoke:** không có phiên quản trị thì GET, POST, PATCH đều 401; POST gốc khác nguồn bị từ chối như `/api/admin/promotions`; có phiên thì tạo → 201, sửa bằng phiên bản cũ → 409, tên chứa "KFC" → 400. Cuối test ẩn quán vừa tạo, để các test sau vẫn chạy như chưa có quán.
- [ ] **Step 2:** Viết route và panel. Panel nằm dưới `ShopSettingsPanel` trong tab Cửa hàng: danh sách theo khu vực (tên, địa chỉ, tình trạng, *Đang ẩn*), nút *Thêm quán*, *Sửa*, *Ẩn/Hiện*. Toạ độ là một ô *Toạ độ (dán từ Google Maps)*, sai thì báo ngay cạnh ô. Ô giờ mở cửa dùng lại cách hiện của `shop-settings-panel.tsx`.
- [ ] **Step 3:** Chi tiết đơn trong `admin-console.tsx`: khi `selected.store?.id` có, ghi tên và địa chỉ quán trong khối `order-contact`.
- [ ] **Step 4:** `npm run build && npm run test:smoke` → PASS. Mở trang ở 375 px và 1280 px: không tràn ngang, bấm được bằng bàn phím.
- [ ] **Step 5:** Commit `feat: Thêm quán demo ở trang quản trị`.

### Task 6: Tài liệu và PR

**Files:** Modify `docs/business-rules.md`, `docs/local-backup.md`

- [ ] **Step 1:** `business-rules.md`: R-STORE-01 (kiểm quán lúc tạo đơn), R-STORE-02 (đơn giữ bản chụp của quán), kèm file và test. `local-backup.md`: bản sao lưu có `stores`; công cụ của bản cũ từ chối file này; quay lại bản cũ thì ghi lại danh sách quán trước.
- [ ] **Step 2:** `npm run check`, `npm run team:check`, `npm run test:team`, `git diff --check` → PASS. `build` không chạy được trong worktree dùng `node_modules` nối tắt; khi đó ghi rõ và chờ CI.
- [ ] **Step 3:** Phá thử từng quy tắc (bỏ lần kiểm quán thứ hai, bỏ `storeId` khỏi mã băm, bỏ qua khi thiếu `StoreService`, bỏ kiểm trùng tên, bỏ `stores` khỏi công cụ sao lưu): mỗi lần phải có test đỏ.
- [ ] **Step 4:** Commit `docs: Ghi luật và sao lưu dữ liệu quán`, mở PR theo mẫu, nhờ Hào review. PR ghi rõ: chưa phát hành, DynamoDB chưa nghiệm thu trên AWS thật.
