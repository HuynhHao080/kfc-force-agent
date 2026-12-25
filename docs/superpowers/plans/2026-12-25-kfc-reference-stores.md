# Cửa hàng KFC mô phỏng Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bước chọn quán trên Telegram hiện cửa hàng KFC thật ở Biên Hòa, và mọi tin có tên quán đều cho khách biết đây là mô phỏng.

**Architecture:** Danh sách quán là một tệp tĩnh trong code, lấy từ OpenStreetMap. Quán là "tham khảo" khi `id` của nó có trong tệp, nên cấu trúc `Store`, `Order` và API đặt đơn giữ nguyên. Người quản trị nạp quán bằng một route riêng; câu chữ riêng của quán tham khảo nằm ở một module, các bước chat gọi vào đó.

**Tech Stack:** Next.js 16 route handler, TypeScript strict, zod 4, test offline bằng Node (`scripts/*.cjs`). Không thêm dependency.

**Spec:** [Thiết kế dùng vị trí cửa hàng KFC thật để mô phỏng](../specs/2026-12-25-kfc-reference-stores-design.md)

## Điều kiện trước khi code

- Hào đồng ý đổi C-BR-7 và các câu ở mục "Khách thấy gì" của thiết kế, chậm nhất **28/12/2026**. Quá ngày thì dừng kế hoạch này và nhập 3 quán demo như cũ, không cần code.
- Tới **05/01/2027** mà PR chưa merge thì không đưa vào bản khoá code 15/01.

Việc kiểm địa chỉ (31/12) không chặn code: quán chưa kiểm có `checkedAt: null` và không nạp được.

## Global Constraints

- Nhánh `feat/kfc-reference-stores` từ `main`. Commit có tiền tố `feat|fix|docs|chore|test:`, thể mệnh lệnh, tối đa 50 ký tự, không có dòng `Co-Authored-By`.
- Code và tên bằng tiếng Anh; bình luận, tài liệu và câu cho khách bằng tiếng Việt.
- Không đổi `Store`, `Order`, API đặt đơn, thứ tự khoá, `SHOP_ORDER_GATE`; không đổi prompt, công cụ hay luật của AI; không đổi web chat, website và WhatsApp.
- Quán demo tự đặt tên và điểm nhận món chung giữ nguyên từng chữ: không sửa assertion nào của các test đó.
- Tên, địa chỉ, toạ độ của quán tham khảo lấy từ tệp trên máy chủ, không lấy từ trình duyệt.
- Không lấy dữ liệu từ website KFC hay Google Maps. Không dùng logo, ảnh, số điện thoại của KFC.
- Toạ độ và khoảng cách của khách không vào đĩa, log, lịch sử, sự kiện hay yêu cầu gửi AI (R-STORE-04).
- Dữ liệu test là giả; số điện thoại trong test chỉ dùng `0900000xxx`.
- Trước khi viết route, đọc `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`.

## Review Focus

1. Danh sách có cả quán tham khảo lẫn quán demo: câu mở đầu phải đúng cho cả hai, không gọi quán demo là cửa hàng KFC thật. (Task 3)
2. Khách gõ `kfc phan trung`, thiếu chữ "(mô phỏng)": vẫn chọn đúng quán như bấm nút. (Task 3)
3. Đơn giao hàng: câu "đừng tới cửa hàng" không đủ, phải nói rõ không có ai giao. (Task 3)
4. Người quản trị nạp lại sau khi đã sửa hoặc đã hiện quán: giữ nguyên phần đã sửa, không ẩn lại. (Task 2)
5. Đơn đặt trước, quán bị ẩn sau đó: tin trạng thái vẫn có câu đơn thử, vì nhận biết theo `id` trong bản chụp của đơn. (Task 3)

---

### Task 1: Tệp dữ liệu và module quán tham khảo

**Files:**
- Create: `src/lib/stores/reference-stores.json`, `src/lib/stores/README.md`, `src/lib/stores/reference-store.ts`
- Test: `scripts/test-stores.cjs`

**Interfaces — Produces** (`reference-store.ts`, chạy được ở trình duyệt, không import gì của máy chủ):

