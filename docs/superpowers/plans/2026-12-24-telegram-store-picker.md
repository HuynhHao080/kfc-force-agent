# Chọn quán trong chat Telegram (PR B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khách Telegram chọn quán bằng nút gửi vị trí hoặc theo khu vực; bản xem lại, đơn và tin báo ghi đúng quán; vị trí không còn trên máy chủ sau khi trả lời.

**Architecture:** Thêm bước `store` giữa bước hình thức nhận và bước thông tin người nhận của `checkout-flow.ts`. Phần quyết định có hỏi quán không và phần dựng tin nhắn nằm ở `store-step.ts`; phép tính khoảng cách là hàm thuần ở `store-distance.ts`. Nút vị trí dùng lại cách của nút chia sẻ số điện thoại.

**Tech Stack:** TypeScript strict, Telegram Bot API qua `fetch`, test offline với Bot API giả. Không thêm dependency.

**Spec:** [Thiết kế chọn quán trong chat](../specs/2026-12-24-telegram-store-picker-design.md). Cần PR A ([kế hoạch](2026-12-24-store-data.md)) đã merge, và #176 đã merge vì sửa cùng bốn tài liệu.

## Global Constraints

- Nhánh `feat/telegram-store-picker` từ `main` đã có PR A. Quy ước commit như PR A.
- **Toạ độ và khoảng cách** không vào log, ổ đĩa, lịch sử chat, sự kiện tuân thủ hay nội dung gửi AI.
- Không đổi prompt, công cụ, luật và reply guard của AI. AI không chọn quán.
- WhatsApp và web không đổi: mọi nhánh mới chỉ chạy khi `state.channel === "telegram"`.
- Chưa bật quán nào thì mọi test hiện có xanh mà không sửa assertion.
- Mọi tin đi qua Outbound Guard, tối đa 5 tin mỗi lượt (C-WA-9). Id nút tối đa 64 byte; mã quá dài thì bỏ nút, không cắt mã.
- "KFC" chỉ xuất hiện trong câu nói rõ đây không phải cửa hàng KFC (C-BR-7).
- Chat id trong test là số giả `70000xxxx`; số điện thoại chỉ dùng `0900000xxx`.
- Câu mới cho khách được liệt kê trong mô tả PR để nhóm duyệt.

## Review Focus

1. Ở bước địa chỉ, khách gõ "Cửa hàng gần chợ, 12 đường Thử Nghiệm": đó là địa chỉ, không phải câu hỏi về quán. (Task 6)
2. Khách gửi vị trí khi nhân viên đang giữ cuộc trò chuyện: không trả lời, không lưu toạ độ, và lịch sử không ghi "undefined". (Task 2)
3. Admin đổi danh sách khu vực giữa lúc khách đang chọn: nút khu vực cũ không được mở nhầm khu vực khác. (Task 3)
4. Quán đóng cửa giữa lúc xem lại và lúc bấm đặt: khách quay về bước chọn quán, không bị vòng lặp và không mất giỏ. (Task 3)
5. Bàn phím gửi vị trí còn nằm lại sau khi khách chọn theo khu vực, gõ tên quán hoặc huỷ. (Task 3, 4, 6)

---

### Task 1: Khoảng cách và cách ghi tình trạng quán

**Files:** Create `src/lib/store-distance.ts`; Test `scripts/test-telegram-stores.cjs` (mới), `package.json` (`test:telegram-stores`, chèn sau `test:telegram-ordering` trong `check`)

**Interfaces:**
- Consumes: `Store`, `StoreView` (PR A).
- Produces:

