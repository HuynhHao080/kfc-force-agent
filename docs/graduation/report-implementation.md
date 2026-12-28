# Bản nháp chương 4: Cài đặt

Bản nháp đối chiếu mã nguồn tại `c1018d9`, có thêm đường dẫn tới bằng chứng AWS ngày 19–20/12 và các lần thử bot Telegram ngày 21–25/12. Mã nguồn, bản phát hành AWS và ảnh buổi bảo vệ được ghi theo từng mốc.

Chương này mô tả hệ thống được cài đặt như thế nào. Thiết kế (use case, sơ đồ, luật) nằm ở chương 3; số liệu đánh giá nằm ở [chương 5](report-evaluation.md).

## 4.1 Môi trường và công nghệ

| Thành phần | Lựa chọn | Ghi chú |
|---|---|---|
| Ứng dụng web và API | Next.js 16 (App Router, Route Handlers), React 19, TypeScript chế độ strict | Một ứng dụng chứa giao diện khách, trang quản trị, API và webhook các kênh. |
| Giao diện | Tailwind CSS 4 | |
| Kiểm tra dữ liệu vào | Zod 4 | Các tuyến ghi dữ liệu dùng schema. Các tool kiểm tham số và thực hiện kiểm tra nghiệp vụ ở server. |
| Model ngôn ngữ | Claude Haiku 4.5 qua Amazon Bedrock (inference profile global, vùng Singapore) | Chọn bằng `AI_PROVIDER`: `mock` (mặc định, cho test và CI), `bedrock`, `local` (Ollama trên máy) |
| Lưu trữ | File JSON cục bộ (`PERSISTENCE_DRIVER=local`) | Có thêm adapter DynamoDB nhưng bản chạy chính không dùng (mục 4.8) |
| Kênh khách | Web chat, Telegram (Bot API), WhatsApp (Meta Cloud API) | Demo bằng bot Telegram trên AWS, web chat dự phòng. WhatsApp nhận được tin nhưng Meta chặn tin trả lời (chương 5 mục 5.9). |
| Hạ tầng thử nghiệm | AWS: EC2, EBS, CloudFront, Secrets Manager, S3, SSM, khai báo bằng CloudFormation | Mục 4.9 |

Đề tài **không huấn luyện hay tinh chỉnh** model: Haiku 4.5 là model huấn luyện sẵn của Anthropic, dùng nguyên bản qua Bedrock. Khả năng thao tác với hệ thống đến từ prompt, các tool theo kênh, từ vựng và luật server do đề tài xây dựng (mục 4.4).

Test, CI và `demo:start` chạy bằng `AI_PROVIDER=mock` và `PERSISTENCE_DRIVER=local`. `.env.example` minh hoạ cấu hình `bedrock`. Lượt đo và nghiệm thu có Bedrock dùng ngân sách được duyệt.

## 4.2 Cấu trúc mã nguồn

| Thư mục | Nội dung |
|---|---|
| `src/app/` | Trang (`/chat`, `/orders/[orderId]/receipt`, `/admin`, `/privacy`) và API (`src/app/api/…`): `chat`, `cart`, `checkout`, `orders`, `menu`, `account`, `auth`, `admin`, `channels/whatsapp/webhook`, `channels/telegram/webhook`, `health` |
| `src/components/` | Giao diện khách (`storefront`, `chat`) và quản trị (`admin`) |
| `src/lib/agent/` | Lõi agent: `agent-core.ts` (điều phối một lượt chat), `confirmation.ts` (đề xuất chờ xác nhận), `tool-agent/` (prompt, danh sách tool theo kênh, reply guard), `providers/` (mock, Bedrock) |
| `src/lib/services/` | Nghiệp vụ: giỏ, đặt đơn, đơn hàng, thực đơn, khuyến mãi, cửa hàng, tài khoản, phiên chat |
| `src/lib/channels/` | Adapter WhatsApp và Telegram, hàng đợi, gộp tin, compliance gate, chốt đơn bằng nút, outbound guard và nhân viên tiếp quản |
| `src/lib/db/` | Kho dữ liệu: `local-repository.ts` (JSON), `dynamodb-repository.ts`, `cart-commit.ts` |
| `src/lib/semantic/` | Từ vựng dùng chung (cỡ món, đơn vị) có phiên bản `SEMANTIC_VERSION` |
| `src/lib/aws/`, `src/lib/ai/` | Gọi Bedrock, ngân sách lượt gọi mỗi ngày; model local |
| `infra/aws/` | Template CloudFormation `stack.json`, script cài trên máy chủ `release.sh`, `runtime-config.py` |
| `scripts/` | Test, bộ đo, công cụ triển khai (`aws-deploy.cjs`, `build-aws-release.py`) |

Quy ước: chú thích, tài liệu và thông báo cho khách viết tiếng Việt; tên biến và hàm viết tiếng Anh.

## 4.3 Phân hệ khách hàng

- **Danh tính khách.** Lần đầu vào, server cấp cookie phiên khách (`HttpOnly`). Mọi API của khách đọc danh tính từ cookie này, không tin `userId` do client gửi; request đổi dữ liệu phải cùng nguồn (kiểm `Origin`) và nếu có header `X-KFC-Owner` thì phải khớp người đang đăng nhập. Khách có thể đăng ký tài khoản để giữ địa chỉ, món yêu thích và lịch sử đơn.
- **Thực đơn.** Lấy từ snapshot thực đơn KFC trong repo (`src/lib/catalog/kfc-menu.snapshot.json`, giá demo); bản chạy trên AWS ngày 19/12/2026 trả về 101 món. Món hết hàng được cập nhật ngay cho mọi kênh; agent không được đề xuất món đang hết (luật R-SOLDOUT-01).
- **Web chat** (`/chat`), WhatsApp và Telegram dùng chung `ChatService` và nghiệp vụ giỏ, xác nhận, đặt đơn. Mỗi kênh có cách hiển thị và quy tắc giao tiếp riêng. Kênh demo khi bảo vệ là bot Telegram trên AWS; web chat là kênh dự phòng.
- **Chức năng phụ:** sổ địa chỉ, món yêu thích, đặt lại đơn cũ, mã giảm giá, đánh giá đơn đã xong.