```ts
export interface ReferenceStore {
  id: string; osm: string; name: string; area: string; address: string;
  latitude: number; longitude: number; osmEditedAt: string; checkedAt: string | null; // YYYY-MM-DD
}
export const REFERENCE_STORES: readonly ReferenceStore[];
export const SIMULATED_SUFFIX = "(mô phỏng)";
export function isReferenceStore(id: string | undefined): boolean;
export const REFERENCE_TEXT: Record<string, string>;                 // mọi câu cố định của Task 3
```

Nội dung tệp, đọc từ OpenStreetMap ngày 25/12/2026 (© OpenStreetMap contributors, ODbL). `area` của cả bốn là `Biên Hòa`, `checkedAt` là `null` cho tới khi có người kiểm:

| `id` | `osm` | `name` | `address` | `latitude`, `longitude` | `osmEditedAt` |
|---|---|---|---|---|---|
| `f94aac61-68aa-4d41-823b-137671c26e19` | `way/1450221695` | KFC Phan Trung (mô phỏng) | 135 Đường Phan Trung, Phường Tam Hiệp | 10.9605771, 106.8500258 | 2025-11-13 |
| `eeedba3a-6f01-4880-abc7-e4fbf38f5dce` | `way/1158678268` | KFC Phạm Văn Thuận 37/21 (mô phỏng) | 37/21 Đường Phạm Văn Thuận, Phường Tam Hiệp | 10.9453986, 106.8574353 | 2023-12-11 |
| `154f51d4-0636-430f-95c7-444efba6b7a7` | `node/10815700151` | KFC Phạm Văn Thuận 121 (mô phỏng) | 121 Đường Phạm Văn Thuận, Phường Tân Tiến | 10.9587962, 106.8341887 | 2023-08-12 |
| `2f5e4b73-9465-40dd-948a-884dcf6d6bfa` | `node/12845372046` | KFC Nguyễn Ái Quốc (mô phỏng) | 1135 Đường Nguyễn Ái Quốc, Phường Tân Hiệp | 10.9663346, 106.8549842 | 2025-05-18 |

`README.md` ghi: nguồn và giấy phép ODbL kèm liên kết, ngày lấy, câu truy vấn Overpass `(way(1450221695);way(1158678268);node(10815700151);node(12845372046););out center meta;`, tên do nhóm đặt, cách kiểm (tới nơi hoặc nhìn biển hiệu, kiểm cả tên phường vì bản đồ có thể còn tên cũ), và `id` không bao giờ đổi hay dùng lại vì đơn cũ trỏ tới nó.

- [ ] **Step 1: Viết test** `14 reference stores: the file is complete, inside Vietnam and says it is simulated`:

```js
assert.ok(REFERENCE_STORES.length >= 1 && REFERENCE_STORES.length <= 10);
for (const key of ["id", "osm", "name"]) assert.equal(new Set(REFERENCE_STORES.map((s) => s[key])).size, REFERENCE_STORES.length, key);
for (const entry of REFERENCE_STORES) {
  assert.deepEqual(Object.keys(entry).sort(), ["address", "area", "checkedAt", "id", "latitude", "longitude", "name", "osm", "osmEditedAt"]);
  assert.match(entry.osm, /^(node|way|relation)\/\d+$/);
  assert.ok(entry.name.startsWith("KFC ") && entry.name.endsWith(" (mô phỏng)"));
  assert.match(entry.osmEditedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(entry.checkedAt === null || /^\d{4}-\d{2}-\d{2}$/.test(entry.checkedAt));
  for (const axis of ["latitude", "longitude"]) assert.ok(entry[axis] > COORDINATE_LIMITS[axis].min && entry[axis] < COORDINATE_LIMITS[axis].max);
}
assert.match(readFileSync("src/lib/stores/README.md", "utf8"), /OpenStreetMap[^]*ODbL/);
assert.equal(isReferenceStore(REFERENCE_STORES[0].id), true);
for (const id of [undefined, "", crypto.randomUUID()]) assert.equal(isReferenceStore(id), false);
```

- [ ] **Step 2:** `npm run test:stores` → FAIL ở 14 (chưa có module).
- [ ] **Step 3:** Tạo ba tệp.
- [ ] **Step 4:** `npm run test:stores`, `npm run typecheck` → PASS. Commit `feat: Thêm danh sách cửa hàng mô phỏng`.

### Task 2: Luật tên, nạp quán và route quản trị