```ts
export interface GeoPoint { latitude: number; longitude: number }
export function distanceKm(a: GeoPoint, b: GeoPoint): number;                 // haversine, bán kính 6371 km
export function distanceLabel(km: number): string;                            // "dưới 0,1 km" | "khoảng 1,2 km" | từ 100 km: "khoảng 123 km"
export const accepts = (view: StoreView, fulfillment: "pickup" | "delivery"): boolean;   // theo availability lúc này
export const offers = (view: StoreView, fulfillment: "pickup" | "delivery"): boolean;    // có bật hình thức này, không xét giờ
/** 3 quán gần nhất trong các quán `offers`; cả 3 đều không nhận đơn thì thêm quán gần nhất còn nhận. Bằng nhau thì theo tên. */
export function nearestStores(views: StoreView[], point: GeoPoint, fulfillment: "pickup" | "delivery"): { view: StoreView; km: number }[];
/** "đang mở" | "đang ngoài giờ (hôm nay 08:00–20:00)" | "hôm nay nghỉ" | "tạm ngừng nhận đơn" */
export function openingLabel(view: StoreView, now: number): string;
```

- [ ] **Step 1: Viết test:** `01 distance` (cùng điểm → 0; `(10, 106)` tới `(11, 106)` → 111,19 ± 0,05 km); `02 labels` (`0.04` → "dưới 0,1 km", `1.24` → "khoảng 1,2 km", `123.4` → "khoảng 123 km"); `03 nearest` (5 quán: đúng 3 quán theo thứ tự; 3 quán gần nhất đóng → 4 mục, mục thứ tư là quán gần nhất còn mở; quán không giao hàng không có khi chọn giao hàng); `04 opening label` (đủ bốn trường hợp, giờ Việt Nam).
- [ ] **Step 2:** `node scripts/test-telegram-stores.cjs` → FAIL. **Step 3:** Viết hàm. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat: Tính quán gần nhất trên máy chủ`.

### Task 2: Nhận vị trí và bàn phím xin vị trí

**Files:**
- Modify: `src/lib/channels/types.ts`, `src/lib/channels/telegram/normalize.ts`, `src/lib/channels/telegram/sender.ts`, `src/lib/channels/worker.ts`, `src/lib/channels/checkout-flow.ts`
- Create: `scripts/telegram-ordering-harness.cjs`: chuyển nguyên phần dựng Bot API giả và `customer()` ra khỏi `scripts/test-telegram-ordering.cjs`; file cũ `require` lại, không đổi test nào
- Test: `scripts/test-telegram-stores.cjs`, `scripts/test-telegram-channel.cjs`

**Interfaces — Produces:**

```ts
// InboundMessage: kind thêm "location"; location?: GeoPoint (không ghi log, không ghi lịch sử)
// OutboundMessage kind "buttons": requestLocation?: string (nhãn nút; adapter WhatsApp bỏ qua)
// checkout-flow.ts
export async function shareLocation(ctx: FlowContext, point: GeoPoint): Promise<FlowResult>;
```

- [ ] **Step 1: Viết test:**
  - `normalizeUpdate`: `location` hợp lệ → `kind: "location"` với đúng hai số; `venue` (có cả `location`) và vị trí trực tiếp (`live_period`) cũng vậy; toạ độ thiếu, không phải số hoặc ngoài ±90/±180 → `unsupported`; `edited_message` → bỏ qua.
  - Sender: `requestLocation` tạo `keyboard[0][0] = { text, request_location: true }`, các nút khác thành phím chữ, `one_time_keyboard: true`.
  - Ngoài bước chọn quán: bot trả "Mình chỉ cần vị trí ở bước chọn quán, nên không dùng và không lưu vị trí bạn vừa gửi." và gỡ bàn phím.
  - Nhân viên đang giữ: không có tin nào gửi ra; lịch sử có đúng dòng `[Khách gửi vị trí]`, không có `undefined`, không có toạ độ.
- [ ] **Step 2:** Chạy hai file test → FAIL.
- [ ] **Step 3:** Viết code. `transcribe` phải có nhánh cho `location`: ghi `[Khách gửi vị trí để chọn quán]` khi bản nháp đang ở bước `store`, còn lại `[Khách gửi vị trí]`. `newMessageOnly` thêm `requestLocation`. Ở task này `shareLocation` chỉ có nhánh ngoài bước chọn quán.
- [ ] **Step 4:** `test:telegram-stores`, `test:telegram-channel`, `test:telegram-ordering`, `test:staff-takeover`, `test:whatsapp-channel` → PASS.
- [ ] **Step 5:** Commit `feat: Nhận vị trí khách gửi trên Telegram`.

### Task 3: Bước chọn quán theo khu vực và đặt đơn

**Files:**
- Create: `src/lib/channels/store-step.ts`
- Modify: `src/lib/channels/{types,messages,commerce,checkout-flow,worker}.ts`
- Test: `scripts/test-telegram-stores.cjs`

**Interfaces:**
- Consumes: `services.storeService.active()`, `orderTerms()`; `createOrderSchema.storeId/storeRevision` (PR A); Task 1.
- Produces:

```ts
// types.ts
// CheckoutDraft: step thêm "store"; storeId?: string; review.storeRevision?: string
// commerce.ts
// ChannelQuote.store?: { id: string; name: string; address: string; revision: string }
stores?(): Promise<StoreView[]>;                                   // quán đang bật
quote(userId, fulfillment, promotionCode?, storeId?): Promise<ChannelQuote>;
// placeOrder input thêm storeId?, storeRevision?
// messages.ts
BUTTON.store(id) = `store:${id}`; BUTTON.storeAreas(page) = `store-areas:${page}`; BUTTON.storeArea(key, page) = `store-area:${key}:${page}`;
// ReviewChoice thêm "store"
// store-step.ts (chỉ import type từ checkout-flow, để không vòng)
export type StoreDecision = { kind: "general" } | { kind: "store"; store: Store } | { kind: "ask"; note?: string }
  | { kind: "no_method"; message: string } | { kind: "all_closed"; message: string };