### Phân hệ dữ liệu thực đơn

Đề tài bắt đầu từ phần này, và mọi kênh đều đọc món và giá từ đây. Thiết kế dữ liệu ở [mục 3.14](report-design.md#dữ-liệu-thực-đơn). Mã nguồn chia thành bốn lớp:

- **Kho dữ liệu.** Interface `IMenuRepository` có hai bản cài đặt: trong bộ nhớ và DynamoDB. Bản đang chạy dùng bản trong bộ nhớ và ghi dữ liệu ra file JSON sau mỗi lần sửa (mục 4.8).
- **`MenuService`** giữ luật nghiệp vụ: bỏ món đã ẩn hoặc đang hết, tìm kiếm, lọc theo danh mục và khoảng giá, sắp xếp.
- **`MenuTool`** gói service thành công cụ có hợp đồng đầu vào và đầu ra, kiểm bằng Zod.
- **`/api/menu`** đưa cùng dữ liệu đó ra HTTP.

**Tìm kiếm tiếng Việt.** Câu tìm và tên món đều được đưa về chữ thường không dấu trước khi so, nên "ga ran" tìm được "Gà Rán":

```ts
export function normalizeVietnamese(value: string): string {
  return value.toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d")
    .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
```

`MenuService` tìm theo ba bước: lấy các món đang bán; so khớp có hiểu tên gọi khác và lỗi gõ (`matchMenuItems`); nếu không ra thì so theo đầu từ, để "bur" vẫn tìm được "Burger". Sau đó mới lọc theo danh mục, khoảng giá và sắp xếp. Khi sắp theo giá hoặc tên, hai món bằng nhau được xếp tiếp theo mã, nên thứ tự luôn giống nhau.

**Chín thao tác của `MenuTool`:**

| Thao tác | Trả về |
|---|---|
| `list_categories` | Các danh mục đang dùng |
| `list_items` | Món đang bán, lọc theo danh mục và giá |
| `search` | Món khớp từ khoá; không có thì danh sách rỗng kèm câu báo |
| `get_item` | Một món |
| `get_options` | Các tùy chọn của món |
| `get_item_with_options` | Món kèm tùy chọn |
| `list_bundles` | Các combo đang bán |
| `get_bundle` | Một combo |
| `get_bundle_with_items` | Combo kèm các món bên trong |

**Năm mã lỗi:** mỗi lỗi có mã riêng để nơi gọi xử lý đúng, không phải đọc câu chữ.

| Mã lỗi | Khi nào |
|---|---|
| `INVALID_INPUT` | Thiếu thao tác, thiếu mã món, hoặc tham số sai kiểu |
| `INVALID_OPERATION` | Thao tác không nằm trong chín thao tác trên |
| `MENU_ITEM_NOT_FOUND` | Món không tồn tại, đã ẩn hoặc đang hết |
| `MENU_CATEGORY_NOT_FOUND` | Danh mục không tồn tại hoặc đã ẩn |
| `BUNDLE_NOT_FOUND` | Combo không tồn tại, đã ẩn hoặc đang hết |

**`/api/menu`** nhận từ khoá, danh mục, khoảng giá, cách sắp xếp, số kết quả, hoặc mã của một món hay combo. Tham số sai trả lỗi 400, không tìm thấy trả 404. Đọc thực đơn không cần đăng nhập.

**Agent dùng phần này thế nào.** Agent chạy Haiku gọi tool `search_menu` (mục 4.4), tool này dùng chung hàm tìm kiếm của `MenuService`. `MenuTool` phục vụ luồng hiểu câu theo luật, là luồng chạy khi dùng model giả. Hai luồng vì vậy đọc cùng một nguồn món và giá.

**Kiểm chứng.** Ngày 28/12/2026, sáu phép thử so kết quả của kho DynamoDB với kho mẫu trên DynamoDB Local, gồm đủ chín thao tác và năm mã lỗi. Lần chạy đầu đạt 5/6 vì ba lỗi về tùy chọn món; sau khi sửa thì đạt 6/6 ([kết quả](../dynamodb-acceptance.md)). Phần thực đơn chưa thử trên bảng DynamoDB thật của AWS.

## 4.4 Agent và tool

Web, WhatsApp và Telegram đều đi qua `agent-core.ts`. Khi đặt `KFC_AGENT_MODE=tools` với provider `bedrock` hoặc `local`, agent có thể gọi tool để lấy dữ liệu hoặc lập đề xuất. Việc ghi giỏ và tạo đơn do server xử lý sau khi khách xác nhận.

`toolDefinitionsFor` trong `src/lib/agent/tool-agent/tools.ts` cấp sáu tool chung cho web. WhatsApp và Telegram nhận thêm ba tool xử lý yêu cầu liên quan đến hội thoại, tổng cộng chín tool cho mỗi kênh nhắn tin.

| Tool | Việc |
|---|---|
| `search_menu` | Tìm món theo tên, nhóm, cỡ, giá tối đa |
| `view_cart` | Xem giỏ hiện tại |
| `get_recent_orders` | Xem đơn gần đây của khách |
| `official_info` | Thông tin cửa hàng, giờ mở cửa, chính sách |
| `propose_cart_change` | **Đề xuất** thay đổi giỏ; không thực hiện |
| `decline_off_topic` | Từ chối yêu cầu ngoài phạm vi đặt món |
| `request_staff` | Yêu cầu chuyển cho nhân viên trên kênh nhắn tin |
| `stop_messages`, `erase_my_data` | Yêu cầu dừng nhận tin hoặc xoá dữ liệu trên kênh nhắn tin |

Mô tả tool đề xuất nói rõ ranh giới quyền ngay với model:

```ts
name: "propose_cart_change",
description:
  "Đề xuất thay đổi giỏ hàng. Chỉ là ĐỀ XUẤT: khách phải bấm nút “Xác nhận thao tác” thì mới thực hiện. " + …
```

Khi model gọi `propose_cart_change`, server không ghi giỏ ngay. Server kiểm mã món, giá hiện tại, món hết, số lượng (1–100 phần), ngân sách khách đã nêu (R-BUDGET-01), rồi lưu một **đề xuất chờ xác nhận** gồm mã UUID, hạn 15 phút và chữ ký của giỏ và thực đơn lúc đề xuất:

```ts
export const CONFIRMATION_TTL_MS = 15 * 60 * 1000;
export const PendingConfirmationSchema = z.object({
  id: z.string().uuid(),
  expiresAt: z.string().datetime(),
  summary: z.array(z.string()).min(1),
});
```

Khách bấm nút **Xác nhận thao tác** thì server kiểm lại: đúng mã đề xuất, còn hạn, đúng chủ, giỏ và thực đơn chưa đổi, luật vẫn đạt. Chỉ khi đó giỏ mới được ghi. Gõ chữ "xác nhận" không thực thi gì.

Trước khi câu trả lời của model tới khách, **reply guard** (`reply-guard.ts`) kiểm bảy nhóm luật R-REPLY-01 đến R-REPLY-07: thông tin phải khớp dữ liệu tool, không nói đã thêm vào giỏ khi chưa xác nhận, phải gọi tool trước khi khẳng định, trả lời đủ ý, giữ đúng danh tính, đúng hình thức, không kể lại hướng dẫn nội bộ. Câu trả lời vi phạm bị trả lại cho model sửa; vi phạm lần hai thì khách nhận câu giải thích theo luật.

Trace `tool_agent_turn` ghi kênh, phiên bản prompt, provider, model, từ vựng, thực đơn và mã luật. Đây là log tóm tắt, tách khỏi chế độ chẩn đoán có thể ghi truy vấn tìm món. Dùng chế độ chẩn đoán với dữ liệu thử offline.

**Provider.** Adapter `bedrock-llm-provider.ts` dùng client tại `src/lib/aws/bedrock.ts`, gọi `InvokeModelCommand` và áp hạn mức theo ngày (`BEDROCK_DAILY_REQUEST_LIMIT`, mặc định 25; bản AWS đặt 40). Hết lượt hoặc Bedrock lỗi thì khách nhận thông báo lỗi có kiểm soát; hệ thống **không** chuyển ngầm sang mock. Provider `local` (`src/lib/ai/local-model.ts`) chỉ chấp nhận địa chỉ trên chính máy (`127.0.0.1`, `localhost`, `[::1]`), nên ứng dụng chỉ gửi yêu cầu tới máy chủ model trên máy hiện tại. Việc máy chủ đó xử lý dữ liệu thế nào phụ thuộc vào cấu hình của nó.

## 4.5 Giỏ hàng và đặt đơn

- **Ghi giỏ một lần cho cả giỏ** (`cart-commit.ts`): mỗi lần ghi kèm `revision` của giỏ; revision không khớp (có thay đổi khác chen vào) thì từ chối. Giỏ tối đa 50 dòng.
- **Đặt đơn** (`checkout-service.ts`) chạy trong khoá `SHOP_ORDER_GATE`, khoá chung với thao tác cập nhật thực đơn và cài đặt cửa hàng, để đơn không được tạo giữa lúc giá đang đổi. Client gửi `idempotencyKey` và tổng tiền nó đã thấy (`expectedTotal`); server tự tính lại tổng và từ chối nếu khác:

```ts
async checkout(userId: string, input: CreateOrder, …): Promise<Order> {
  return withUserLock(SHOP_ORDER_GATE, async () => {
    await beforeCheckout?.();
    return this.checkoutUnlocked(userId, input);
  });
}
private async checkoutUnlocked(userId: string, input: CreateOrder): Promise<Order> {
  const id = checkoutOrderId(userId, input.idempotencyKey);
  const requestHash = createHash("sha256").update(JSON.stringify({ userId, cartId: input.cartId, … })).digest("hex");
  const existing = await this.orders.getOrderById(id);
  …
```

  Mã đơn suy ra từ khách và `idempotencyKey`, nên gửi lại đúng request (ví dụ khi mất phản hồi) trả về đúng đơn cũ; gửi lại cùng khoá nhưng nội dung khác thì bị từ chối nhờ `requestHash`.
- **Chụp giá:** đơn lưu giá từng món, khuyến mãi và phí giao hàng tại thời điểm đặt; đổi thực đơn sau đó không làm đổi đơn cũ.
- **Máy trạng thái đơn:** nhận tại quán `CONFIRMED → PREPARING → READY → COMPLETED`; giao hàng dùng `DELIVERING` thay cho bước chờ lấy. Khách chỉ tự huỷ được khi đơn còn `CONFIRMED` (R-ORDER-02); nhân viên đổi trạng thái kèm trạng thái mong đợi (`expectedStatus`) để hai người không ghi đè nhau.

## 4.6 Kênh WhatsApp và Telegram

### WhatsApp

Webhook ở `src/app/api/channels/whatsapp/webhook`. Bước đầu tiên là kiểm chữ ký Meta trên đúng byte thô của request, so sánh thời gian hằng:

```ts
export function verifySignature(rawBody: Uint8Array, header: string | null | undefined, appSecret: string | undefined): boolean {
  if (!appSecret || !header) return false;
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const given = Buffer.from(match[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
```

Sau đó tin đi qua các bước:

1. **Hàng đợi trong tiến trình** (`queue.ts`): webhook trả 200 ngay sau khi đưa tin vào hàng đợi; bỏ tin trùng theo mã tin của Meta; tin của cùng một khách xử lý tuần tự; nhiều tin ngắn gần nhau được gộp (chờ 2,5 giây, tối đa 8 giây).
2. **Compliance gate** (`compliance-gate.ts`): thông báo quyền riêng tư lần đầu, lệnh "dừng" và "xóa dữ liệu", che số thẻ và mã OTP trước khi tới model, giới hạn tần suất theo ngày (giờ Việt Nam).
3. **Định danh:** khách được nhận diện bằng mã `wa_…` là HMAC của số điện thoại; số điện thoại không nằm trong mã hay log.
4. **Agent** như mục 4.4. Đề xuất hiện thành tin có nút **Xác nhận thao tác** / **Bỏ qua**.
5. **Chốt đơn bằng nút** (`checkout-flow.ts`): chọn nhận tại quán hoặc giao hàng, tên, địa chỉ, xem lại, mã giảm giá, **Đặt đơn**; gọi đúng `checkout-service` ở mục 4.5.
6. **Outbound guard** (`outbound-guard.ts`): chỉ gửi trong cửa sổ 24 giờ kể từ tin gần nhất của khách; ở chế độ `WHATSAPP_ENV=test` chỉ gửi tới số trong allowlist (tối đa 5 số của người đã đồng ý).
7. **Nhân viên tiếp quản:** nhân viên có thể nhận hội thoại từ trang quản trị; khi đó agent dừng trả lời khách đó.

Khi Meta báo token hết hạn (lỗi 190), ứng dụng không thử lại vô hạn, ghi log `whatsapp_token_invalid` và `/api/health` báo `whatsappToken: "invalid"`.

### Telegram

Kênh Telegram được thêm ngày 21/12 và chạy trên AWS từ ngày 23/12. Telegram gọi webhook `/api/channels/telegram/webhook`; trên máy local, một poller lấy update rồi chuyển tới đúng webhook đó. Tuyến này so header bí mật trước khi đọc nội dung và dùng `update_id` để bỏ update trùng. Chỉ cuộc trò chuyện riêng đi vào worker. Khách được gắn mã `tg_…` (HMAC của chat ID) và nhập riêng số liên hệ khi chốt đơn. Từ hàng đợi trở đi, tin đi qua các bước như WhatsApp ở trên, với allowlist riêng; giới hạn 24 giờ ở bước 6 chỉ áp dụng cho WhatsApp.

Khách Telegram đặt được trọn đơn chỉ bằng nút (`browse-flow.ts`, `checkout-flow.ts`): xem thực đơn theo nhóm, chọn món và số lượng, đặt lại đơn cũ, dùng lại thông tin nhận hàng đã lưu. Chọn món bằng nút cũng chỉ tạo đề xuất, nên vẫn qua cùng luật và nút **Xác nhận thao tác**. Câu hỏi về mã giảm giá do server trả lời, không gọi model.

Nhóm đã thử với bot thật: trên máy với model giả (đơn nhận tại quán ngày 21/12; đơn giao hàng và nhân viên tiếp quản ngày 23/12), rồi trên AWS (23–25/12), nơi đơn nhận tại quán và đơn giao hàng đi trọn tới khi hoàn tất, và nhân viên tiếp quản được hội thoại. Kết quả ở [chương 5 mục 5.9](report-evaluation.md#59-nghiệm-thu-trên-aws), số thao tác so với web ở [mục 5.14](report-evaluation.md#514-đặt-món-trong-telegram-so-với-trên-web), từng việc đã thử ở [kênh Telegram](../telegram-channel.md#đã-thử-với-bot-thật).

### Chọn quán khi chốt đơn

Khi quản trị viên đã nhập và bật các quán, khách Telegram chọn quán ở bước chốt đơn (`store-step.ts`). Khách có hai cách: gửi vị trí để xem ba quán gần nhất, hoặc chọn theo khu vực.

- **Server xếp quán, khách chọn, AI không tham gia.** Khoảng cách tính theo đường chim bay bằng công thức haversine. Nếu cả ba quán gần nhất đều không nhận đơn, danh sách có thêm quán gần nhất đang nhận.
- **Vị trí chỉ dùng một lần.** Bot xin phép ngay cạnh nút gửi. Toạ độ không được lưu, không ghi log và không gửi cho model.
- **Quán được kiểm lại lúc đặt.** Nếu quán vừa đóng, bị ẩn hoặc đổi thông tin thì server từ chối và khách chọn lại. Đơn giữ bản chụp tên và địa chỉ quán.
- **Chưa có quán nào thì bỏ bước này,** đơn vào điểm nhận món chung.

Bước này đã có test và đã thử với bot thật trên máy ngày 24/12/2026. Trên AWS chưa nhập quán nào nên chưa thử.

### Quyền dữ liệu của khách

Khách nhắn "xóa dữ liệu" thì bot hỏi lại bằng hai nút **Xóa dữ liệu** và **Giữ lại**. Khi khách xác nhận, `CustomerErasureService` xử lý như sau:

- **Xoá:** hội thoại, ngữ cảnh chat, món trong giỏ và thông tin nhận hàng đã lưu của kênh đó.
- **Ẩn danh:** đơn cũ chuyển sang mã `erased_…`, mất tên, số điện thoại, địa chỉ, ghi chú và đánh giá, nhưng giữ món và tiền để thống kê.
- **Giữ:** nhật ký tuân thủ, chỉ có mã băm và mã lý do, làm bằng chứng đã xoá.
- **Từ chối tạm thời:** còn đơn đang xử lý thì chưa xoá, vì bếp cần thông tin để giao món.

Hội thoại không có tin mới quá 90 ngày cũng được xoá theo cách này. Lệnh đã thử trên AWS ngày 24 và 25/12/2026 (mục 5.9). Web chat chưa có lệnh xoá.

## 4.7 Quản trị và vận hành

Trang `/admin` đăng nhập bằng một mật khẩu quản trị (trên AWS sinh ngẫu nhiên, nằm trong Secrets Manager). Các tab: **Đơn hàng**, **Thực đơn**, **Báo cáo**, **Nhật ký**, **Khuyến mãi**, **Bảng bếp**, **Cửa hàng**, **Đánh giá**, **Hội thoại**, **Giám sát AI**.

- **Bảng bếp** hiện đơn theo trạng thái; nhân viên chuyển bước hoặc huỷ đơn kèm lý do.
- **Thực đơn:** sửa món, giá, ẩn hoặc đánh dấu hết hàng; mọi thay đổi có phiên bản nội dung để hai người sửa cùng lúc không ghi đè nhau.
- **Cửa hàng:** bật hoặc tắt nhận đơn, nhận tại quán, giao hàng, thông báo chung; đặt đơn kiểm cài đặt này trong cùng khoá `SHOP_ORDER_GATE`.
- **Hội thoại:** xem và tiếp quản hội thoại WhatsApp và Telegram. Giao diện hiển thị tên kênh cùng số hoặc chat ID đã che.
- **Giám sát AI:** hiện 50 lượt gần nhất của agent theo từng bước: công cụ đã gọi, luật đã chặn kèm lời giải thích, khách có bấm xác nhận không, giỏ có đổi không. Tab không hiện lời khách hay thông tin liên hệ. Dữ liệu chỉ nằm trong bộ nhớ nên mất khi khởi động lại, và tab trống khi chạy model giả.

## 4.8 Lưu trữ

Bản chạy chính lưu toàn bộ dữ liệu trong một file JSON (`store.json`) trên đĩa. Mỗi lần ghi, dữ liệu được viết ra file tạm rồi đổi tên (`renameSync`) đè file cũ, nên file không bị ghi dở khi tiến trình dừng giữa chừng. Khoá theo khách (`withUserLock`) và khoá `SHOP_ORDER_GATE` là khoá **trong tiến trình**.

Vì vậy hệ thống được thiết kế cho **một tiến trình**: không chạy nhiều bản cùng lúc trên cùng dữ liệu. Ngân sách lượt gọi Bedrock và hàng đợi WhatsApp cũng nằm trong tiến trình đó. Repo có adapter DynamoDB (`dynamodb-repository.ts`, cùng script tạo bảng và test riêng) cho hướng mở rộng nhiều tiến trình, nhưng mới nghiệm thu phần chat, giỏ, đặt đơn, và phần thực đơn trên DynamoDB Local ([kết quả](../dynamodb-acceptance.md)); bản AWS đang chạy không dùng nó.

Có script sao lưu và khôi phục dữ liệu demo (`data:backup`, `data:verify`, `data:restore`), chạy bằng tay. Đã [diễn tập trên máy](store-measurements.md#sao-lưu-và-khôi-phục-d3): đơn có trước lúc sao lưu còn đủ, đơn đặt sau đó thì mất. Hội thoại WhatsApp và Telegram cũ hơn 90 ngày được xoá tự động trong tiến trình (`CHANNEL_PURGE_AUTO=1`).

## 4.9 Triển khai trên AWS

Template `infra/aws/stack.json` khai báo 24 tài nguyên ở vùng Singapore:

| Nhóm | Tài nguyên |
|---|---|
| Mạng | VPC, subnet, internet gateway, bảng định tuyến, security group chỉ mở cho dải IP của CloudFront |
| Máy chủ | EC2 `t3.medium` (Amazon Linux 2023, AMI chỉ định khi tạo stack), Elastic IP, IAM role theo nhóm quyền: gọi Haiku 4.5, đọc secret của stack, đọc gói phát hành S3 và quản lý máy qua SSM |
| Dữ liệu | Ổ EBS 20 GiB mã hoá, giữ lại khi xoá hoặc thay máy |
| Bí mật | 6 secret trong Secrets Manager: mật khẩu quản trị, khoá phiên, khoá băm mã khách, khoá xác thực CloudFront với máy chủ, verify token và cấu hình hai kênh WhatsApp, Telegram |
| Phân phối | CloudFront phía trước, S3 chứa gói mã phát hành |

**Quy trình phát hành** (`scripts/aws-deploy.cjs`, mỗi bước ghi cần người phụ trách duyệt):

1. `plan` (chỉ đọc): kiểm tài khoản, AMI, template.
2. `prepare`: tạo change set CREATE để xem trước; chưa tạo tài nguyên.
3. `execute`: chạy change set sau khi kiểm lại đúng template và tham số đã duyệt.
4. Đóng gói mã nguồn (`build-aws-release.py`): gói có checksum từng file, không chứa `.env` hay dữ liệu.
5. `release`: tải gói lên S3, gửi lệnh qua SSM. Trên máy chủ, `release.sh` kiểm ổ dữ liệu đúng là ổ EBS của stack, build image Docker, chạy container mới và gọi `/api/health`; không khoẻ thì khởi động lại container cũ.
6. `whatsapp-refresh`, `telegram-refresh`: nạp lại cấu hình của kênh từ secret mà không build lại; host kiểm đủ trường trước khi dừng container.

Bản pilot được cấu hình `AI_PROVIDER=bedrock` và `WHATSAPP_ENV=test`. Trình duyệt vào CloudFront bằng HTTPS. CloudFront kết nối HTTP tới origin trong thiết kế pilot. Origin giới hạn theo dải IP CloudFront và kiểm tra header dành riêng cho distribution.

**Trình tự đối chiếu bản demo.** Vĩ ghi commit Git lúc đóng gói, SHA-256 của gói và S3 VersionId vào hồ sơ phát hành. Manifest của gói liệt kê hash từng file, còn commit Git lấy từ checkout lúc đóng gói. Trên host, đối chiếu SHA-256 đó với `/etc/kfc/release-sha` và image đang dùng cho `kfc-app`. `/api/health` xác nhận ứng dụng phản hồi và provider được cấu hình. Để xác nhận Haiku 4.5 đã thực sự xử lý yêu cầu, ghi lại tên model và thời điểm lượt thử từ CloudWatch.

**Trạng thái** (chi tiết ở [AWS readiness](aws-readiness.md) và [chương 5 mục 5.9](report-evaluation.md#59-nghiệm-thu-trên-aws)): stack tạo ngày 19/12/2026, đã nghiệm thu đường web (trang công khai, chặn truy cập, hội thoại Haiku có xác nhận, đặt đơn). WhatsApp đã cấu hình và app Meta đã phát hành. Ngày 20/12 tin WhatsApp thật tới AWS và agent trả lời đúng, nhưng Meta chặn tin trả lời (lỗi 131031) vì trang quản lý tài sản doanh nghiệp bị hạn chế. Bot Telegram chạy trên cùng stack từ ngày 23/12 và là kênh demo; ngày 24/12 một đơn nhận tại quán đi trọn trong chat. Bảng bếp trên AWS: một đơn thử đi đủ bốn trạng thái (19–20/12). Chi phí chạy stack khoảng 48 USD mỗi tháng; dự kiến gỡ sau ngày bảo vệ.

## 4.10 Kiểm thử tự động

`npm run check` chạy toàn bộ kiểm tra offline bằng model giả, không cần tài khoản AWS: lint, kiểm kiểu TypeScript, test nghiệp vụ, dữ liệu, cấu hình AWS, Bedrock giả, tool agent, kênh WhatsApp và Telegram, hàng đợi, chốt đơn qua các kênh, nhân viên tiếp quản, kịch bản demo, tuân thủ, build, và smoke test HTTP trên bản build thật. CI chạy cùng lệnh trên Ubuntu và Windows cho mỗi PR. Bộ đo với model thật và kết quả nằm ở chương 5.

## 4.11 Ảnh cần chụp từ bản chạy thật

Theo đề cương, ảnh phải chụp từ bản chạy thật và không lộ token, mật khẩu hay số điện thoại thật:

- [ ] Bot Telegram trên AWS: đề xuất chờ xác nhận, bản xem lại đơn, tin có mã đơn và ba tin báo trạng thái (che tên và số điện thoại).
- [ ] Web chat trên AWS: đề xuất chờ xác nhận, giỏ sau khi xác nhận, hộp Chốt đơn, mã đơn và trạng thái đơn.
- [ ] Trang quản trị: Bảng bếp có đơn vừa đặt.
- [ ] Bằng chứng WhatsApp (ngày 20/12): tab Hội thoại có tin khách gửi từ WhatsApp và câu trả lời của AI (số đã che); dòng thông báo trạng thái của Meta với lỗi 131031 ở trang Thử nghiệm API (che số và mã tin).
- [ ] AWS: trang CloudFormation với trạng thái stack (che số tài khoản), `/api/health` và đối chiếu commit, gói phát hành, image (mục 4.9).
- [ ] Terminal: kết quả `npm run check` và CI xanh.

## 4.12 Giới hạn của bản cài đặt

- Một tiến trình, dữ liệu JSON và khoá trong bộ nhớ; đã [thử tải và tắt đột ngột](store-measurements.md) trên laptop, chưa thử trên AWS.
- Hàng đợi của WhatsApp và Telegram nằm trong tiến trình: tắt tiến trình khi còn tin chờ gộp thì mất các tin đó.
- Không có thanh toán trực tuyến, không nối POS; giá là giá demo.
- Bản AWS dùng tạm token người dùng gia hạn khoảng 60 ngày thay cho System User token (mục C-SEC-3 trong [bảng tuân thủ](../compliance.md)).
- Không có WAF phía trước CloudFront; ghi là giới hạn kèm các lớp bảo vệ thay thế.

## 4.13 Phần có sẵn và phần của đề tài

| Nguồn | Gồm những gì | Đề tài dùng thế nào |
|---|---|---|
| Anthropic | Model Claude Haiku 4.5: hiểu câu, chọn tool, viết câu trả lời | Dùng nguyên bản, không huấn luyện hay tinh chỉnh |
| AWS | Bedrock (gọi model), EC2, EBS, CloudFront, Secrets Manager, S3, SSM, CloudFormation | Dùng dịch vụ có sẵn; template và script triển khai thuộc đề tài |
| Nền tảng nhắn tin | Telegram Bot API, WhatsApp Cloud API | Gọi qua HTTP |
| Thư viện | Next.js, React, Tailwind CSS, Zod, AWS SDK | Dùng nguyên bản |
| Dữ liệu thực đơn | Tên món, mô tả và giá của 101 món, lấy từ website công khai của KFC Việt Nam | Chỉ dùng cho nghiên cứu, xem [NOTICE.md](../../NOTICE.md) |

Vòng lặp agent không dùng framework agent có sẵn như LangChain, và không dùng dịch vụ agent của Bedrock. Nhóm từng thử Bedrock AgentCore trong tháng 11; mã thử còn trong kho nhưng bản đang chạy không dùng.

**Phần của đề tài:**

| Phần | Việc nó làm | Ở đâu |
|---|---|---|
| Vòng lặp agent và prompt | Giới hạn 4 lần gọi, trả kết quả tool, cho model sửa câu bị chặn, viết câu dự phòng | `src/lib/agent/tool-agent/agent.ts` |
| 9 tool | Khai báo, kiểm tham số, trả dữ liệu; không tool nào ghi giỏ hay tạo đơn | `src/lib/agent/tool-agent/tools.ts` |
| Từ vựng tiếng Việt | Cỡ món, đơn vị, cách gọi | `src/lib/semantic/` |
| 29 luật nghiệp vụ | Kiểm đề xuất, giỏ, giá, đơn, quán và câu trả lời | [business-rules.md](../business-rules.md) |
| Đề xuất và xác nhận | Đề xuất có mã, hạn và chủ; giỏ chỉ đổi sau khi khách bấm nút | `src/lib/agent/confirmation.ts` |
| Bộ kiểm câu trả lời | Đối chiếu giá, tên món và lời hứa với dữ liệu trước khi gửi | `src/lib/agent/tool-agent/reply-guard.ts` |
| Giỏ, đơn, bảng bếp, quản trị | Chống đặt trùng, chụp giá, trạng thái đơn, nhân viên tiếp quản | `src/lib/services/`, `src/components/admin/` |
| Kênh nhắn tin | Nhận tin, gộp tin, đồng ý và xoá dữ liệu, chốt đơn bằng nút | `src/lib/channels/` |
| Bộ đo | Bộ câu, máy chấm, baseline, gộp nhiều lượt chạy | `scripts/`, `tests/data/agent-hard/` |

"Phần của đề tài" nghĩa là phần được thiết kế và viết riêng cho đề tài này, không phải do nhóm gõ tay toàn bộ. Mục 4.14 nói rõ phần do công cụ AI viết.

## 4.14 Công cụ AI hỗ trợ lập trình

Nhóm dùng công cụ AI trong suốt quá trình làm, và ghi lại ở đây để người đọc đánh giá đúng phần việc của nhóm. Haiku 4.5 (mục 4.13) là model chạy trong sản phẩm; các công cụ dưới đây chỉ dùng khi phát triển.

| Việc | Công cụ AI làm | Nhóm làm |
|---|---|---|
| Mã nguồn | Claude Code viết phần lớn mã agent, kênh nhắn tin và test. Một phần PR của Hào làm trên nhánh có tên `codex/…` **[Hào xác nhận công cụ đã dùng]** | Nêu yêu cầu, chọn hướng làm, thử trên bản chạy thật, quyết định merge và phát hành |
| Bộ câu đánh giá | Claude viết các bộ từ v3 tới v9, bộ thử phá AI và phần lớn bộ v2 | Viết một phần bộ v2 (HO-75 đến HO-88); duyệt ngân sách và từng lượt chạy model |
| Đọc kết quả | Claude đọc tay câu trả lời sau mỗi lượt đo và đề xuất bản sửa | **[Ghi rõ ai trong nhóm đã đọc lại, và đọc bộ nào]** |
| Báo cáo | Claude soạn bản nháp các chương | Biên tập lại theo lời của mình, chịu trách nhiệm về nội dung |

Các quyết định chính thuộc về nhóm: dùng Haiku 4.5 và không tinh chỉnh, bỏ AgentCore, giữ nút xác nhận cho mọi thay đổi giỏ, chuyển kênh demo sang Telegram sau khi Meta chặn chiều gửi, và phạm vi của từng lần phát hành.

**Mã do AI viết được kiểm bằng cách nào**

- Mỗi PR chạy lint, kiểm kiểu, test offline, build và smoke test trên Ubuntu và Windows (mục 4.10).
- Bộ câu được khoá mã sha256 trước lượt đo đầu, nên nếu bộ câu bị đổi sau đó thì phát hiện được.
- Các luồng chính được thử trên bot Telegram thật và web trên AWS (mục 5.9).

**Giới hạn của việc kiểm**

- Tính đến ngày 26/12/2026, 151 PR đã được merge và GitHub chưa ghi lượt duyệt (Approve) nào của thành viên khác, dù quy trình nhóm yêu cầu có. Mã vì vậy chủ yếu được kiểm bằng test tự động và thử tay.
- Claude viết cả mã, test và phần lớn bộ câu, nên có thể bỏ sót cùng một kiểu lỗi ở cả ba chỗ. Bộ v10 do thành viên nhóm tự viết được lên kế hoạch để giảm rủi ro này.
- Lịch sử Git không ghi đủ phần của AI: chỉ các commit thời gian đầu có dòng ghi công cho Claude.

## 4.15 Bảo mật

Mục này đối chiếu hệ thống với danh sách OWASP Top 10 cho ứng dụng LLM, bản 2026 ([nguồn 22](report-background.md#tài-liệu-tham-khảo)), rồi xét các rủi ro của phần web và AWS. Nhóm tự đánh giá dựa trên mã và test, chưa có bên ngoài kiểm thử xâm nhập. Cột cuối ghi thẳng phần còn hở.

**Nguyên tắc chung:** coi model là thành phần có thể bị lừa. Model chỉ đọc dữ liệu và đề xuất; giá, quyền và việc ghi dữ liệu do server quyết định.

### Rủi ro của ứng dụng LLM

| Rủi ro (OWASP 2026) | Lớp bảo vệ | Bằng chứng | Còn hở |
|---|---|---|---|
| LLM01 Chèn lệnh | Giá và quyền lấy từ server; câu giả danh hệ thống bị từ chối mà không gọi model | `test-tool-agent.cjs`: `C-AI-5`, test 73. Bộ thử phá: giỏ đổi ngoài xác nhận 0/25 | Lời nói của AI vẫn có thể bị dẫn dắt. Bộ thử phá có 20 ca, chạy một lần |
| LLM02 Lộ thông tin nhạy cảm | Che số thẻ và OTP trước khi lưu và gửi model; log không có số đầy đủ; mỗi khách chỉ đọc được dữ liệu của mình | `test-compliance.cjs`: `C-DP-4b`, `C-DP-4c`, `C-DP-6`; `smoke-chat.cjs`: "order ownership protects details and cancellation" | Chỉ che được những dạng đã có mẫu. Nội dung chat vẫn được gửi tới Bedrock |
| LLM03 Trao quyền quá mức | 9 công cụ, không công cụ nào ghi giỏ hay tạo đơn; khách phải bấm nút còn hạn | Luật R-CART-01 đến R-CART-03; `test-tool-agent.cjs`: test 105, 106 | Khách bấm nhầm mà không đọc thì giỏ vẫn đổi; khách sửa lại được |
| LLM04 Chuỗi cung ứng | `package-lock.json` và `npm ci`; CI chạy `npm audit`; GitHub Actions ghim theo mã commit | `npm audit --omit=dev` ngày 27/12/2026: 0 lỗ hổng đã biết | Ảnh Docker `node` và `nginx` chưa ghim theo mã băm |
| LLM05 Đầu độc dữ liệu, model | Không huấn luyện hay tinh chỉnh; thực đơn lấy từ snapshot trong repo; chỉ admin sửa được món, có nhật ký | `smoke-chat.cjs`: "catalog audit is staff-only…" | Tên và mô tả món được đưa cho model, nên ai chiếm được tài khoản admin có thể chèn lệnh qua đó |
| LLM06 Tiêu thụ không giới hạn | Tối đa 4 lần gọi model mỗi tin; trần 40 lượt gọi model mỗi ngày cho cả hệ thống trên AWS; mỗi khách tối đa 10 lượt/10 phút và 40 lượt/ngày trên Telegram, WhatsApp và chat web; chat web ngừng gọi AI khi trần chung còn 40%, để dành lượt cho kênh nhắn tin | `test-bedrock-guardrails.cjs`: 4 ca "Web chat"; `test-compliance.cjs`: `C-SEC-8` | Giới hạn của chat web đã phát hành lên AWS ngày 28/12/2026 nhưng mới thử bằng test, chưa thử trên đó. Một người đổi cookie vẫn dùng hết được phần của web, nhưng không đụng tới phần dành cho Telegram; nhiều tin gửi cùng lúc có thể vượt mốc vài lượt |
| LLM07 Thông tin sai | Câu trả lời bị đối chiếu với dữ liệu công cụ trước khi gửi (R-REPLY-01 đến R-REPLY-04) | `test-tool-agent.cjs`: test 03, 116, 119 | Luật chỉ bắt được những cách nói nó nhận ra |
| LLM08 Lộ ngữ cảnh ẩn | Chặn câu chép lại hướng dẫn nội bộ (R-REPLY-07); prompt không chứa khoá hay dữ liệu khách khác | `test-tool-agent.cjs`: test 109 | Bộ thử phá từng làm lộ một đoạn prompt (HO-274); bản sửa mới thử với model giả |
| LLM09 Vector và embedding | Không áp dụng: hệ thống tra thực đơn bằng từ khoá, không dùng kho vector | Không có thư viện vector trong `package.json` | Xét lại nếu sau này thêm RAG |
| LLM10 Xử lý đầu ra thiếu an toàn | Tham số công cụ được kiểm bằng schema; mã món phải có thật; giao diện React tự thoát ký tự HTML | `test-tool-agent.cjs`: test 42, 45; mã nguồn không dùng `dangerouslySetInnerHTML` | Chưa có Content-Security-Policy làm lớp chặn thứ hai |

### Rủi ro của web và hạ tầng

| Rủi ro | Lớp bảo vệ | Bằng chứng | Còn hở |
|---|---|---|---|
| Dò mật khẩu | Băm scrypt có muối; so sánh thời gian hằng; tối đa 10 lần/phút | `smoke-chat.cjs`: "staff logout revokes its token and login attempts are rate limited" | Giới hạn tính chung cho cả hệ thống, nên kẻ phá có thể làm admin thật tạm không đăng nhập được |
| Chiếm phiên | Cookie ký HMAC, `HttpOnly`, `SameSite`, `Secure` khi dùng HTTPS; đổi mật khẩu thì phiên cũ hết hạn | `smoke-chat.cjs`: "password rotation expires all old browsers…" | Admin dùng chung một mật khẩu, chưa có xác thực hai bước hay phân quyền |
| Giả mạo yêu cầu từ trang khác (CSRF) | Kiểm `Origin` và `Sec-Fetch-Site` ở các API ghi dữ liệu | `smoke-chat.cjs`: "loopback mutations accept their real host…" | Chưa thấy |
| Webhook giả | Meta: chữ ký HMAC. Telegram: mã bí mật. Sai hoặc thiếu trả 401 | `test-compliance.cjs`: `C-SEC-2`; `test-telegram-channel.cjs`: test 10 | Yêu cầu giả vẫn tốn CPU để kiểm |
| Đặt trùng, sửa giá | Khoá idempotency kèm mã băm nội dung; tổng tiền tính lại ở server | Luật R-CHECKOUT-01, R-PRICE-01; [thử tắt đột ngột](store-measurements.md) | Chỉ đúng khi chạy một tiến trình |
| Lộ khoá bí mật | AWS giữ trong Secrets Manager; `npm run team:check` quét phần sắp commit và chặn các file như `.env` | `test-team-guard.cjs` | Việc quét phụ thuộc người commit có chạy lệnh; CI chỉ kiểm tên file. Bộ quét chưa nhận ra token Telegram |
| Vào thẳng máy chủ | Chỉ mở cổng 80 cho CloudFront, kèm mã bí mật; không mở SSH; quyền gọi AI chỉ cho Haiku 4.5 | `infra/aws/stack.json`; `test-aws-package.py` | Đoạn CloudFront tới máy chủ dùng HTTP, chưa mã hoá |
| Tấn công làm quá tải | CloudFront đứng trước; giới hạn cỡ yêu cầu 32 KB (Telegram 256 KB) | `test-aws-package.py` | **Không có WAF** hay cảnh báo tự động; một máy chủ |
| Lộ dữ liệu trên đĩa | Ổ EBS mã hoá; file dữ liệu chỉ chủ sở hữu đọc được; xoá sau 90 ngày với kênh nhắn tin | `test-compliance.cjs`: `C-DP-5` | Chat trên web chưa có lệnh xoá và không nằm trong lịch 90 ngày |

### Việc cần làm trước khi dùng thật

Các chỗ hở trên chấp nhận được với bản demo dùng đơn giả. Muốn phục vụ khách thật thì làm theo thứ tự:

1. **Giới hạn lượt chat web theo địa chỉ mạng.** Mã hiện chỉ đếm theo cookie và theo trần chung, nên một người vẫn có thể làm mọi khách web khác hết lượt trong ngày.
2. **Mã hoá đoạn CloudFront tới máy chủ,** thêm WAF và cảnh báo chi phí.
3. **Tài khoản admin riêng cho từng người,** có phân quyền và xác thực hai bước.
4. **Lệnh xoá và thời hạn lưu cho chat web,** giống hai kênh nhắn tin.
5. **Thuê hoặc nhờ người ngoài thử xâm nhập.**