**Files:**
- Create: `src/app/api/admin/stores/reference/route.ts`
- Modify: `src/lib/validation/store.ts`, `src/lib/services/store-service.ts`
- Test: `scripts/test-stores.cjs`, `scripts/smoke-chat.cjs`

**Interfaces:**
- Consumes: `REFERENCE_STORES`, `isReferenceStore`, `SIMULATED_SUFFIX` (Task 1).
- Produces:

```ts
// validation/store.ts
export const importReferenceSchema;  // strict { ids: uuid[] }, 1–20 phần tử
// store-service.ts
constructor(repository: IMenuRepository, reference: readonly ReferenceStore[] = REFERENCE_STORES);
importReference(ids: string[], beforeSave?: () => Promise<void>): Promise<{ added: Store[]; skipped: string[] }>;
// POST /api/admin/stores/reference  { ids } → 201 { added, skipped }
```

| Trường hợp | `DomainError` |
|---|---|
| Quán ngoài tệp có chữ KFC trong tên, khu vực hoặc địa chỉ | `STORE_NAME_NOT_ALLOWED`, 400, "Quán demo không được dùng tên KFC." (câu cũ) |
| Quán trong tệp mà tên không kết thúc bằng "(mô phỏng)" | `STORE_NAME_NOT_ALLOWED`, 400, "Cửa hàng tham khảo phải giữ chữ “(mô phỏng)” ở cuối tên." |
| `id` không có trong tệp | `REFERENCE_STORE_UNKNOWN`, 400, "Cửa hàng này không có trong danh sách tham khảo." |
| Quán có `checkedAt: null` | `REFERENCE_STORE_UNCHECKED`, 409, "{tên} chưa được kiểm địa chỉ nên chưa nạp được." |

- [ ] **Step 1: Viết test.** Test 01 giữ mọi trường hợp khác; ba dòng tên KFC chuyển sang gọi `stores.save` với cùng dữ liệu, cùng câu lỗi, vì luật chuyển chỗ chứ không bớt. Thêm, với `checked = REFERENCE_STORES.map((s) => ({ ...s, checkedAt: "2026-12-31" }))`:
  - `15 a KFC name is refused outside the list, and a listed store must keep saying it is simulated`: POST và PATCH quán demo có "Quán kfc số 1" ở `name`, `area`, `address` → từ chối; quán tham khảo đổi tên thành "KFC Phan Trung" → từ chối, danh sách không đổi; đổi giờ mà giữ tên → lưu được.
  - `16 importing adds hidden stores from the file only`: `added` có đúng `id`, `name`, `address`, `latitude`, `longitude` của tệp; cả danh sách đều qua `saveStoreSchema`; `isActive === false`, `phone === ""`, `pickupEnabled` và `deliveryEnabled` là `true`, `scheduleEnabled === false`; `stores.active()` không đổi.
  - `17 importing again never overwrites`: hiện quán và sửa giờ, nạp lại cùng `id` cộng một `id` mới và một `id` lặp → `skipped` là quán cũ, quán cũ giữ nguyên `revision`, chỉ một quán được thêm.
  - `18 one bad id stops the whole import`: `[tốt, lạ]` và `[tốt, chưa kiểm]` → đúng mã lỗi, `stores.list()` không đổi.
- [ ] **Step 2:** `npm run test:stores` → FAIL ở 01, 15–18.
- [ ] **Step 3:** Bỏ `demoText`, dùng chuỗi thường cùng giới hạn độ dài. `save` kiểm tên trước khi vào khoá. `importReference` kiểm hết `ids` trước, rồi trong `SHOP_ORDER_GATE` gọi `beforeSave`, đọc danh sách, bỏ qua quán đã có, kiểm `MAX_STORES` và ghi từng quán bằng `repository.saveStore(store)` không kèm phiên bản, để hai lần nạp cùng lúc không ghi đè nhau. `hours` lấy từ `defaultShopSettings()`.
- [ ] **Step 4:** Route theo mẫu `api/admin/stores/route.ts`: `adminApi`, `readJson`, `importReferenceSchema`, truyền `requireAdminSession`.
- [ ] **Step 5: Smoke**, cạnh bài "demo stores are staff-only": không phiên và phiên khách → 401; gốc khác nguồn → 403; `{ ids: [] }`, `id` lạ, `{ ids: [id], name: "KFC khác" }` và `{ ids: [id], latitude: 1 }` → 400; sau đó `GET /api/admin/stores` không có thêm quán. Lần nạp thành công kiểm ở test 16, vì smoke chạy với tệp thật có thể chưa ai kiểm địa chỉ.
- [ ] **Step 6:** `npm run test:stores`, `npm run typecheck`, `npm run lint` → PASS. Commit `feat: Nạp cửa hàng KFC để mô phỏng`.