export async function decideStore(ctx: FlowContext, draft: CheckoutDraft): Promise<StoreDecision>;
export function askStore(fulfillment: "pickup" | "delivery", note?: string): OutboundMessage;
export const areaKey = (area: string): string;                     // 12 ký tự hex đầu của SHA-256 tên khu vực đã chuẩn hoá
export function areaList(views: StoreView[], fulfillment, page: number, now: number): OutboundMessage;
// checkout-flow.ts
export async function chooseStore(ctx: FlowContext, id: string): Promise<FlowResult>;
export async function browseStores(ctx: FlowContext, page: number, key?: string): Promise<FlowResult>;
```

`decideStore`: không phải Telegram, không có `stores()`, hoặc chưa bật quán nào → `general`. Lọc quán `offers`: 0 → `no_method`; không quán nào `accepts` → `all_closed`; đúng 1 → `store`; `draft.storeId` còn `accepts` → `store`; còn lại → `ask`.

Trước khi trả `ask`, `advance` gọi `quote` không mã và không quán. Lỗi (cửa hàng chung đóng, chưa đủ tiền, món hết) đi vào đúng nhánh xử lý lỗi báo giá đang có. Tách nhánh đó thành một hàm dùng chung, không chép lại.

Câu hỏi quán, nguyên văn, dòng đầu của giao hàng là "Quán nào giao cho bạn?":

```text
Bạn muốn nhận ở quán nào?
Bấm “Gửi vị trí của tôi” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI. Không muốn gửi thì bạn chọn theo khu vực nhé.
```

- [ ] **Step 1: Viết test**, mỗi test đi qua webhook như khách thật:
  - `no active store`: từng tin của luồng nhận tại quán giống hệt hiện nay, đơn không có `store.id`.
  - `one store`: không hỏi; bản xem lại có "Nhận tại: {tên}, {địa chỉ}".
  - `several stores`: bàn phím đúng ba phím *Gửi vị trí của tôi*, *Chọn theo khu vực*, *Huỷ chốt đơn*; chọn khu vực → chọn quán → tên, số → *Đặt đơn*; `order.store.id` và `order.store.address` đúng.
  - `delivery`: câu hỏi "Quán nào giao cho bạn?", bản xem lại có "Quán giao: {tên}", phí giao không đổi.
  - `one area` vào thẳng danh sách quán; `9 stores` có trang hai; quán ngoài giờ có trong nội dung nhưng không có nút.
  - `renamed area`: nút khu vực cũ sau khi admin đổi tên khu vực → gửi lại danh sách khu vực, không mở khu vực khác.
  - `all closed` và `shop closed`: không có `request_location` nào được gửi đi, giỏ còn nguyên.
  - `closed at the last moment`: quán đóng sau bản xem lại → *Đặt đơn* trả về bước chọn quán, chưa có đơn, giỏ, tên và số còn nguyên; chọn quán khác rồi đặt được.
  - `address edited`: → gửi lại bản xem lại có địa chỉ mới, chưa có đơn.
  - `double tap`: hai lần *Đặt đơn* → một đơn.
  - `change store`: *Đổi quán* giữ tên, số, địa chỉ. Đổi cách nhận giữ quán nếu quán có hình thức mới, không thì hỏi lại.
- [ ] **Step 2:** `npm run test:telegram-stores` → FAIL.
- [ ] **Step 3:** Viết code. Nút của bản xem lại trên Telegram khi có từ hai quán: *Đặt đơn*, *Đổi quán*, *Sửa thông tin*, *Huỷ chốt đơn*. `STORE_UNAVAILABLE` (khi báo giá và khi đặt) → `advance` với `storeId: undefined`, `review: undefined`; `STORE_CHANGED` → `advance` với `review: undefined`.
- [ ] **Step 4:** Chạy `test:telegram-stores`, `test:telegram-ordering`, `test:telegram-checkout`, `test:whatsapp-checkout`, `test:compliance` → PASS.
- [ ] **Step 5:** Commit `feat: Chọn quán theo khu vực khi chốt đơn`.

### Task 4: Ba quán gần nhất, và vị trí không bị giữ lại

**Files:** Modify `src/lib/channels/{store-step,checkout-flow,worker,types}.ts`; Test `scripts/test-telegram-stores.cjs`

**Interfaces — Produces:**

```ts
export const LOCATION_CONSENT_VERSION = "vi-tri-1";     // store-step.ts, cạnh câu xin phép
export function nearestList(views: StoreView[], point: GeoPoint, fulfillment, now: number): OutboundMessage;
// ComplianceEvent.type thêm "LOCATION_CONSENT"; detail = phiên bản câu xin phép
// FlowResult thêm event?: { type: "LOCATION_CONSENT"; detail: string }; worker ghi qua `event()`
```

- [ ] **Step 1: Viết test:**
  - `nearest three`: gửi vị trí → tin 1 "Đã nhận vị trí. Mình tính xong khoảng cách và không giữ lại." kèm gỡ bàn phím; tin 2 liệt kê đúng thứ tự, có khoảng cách, địa chỉ, tình trạng; chỉ quán đang nhận đơn có nút; luôn có *Chọn theo khu vực*.
  - `consent is recorded once per location`: sự kiện có `detail: "vi-tri-1"`, không có toạ độ. Test này ghim nguyên văn câu xin phép cùng phiên bản, nên sửa câu mà quên đổi phiên bản thì test đỏ. Chọn theo khu vực không tạo sự kiện.
  - `the location is nowhere`: gửi `10.123457, 106.765433`, đi hết tới khi đặt đơn, rồi nhắn một câu tự do cho AI. Tìm `10.12345`, `106.76543` và từng nhãn khoảng cách đã hiện trong: mọi file dưới `LOCAL_DATA_DIR`, mọi dòng log (`captureLogs`), `services.channelStateService.get`, và dữ liệu gọi `processChat`. Kết quả phải là 0 ở mọi nơi.
- [ ] **Step 2:** → FAIL. **Step 3:** Viết nhánh bước `store` của `shareLocation`. **Step 4:** → PASS, chạy lại các lệnh của Task 3.
- [ ] **Step 5:** Commit `feat: Gợi ý ba quán gần khách nhất`.

### Task 5: Khách quen

**Files:** Modify `src/lib/channels/{types,commerce,store-step,checkout-flow}.ts`; Test `scripts/test-telegram-stores.cjs`

**Interfaces — Produces:** `savedContact.storeId?: string`; `orderContact()` trả thêm `storeId?`.

- [ ] **Step 1: Viết test:**
  - `six taps`: đơn đầu có quán, *Lưu cho lần sau*, đơn hoàn tất → *Đặt lại đơn này*, *Xác nhận thao tác*, *Chốt đơn*, *Nhận tại quán*, *Dùng thông tin này*, *Đặt đơn*: đúng 6 lần bấm, không gõ, đơn mới cùng quán. Thẻ thông tin có dòng "Nhận tại: {tên}".
  - `saved store closed`, `hidden`, `no such method`: hỏi lại quán, có nêu tên quán lần trước không nhận đơn được.
  - *Nhập thông tin khác* và *Xóa thông tin đã lưu*: hỏi lại quán nếu quán đang dùng là quán đã lưu; quán khách vừa tự chọn thì giữ.
  - Thông tin lưu trước khi có tính năng này (không có `storeId`): vẫn dùng được, chỉ hỏi thêm quán. Đặt ở quán khác quán đã lưu thì mời lưu lại.
- [ ] **Step 2:** → FAIL. **Step 3:** Trong `decideStore`, khi chưa có `draft.storeId` và chưa `contactAsked`, thử `savedContact.storeId`. **Step 4:** → PASS, kèm `test:telegram-ordering`.
- [ ] **Step 5:** Commit `feat: Nhớ quán của khách quen`.

### Task 6: Gõ tên quán và hỏi về quán

**Files:** Create `src/lib/store-question.ts`; Modify `src/lib/channels/{store-step,checkout-flow}.ts`; Test `scripts/test-telegram-stores.cjs`

**Interfaces — Produces:** `asksAboutStores(message: string): boolean`; `storeAnswer(views: StoreView[], now: number): string`.

Câu trả lời mở đầu bằng "Đây là các quán demo của khoá luận, không phải cửa hàng KFC:", rồi mỗi quán một dòng: tên, địa chỉ, tình trạng. Tối đa 10 quán, còn lại ghi số lượng.

- [ ] **Step 1: Viết test:**
  - Nhận ra, có dấu và không dấu: "quán nào gần mình", "có mấy cửa hàng", "địa chỉ quán ở đâu", "quan nao gan day", "chi nhánh nào đang mở". Không nhận: "món nào gần giống burger tôm", "cho mình 2 pepsi", "giao tới cửa hàng của mình ở 12 đường Thử Nghiệm", "quán có gà cay không".
  - Đang ở bước tên: trả lời rồi hỏi lại tên, không lưu câu hỏi thành tên. Ở bước địa chỉ: "Cửa hàng gần chợ, 12 đường Thử Nghiệm" được nhận là địa chỉ.
  - Chưa bật quán nào, và trên WhatsApp: câu hỏi đi tới AI như hiện nay. Khi đã bật quán: `agentCalls === 0`.
  - Ở bước chọn quán: gõ đúng tên quán (không dấu) → chọn quán; gõ đúng tên khu vực → danh sách quán; phím chữ *Chọn theo khu vực* → danh sách khu vực. Cả ba đều gỡ bàn phím. Chữ khác → đi tới AI.
- [ ] **Step 2:** → FAIL. **Step 3:** Viết trong `checkoutText`, sau phần "huỷ chốt đơn" và trước phần mã giảm giá; bỏ qua bước `address`. **Step 4:** → PASS, kèm `test:tool-agent` và `test:telegram-checkout`.
- [ ] **Step 5:** Commit `feat: Trả lời câu hỏi về quán demo`.

### Task 7: Tin báo đơn sẵn sàng

**Files:** Modify `src/lib/channels/order-notifications.ts`, `src/app/api/admin/orders/route.ts`; Test `scripts/test-telegram-stores.cjs`

**Interfaces — Produces:** `OrderStatusUpdate.store?: { name: string; address: string }`, route chỉ truyền khi `updated.store?.id` có.

- [ ] **Step 1: Viết test:** Telegram, nhận tại quán, có quán → `Đơn {mã} đã sẵn sàng, mời bạn đến {tên}, {địa chỉ} để nhận món.`; giao hàng, đơn không có quán, và WhatsApp → câu như hiện nay. Đi qua route PATCH thật, không chỉ gọi hàm.
- [ ] **Step 2:** → FAIL. **Step 3:** Viết code. **Step 4:** → PASS, kèm `test:whatsapp-checkout`.
- [ ] **Step 5:** Commit `feat: Ghi tên quán trong tin báo sẵn sàng`.

### Task 8: Quyền riêng tư, tuân thủ và tài liệu

**Files:** Modify `src/app/privacy/page.tsx`, `scripts/smoke-chat.cjs`, `docs/graduation/participant-consent.md`, `docs/compliance.md`, `docs/business-rules.md`, `docs/telegram-channel.md`, `docs/graduation/report-introduction.md`, `docs/graduation/report-design.md`, `docs/superpowers/specs/2026-12-23-telegram-ordering-design.md`

- [ ] **Step 1: Sửa test trước:** smoke test của `/privacy` đòi thêm "vị trí", "chỉ dùng một lần để tính khoảng cách", "tự xoá tin vị trí", và không còn câu "email, ngày sinh hay vị trí của bạn". Chạy → FAIL.
- [ ] **Step 2:** `/privacy` và phiếu đồng ý: thêm vị trí (chỉ trên Telegram, chỉ khi khách bấm nút; dùng làm gì; không lưu; tin vị trí vẫn nằm trong cuộc trò chuyện tới khi khách tự xoá). Bỏ "vị trí" khỏi câu không thu thập; phần tóm tắt tiếng Anh sửa cùng nghĩa.
- [ ] **Step 3:** `compliance.md`: sửa C-DP-2, thêm C-DP-9 cho vị trí, kèm nguyên văn câu xin phép `vi-tri-1`, tên test và điều khoản Nghị định 356/2025 **sau khi đối chiếu bản chính thức**. `business-rules.md`: R-STORE-03 (khách tự chọn quán), R-STORE-04 (vị trí dùng một lần).
- [ ] **Step 4:** Chương 1 và 3: phạm vi "nhiều chi nhánh" sửa theo câu trong thiết kế. `telegram-channel.md`: cách nhập quán, cách tắt, phần chưa thử với bot thật. Thiết kế 23/12: ghi dòng "Không xin vị trí" đã đổi. **Không** ghi đã thử trên bot AWS.
- [ ] **Step 5:** Kiểm liên kết, commit `docs: Cập nhật quyền riêng tư cho vị trí`.

### Task 9: Kiểm cuối, thử bot trên máy và PR

- [ ] **Step 1:** `npm run check`, `npm run team:check`, `npm run test:team`, `git diff --check` → PASS.
- [ ] **Step 2:** Phá thử từng quy tắc, mỗi lần phải có test đỏ: ghi toạ độ vào bản nháp; bỏ kiểm giờ của quán; bỏ kiểm cửa hàng chung trước khi hỏi; cho quán đóng có nút; bỏ sự kiện đồng ý; bật bước này cho WhatsApp.
- [ ] **Step 3:** Người dùng thử bot trên máy (`LOCAL_DATA_DIR=.local/telegram-demo`, AI giả lập, 3 quán demo) bằng điện thoại Android, iPhone, Telegram Web và bản máy tính. Ghi rõ máy nào có nút gửi vị trí, máy nào không.
- [ ] **Step 4:** Mở PR theo mẫu, liệt kê mọi câu mới cho khách. Phát hành lên AWS là việc riêng, cần duyệt riêng.