### Task 3: Câu chữ trong chat Telegram

**Files:**
- Modify: `src/lib/stores/reference-store.ts`, `src/lib/store-distance.ts`, `src/lib/store-question.ts`, `src/lib/channels/store-step.ts`, `src/lib/channels/checkout-flow.ts`, `src/lib/channels/order-notifications.ts`, `src/lib/services/store-service.ts` (hai câu lỗi), `src/app/api/admin/orders/route.ts` (thêm `id` vào `store` của tin báo)
- Test: `scripts/test-telegram-stores.cjs`, `scripts/test-compliance.cjs`

**Interfaces — Produces:**

```ts
// reference-store.ts
export function listNotes(stores: { id: string }[]): string[];                          // [] khi không có quán tham khảo
export function trialNotice(fulfillment: "pickup" | "delivery" | undefined): string;    // câu cuối của mọi tin trạng thái
// order-notifications.ts
store?: { id?: string; name: string; address: string };
```

Câu chính xác. Dấu ★ là câu chưa có trong thiết kế, cần nhóm duyệt cùng PR:

| Chỗ | Quán tham khảo |
|---|---|
| Nhãn (`openingLabel`) | `đang nhận đơn thử` · `ngoài giờ nhận đơn thử (hôm nay 08:00–20:00)` · `tạm ngừng nhận đơn thử` · ★ `hôm nay không nhận đơn thử` |
| Cuối danh sách quán (`listNotes`) | `Đây là vị trí cửa hàng KFC thật, chỉ dùng để mô phỏng.` / `Đơn không được gửi tới cửa hàng.` / `Vị trí: © OpenStreetMap, giấy phép ODbL (openstreetmap.org/copyright)` |
| ★ Như trên, danh sách có cả quán demo | Dòng đầu: `Quán có chữ “(mô phỏng)” lấy vị trí cửa hàng KFC thật, chỉ dùng để mô phỏng.` |
| Hỏi "quán nào gần mình" | Mở đầu: `Đây là vị trí cửa hàng KFC thật, chỉ dùng để mô phỏng. Bot này không phải kênh của KFC và không gửi đơn tới cửa hàng.`; cuối: dòng ghi nguồn |
| ★ Như trên, có cả quán demo | Mở đầu: `Quán có chữ “(mô phỏng)” lấy vị trí cửa hàng KFC thật, chỉ dùng để mô phỏng; quán khác là quán demo của khoá luận. Bot này không phải kênh của KFC và không gửi đơn tới cửa hàng.` |
| Bản xem lại, nhận tại quán | `Đây là đơn thử: KFC không nhận được đơn, bạn đừng tới cửa hàng lấy món nhé.` / `Bấm “Đặt đơn” để lưu đơn thử.` |
| ★ Bản xem lại, giao hàng | `Đây là đơn thử: KFC không nhận được đơn và sẽ không có ai giao món.` / `Bấm “Đặt đơn” để lưu đơn thử.` |
| Đặt thành công | `Đặt đơn thử thành công. Mã đơn #…, tổng ….` / `Đơn chỉ nằm trên bảng bếp của khoá luận, không gửi tới KFC.` |
| Sẵn sàng, nhận tại quán | `Đơn #… đã sẵn sàng (mô phỏng) tại {tên}.` |
| Cuối mọi tin trạng thái | Nhận tại quán: `Đơn thử, không có món thật: bạn đừng tới cửa hàng nhé.` ★ Giao hàng: `Đơn thử, không có món thật và không có ai giao hàng.` |
| ★ Xin số điện thoại | `Bạn nhắn số điện thoại Việt Nam để nhóm khoá luận liên hệ khi cần nhé (ví dụ 0900000001).` |
| ★ Mọi quán ngoài giờ | Câu cuối: `Giỏ hàng vẫn giữ nguyên; bạn chốt đơn lại khi quán nhận đơn thử nhé.` |
| ★ Lỗi `STORE_UNAVAILABLE` do giờ | `{tên} đang ngoài giờ hoặc tạm ngừng nhận đơn thử. Vui lòng chọn quán khác.` |

`listNotes` đứng cuối `nearestList` và phần quán của `areaList`; danh sách khu vực không có tên quán nên không cần.

- [ ] **Step 1: Viết test** trong `test-telegram-stores.cjs`. Hàm phụ `openReference(...names)` nạp quán bằng `new StoreService(services.storeService.repository, checked)`, hiện quán qua `edit`, và trả về theo tên; `buttonTitles()` thu nhãn từ `reply_markup` của mọi lần gọi Bot API. Điều kiện chung, gọi ở cuối mỗi test dưới đây:

```js
const MISLEADING = /để gửi đơn tới cửa hàng|Cửa hàng đã nhận đơn|mời bạn đến|đang mở/;
const DISCLAIMER = /mô phỏng|đơn thử|không gửi tới KFC|không phải kênh (chính thức )?của KFC/i;
function simulatedThroughout(names) {               // names: tên quán không có hậu tố
  for (const value of [...sentTexts(), ...buttonTitles()]) {
    for (const line of value.split("\n")) {
      if (!/Quán demo/.test(line)) assert.doesNotMatch(line, MISLEADING);   // quán demo giữ câu cũ
      if (/KFC/.test(line)) assert.match(line, DISCLAIMER);
      for (const name of names) for (const part of line.split(name).slice(1)) assert.ok(part.startsWith(" (mô phỏng)"), line);
    }
  }
}
```

  - `35 pickup at a reference store says it is a trial at every step`: gửi vị trí → danh sách có ba dòng `listNotes` → chọn → bản xem lại, đặt đơn, rồi `PREPARING`, `READY`, `COMPLETED`; so nguyên văn bốn chỗ bắt buộc.
  - `36 delivery from a reference store says nobody will come`: như trên với giao hàng, thêm `DELIVERING` và `CANCELLED` có lý do.
  - `37 a returning customer, changing store and stores outside hours follow the same rules`: lưu thông tin, đặt lại, *Đổi quán*, một quán ngoài giờ, rồi mọi quán ngoài giờ.
  - `38 a list with both kinds never calls a demo store a real one`: một quán tham khảo và "Quán demo A" cho cả ba nơi: gần nhất, theo khu vực, "quán nào gần mình".
  - `39 typing the name without the suffix picks the store`: `kfc phan trung` và tên đầy đủ đều chọn đúng; không gọi AI.
  - `40 the notice still says trial after the store is hidden`: đặt đơn, ẩn quán, đổi trạng thái bằng `staffMove` (đi qua route thật của trang quản trị).
- [ ] **Step 2:** `npm run test:telegram-stores` → FAIL ở 35–40, các test khác xanh.
- [ ] **Step 3:** Viết câu chữ và nối vào các chỗ gọi. Nhận biết bằng `isReferenceStore(store.id)`; `typedStore` so thêm tên đã bỏ `SIMULATED_SUFFIX`.
- [ ] **Step 4:** Đổi test `C-BR-7` trong `test-compliance.cjs` theo quy tắc mới: tin trong `messages.ts` giữ nguyên kiểm tra cũ; thêm vòng lặp trên `REFERENCE_TEXT`, mỗi dòng có "KFC" phải khớp `DISCLAIMER`.
- [ ] **Step 5:** `npm run test:telegram-stores`, `test:telegram-ordering`, `test:telegram-channel`, `test:telegram-checkout`, `test:whatsapp-checkout`, `test:compliance`, `test:stores` → PASS. `git diff` cho thấy không assertion nào của quán demo bị sửa. Commit `feat: Ghi rõ đơn thử ở cửa hàng mô phỏng`.

### Task 4: Nạp quán ở trang quản trị

**Files:** Modify `src/components/admin/stores-panel.tsx`

**Interfaces — Consumes:** `REFERENCE_STORES`, `isReferenceStore` (Task 1); `POST /api/admin/stores/reference` (Task 2).

- [ ] **Step 1:** Nút phụ **Nạp cửa hàng KFC (mô phỏng)** cạnh *Thêm quán*, mở một form trong cùng panel:
  - mỗi quán trong tệp là một ô tick, có tên, địa chỉ và ngày kiểm; quán đã nạp thì khoá và ghi "Đã nạp", quán chưa kiểm thì khoá và ghi "Chưa kiểm địa chỉ";
  - dòng ghi nguồn OpenStreetMap có liên kết, nút *Nạp quán đã chọn* (khoá khi chưa tick) và *Đóng*;
  - xong thì báo "Đã nạp N quán, đang ẩn. Xem lại rồi bấm Hiện.";
  - dùng lại `working`, `busy`, `error`, cách trả tiêu điểm và lớp CSS đang có; không sửa `globals.css` (PR #165 đang sửa tệp đó).
- [ ] **Step 2:** Câu hướng dẫn đầu panel đổi thành: "Quán tự thêm là quán demo do nhóm đặt, không dùng tên hay địa chỉ KFC. Cửa hàng KFC chỉ nạp từ danh sách tham khảo và luôn ghi “(mô phỏng)”. Phí giao, tiền món tối thiểu và giờ nhận đơn chung ở trên vẫn áp dụng cho mọi quán. Ẩn quán không huỷ các đơn đang xử lý."
- [ ] **Step 3:** `npm run lint`, `npm run typecheck` → PASS. Mở trang ở 375 px và 1280 px: không tràn ngang, làm được hết bằng bàn phím.
- [ ] **Step 4:** Commit `feat: Thêm nút nạp cửa hàng mô phỏng`.

### Task 5: Quy tắc và tài liệu

**Files:** Modify `docs/compliance.md`, `docs/business-rules.md`, `docs/telegram-channel.md`, `docs/graduation/participant-consent.md`, `src/app/privacy/page.tsx`, `scripts/smoke-chat.cjs`

- [ ] **Step 1:** Thêm câu này vào bài smoke của `/privacy` trước, rồi mới sửa trang: `Tên và vị trí cửa hàng KFC (nguồn OpenStreetMap) chỉ dùng để mô phỏng. Nhóm không gửi thông tin nào của bạn cho KFC.` Câu này cũng vào phiếu đồng ý; `/privacy` có thêm bản tiếng Anh và sửa bình luận đầu tệp về chữ "KFC". Câu xin phép `vi-tri-3` không đổi.
- [ ] **Step 2:** `compliance.md`: C-BR-7 thêm ngoại lệ, C-BR-8 và C-BR-9 mới, đúng nội dung bảng "Quy tắc cần đổi" của thiết kế, kèm tên test; sửa hai dòng về tên và nội dung tin ở bảng thương hiệu. `business-rules.md`: R-STORE-05.
- [ ] **Step 3:** `telegram-channel.md`: cách nạp quán, cách kiểm địa chỉ và ghi `checkedAt`, và **ẩn hết quán tham khảo trước khi quay lại bản cũ hơn**. Chỉ ghi "đã thử trên AWS" khi đã thử.
- [ ] **Step 4:** `npm run test:compliance`, `npm run team:check` → PASS. Commit `docs: Ghi luật dùng cửa hàng mô phỏng`.

### Task 6: Kiểm tra cuối, thử tay và PR

- [ ] **Step 1:** `npm run check`, `npm run team:check`, `npm run test:team`, `git diff --check` → PASS. Bước nào không chạy được trong worktree thì ghi rõ và chờ CI.
- [ ] **Step 2: Phá thử từng quy tắc**, mỗi lần phải có test đỏ: bỏ kiểm tên ở `save`; cho nạp quán chưa kiểm; cho nạp đè; bỏ `id` khỏi `store` ở `api/admin/orders`; bỏ câu đơn thử ở từng chỗ trong bốn chỗ.
- [ ] **Step 3:** Mở PR, nhờ Hào review. PR liệt kê nguyên văn các câu ★ để nhóm duyệt và ghi rõ: chưa phát hành AWS.
- [ ] **Step 4: Thử tay trên bot ở máy phát triển** khi đã có quán được kiểm địa chỉ (AI giả lập, miễn phí): một đơn nhận tại quán, một đơn giao hàng, một lần hỏi "quán nào gần mình". Xem trên điện thoại chữ "(mô phỏng)" trong nút có bị cắt không; bị cắt thì rút ngắn tên trong tệp, không bỏ chữ này.

Phát hành AWS không nằm trong kế hoạch này và cần duyệt riêng.
