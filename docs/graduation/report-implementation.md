# Bản nháp chương 4: Cài đặt

Bản nháp để sinh viên biên tập lại theo lời của mình. Mọi tên file, hằng số và trạng thái dưới đây lấy từ mã nguồn trên `main` ngày 19/12/2026 (`f80c5f5`). Khi đóng băng mã ngày 15/01, đối chiếu lại các chỗ ghi số liệu và thay ảnh minh hoạ bằng ảnh chụp từ bản chạy thật.

Chương này mô tả hệ thống được cài đặt như thế nào. Thiết kế (use case, sơ đồ, luật) nằm ở chương 3; số liệu đánh giá nằm ở [chương 5](report-evaluation.md).

## 4.1 Môi trường và công nghệ

| Thành phần | Lựa chọn | Ghi chú |
|---|---|---|
| Ứng dụng web và API | Next.js 16 (App Router, Route Handlers), React 19, TypeScript chế độ strict | Một ứng dụng chứa cả giao diện khách, trang quản trị, API và webhook WhatsApp |
| Giao diện | Tailwind CSS 4 | |
| Kiểm tra dữ liệu vào | Zod 4 | Mọi request và kết quả tool của model đều đi qua schema |
| Model ngôn ngữ | Claude Haiku 4.5 qua Amazon Bedrock (inference profile global, vùng Singapore) | Chọn bằng `AI_PROVIDER`: `mock` (mặc định, cho test và CI), `bedrock`, `local` (Ollama trên máy) |
| Lưu trữ | File JSON cục bộ (`PERSISTENCE_DRIVER=local`) | Có thêm adapter DynamoDB nhưng bản chạy chính không dùng (mục 4.8) |
| Kênh khách | WhatsApp Cloud API của Meta; web chat dùng khi thử và quản trị | |
| Hạ tầng thử nghiệm | AWS: EC2, EBS, CloudFront, Secrets Manager, S3, SSM, khai báo bằng CloudFormation | Mục 4.9 |

Đề tài **không huấn luyện hay tinh chỉnh** model: Haiku 4.5 là model huấn luyện sẵn của Anthropic, dùng nguyên bản qua Bedrock. Khả năng thao tác với hệ thống đến từ prompt, 9 tool, từ vựng và luật server do đề tài xây dựng (mục 4.4).

Mặc định khi chạy trên máy là `AI_PROVIDER=mock` và `PERSISTENCE_DRIVER=local`: không cần tài khoản AWS và không phát sinh chi phí. Model thật chỉ được gọi trong các lượt đo và nghiệm thu có duyệt ngân sách.

## 4.2 Cấu trúc mã nguồn

| Thư mục | Nội dung |
|---|---|
| `src/app/` | Trang (`/chat`, `/orders`, `/admin`, `/privacy`) và API (`src/app/api/…`): `chat`, `cart`, `checkout`, `orders`, `menu`, `account`, `auth`, `admin`, `channels/whatsapp/webhook`, `health` |
| `src/components/` | Giao diện khách (`storefront`, `chat`) và quản trị (`admin`) |
| `src/lib/agent/` | Lõi agent: `agent-core.ts` (điều phối một lượt chat), `confirmation.ts` (đề xuất chờ xác nhận), `tool-agent/` (prompt, 9 tool, reply guard), `providers/` (mock, Bedrock) |
| `src/lib/services/` | Nghiệp vụ: giỏ, đặt đơn, đơn hàng, thực đơn, khuyến mãi, cửa hàng, tài khoản, phiên chat |
| `src/lib/channels/` | Kênh WhatsApp: hàng đợi, gộp tin, compliance gate, luồng chốt đơn bằng nút, outbound guard, nhân viên tiếp quản |
| `src/lib/db/` | Kho dữ liệu: `local-repository.ts` (JSON), `dynamodb-repository.ts`, `cart-commit.ts` |
| `src/lib/semantic/` | Từ vựng dùng chung (cỡ món, đơn vị) có phiên bản `SEMANTIC_VERSION` |
| `src/lib/aws/`, `src/lib/ai/` | Gọi Bedrock, ngân sách lượt gọi mỗi ngày; model local |
| `infra/aws/` | Template CloudFormation `stack.json`, script cài trên máy chủ `release.sh`, `runtime-config.py` |
| `scripts/` | Test, bộ đo, công cụ triển khai (`aws-deploy.cjs`, `build-aws-release.py`) |

Quy ước: chú thích, tài liệu và thông báo cho khách viết tiếng Việt; tên biến và hàm viết tiếng Anh.

## 4.3 Phân hệ khách hàng

- **Danh tính khách.** Lần đầu vào, server cấp cookie phiên khách (`HttpOnly`). Mọi API của khách đọc danh tính từ cookie này, không tin `userId` do client gửi; request đổi dữ liệu phải cùng nguồn (kiểm `Origin`) và nếu có header `X-KFC-Owner` thì phải khớp người đang đăng nhập. Khách có thể đăng ký tài khoản để giữ địa chỉ, món yêu thích và lịch sử đơn.
- **Thực đơn.** Lấy từ snapshot thực đơn KFC trong repo (`src/lib/catalog/kfc-menu.snapshot.json`, giá demo); bản chạy trên AWS ngày 19/12/2026 trả về 101 món. Món hết hàng được cập nhật ngay cho mọi kênh; agent không được đề xuất món đang hết (luật R-SOLDOUT-01).
- **Web chat** (`/chat`) dùng cùng `ChatService` với WhatsApp, nên mọi luật, bước xác nhận và tool đều giống nhau. Web chat chủ yếu dùng để thử và quay demo dự phòng.
- **Chức năng phụ:** sổ địa chỉ, món yêu thích, đặt lại đơn cũ, mã giảm giá, đánh giá đơn đã xong.

## 4.4 Agent và tool

Mỗi tin của khách đi vào `agent-core.ts`. Với kênh WhatsApp và web, agent chạy ở chế độ tool (`KFC_AGENT_MODE=tools`): model đọc tin, gọi tool để lấy dữ liệu, rồi trả lời. Model **không** có tool nào ghi giỏ hay tạo đơn.

Chín tool khai báo ở `src/lib/agent/tool-agent/tools.ts`:

| Tool | Việc |
|---|---|
| `search_menu` | Tìm món theo tên, nhóm, cỡ, giá tối đa |
| `view_cart` | Xem giỏ hiện tại |
| `get_recent_orders` | Xem đơn gần đây của khách |
| `official_info` | Thông tin cửa hàng, giờ mở cửa, chính sách |
| `propose_cart_change` | **Đề xuất** thay đổi giỏ; không thực hiện |
| `decline_off_topic` | Từ chối yêu cầu ngoài phạm vi đặt món |
| `request_staff` | Chuyển cho nhân viên |
| `stop_messages`, `erase_my_data` | Dừng nhận tin, xoá dữ liệu (theo yêu cầu tuân thủ) |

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

Trước khi câu trả lời của model tới khách, **reply guard** (`reply-guard.ts`) kiểm sáu nhóm luật R-REPLY-01 đến R-REPLY-06: thông tin phải khớp dữ liệu tool, không nói đã thêm vào giỏ khi chưa xác nhận, phải gọi tool trước khi khẳng định, trả lời đủ ý, giữ đúng danh tính, đúng hình thức. Câu trả lời vi phạm bị trả lại cho model sửa; vi phạm lần hai thì khách nhận câu giải thích theo luật.

Mỗi lượt ghi một trace không chứa nội dung tin hay số điện thoại: kênh, mã phiên bản prompt, provider và model, phiên bản từ vựng và thực đơn, các luật đã chặn.

**Provider.** `bedrock-llm-provider.ts` gọi Bedrock bằng `InvokeModelCommand` và đếm lượt gọi theo ngày (`BEDROCK_DAILY_REQUEST_LIMIT`, mặc định 25; bản AWS đặt 40). Hết lượt hoặc Bedrock lỗi thì khách nhận thông báo lỗi có kiểm soát; hệ thống **không** chuyển ngầm sang mock. Provider `local` (`src/lib/ai/local-model.ts`) chỉ chấp nhận địa chỉ trên chính máy (`127.0.0.1`, `localhost`, `[::1]`), nên hội thoại không rời khỏi máy.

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

## 4.6 Kênh WhatsApp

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

## 4.7 Quản trị và vận hành

Trang `/admin` đăng nhập bằng một mật khẩu quản trị (trên AWS sinh ngẫu nhiên, nằm trong Secrets Manager). Các tab: **Đơn hàng**, **Thực đơn**, **Báo cáo**, **Nhật ký**, **Khuyến mãi**, **Bảng bếp**, **Cửa hàng**, **Đánh giá**, **Hội thoại**.

- **Bảng bếp** hiện đơn theo trạng thái; nhân viên chuyển bước hoặc huỷ đơn kèm lý do.
- **Thực đơn:** sửa món, giá, ẩn hoặc đánh dấu hết hàng; mọi thay đổi có phiên bản nội dung để hai người sửa cùng lúc không ghi đè nhau.
- **Cửa hàng:** bật hoặc tắt nhận đơn, nhận tại quán, giao hàng, thông báo chung; đặt đơn kiểm cài đặt này trong cùng khoá `SHOP_ORDER_GATE`.
- **Hội thoại:** xem và tiếp quản hội thoại WhatsApp (số đã che).

## 4.8 Lưu trữ

Bản chạy chính lưu toàn bộ dữ liệu trong một file JSON (`store.json`) trên đĩa. Mỗi lần ghi, dữ liệu được viết ra file tạm rồi đổi tên (`renameSync`) đè file cũ, nên file không bị ghi dở khi tiến trình dừng giữa chừng. Khoá theo khách (`withUserLock`) và khoá `SHOP_ORDER_GATE` là khoá **trong tiến trình**.

Vì vậy hệ thống được thiết kế cho **một tiến trình**: không chạy nhiều bản cùng lúc trên cùng dữ liệu. Ngân sách lượt gọi Bedrock và hàng đợi WhatsApp cũng nằm trong tiến trình đó. Repo có adapter DynamoDB (`dynamodb-repository.ts`, cùng script tạo bảng và test riêng) cho hướng mở rộng nhiều tiến trình, nhưng chưa được nghiệm thu giao dịch tương đương và bản AWS không dùng nó.

Có script sao lưu và khôi phục dữ liệu demo (`data:backup`, `data:verify`, `data:restore`). Hội thoại WhatsApp cũ hơn 90 ngày được xoá tự động trong tiến trình (`CHANNEL_PURGE_AUTO=1`).

## 4.9 Triển khai trên AWS

Template `infra/aws/stack.json` khai báo 24 tài nguyên ở vùng Singapore:

| Nhóm | Tài nguyên |
|---|---|
| Mạng | VPC, subnet, internet gateway, bảng định tuyến, security group chỉ mở cho dải IP của CloudFront |
| Máy chủ | EC2 `t3.medium` (Amazon Linux 2023, AMI được ghim), Elastic IP, IAM role chỉ có bốn quyền: gọi Haiku 4.5 (`bedrock:InvokeModel`), đọc các secret của stack, đọc gói mã trên S3, và quyền chuẩn để SSM quản lý máy |
| Dữ liệu | Ổ EBS 20 GiB mã hoá, giữ lại khi xoá hoặc thay máy |
| Bí mật | 6 secret trong Secrets Manager: mật khẩu quản trị, khoá phiên, khoá băm mã khách, khoá xác thực CloudFront với máy chủ, verify token và cấu hình WhatsApp |
| Phân phối | CloudFront phía trước, S3 chứa gói mã phát hành |

**Quy trình phát hành** (`scripts/aws-deploy.cjs`, mỗi bước ghi cần người phụ trách duyệt):

1. `plan` (chỉ đọc): kiểm tài khoản, AMI, template.
2. `prepare`: tạo change set CREATE để xem trước; chưa tạo tài nguyên.
3. `execute`: chạy change set sau khi kiểm lại đúng template và tham số đã duyệt.
4. Đóng gói mã nguồn (`build-aws-release.py`): gói có checksum từng file, không chứa `.env` hay dữ liệu.
5. `release`: tải gói lên S3, gửi lệnh qua SSM. Trên máy chủ, `release.sh` kiểm ổ dữ liệu đúng là ổ EBS của stack, build image Docker, chạy container mới và gọi `/api/health`; không khoẻ thì khởi động lại container cũ.
6. `whatsapp-refresh`: nạp lại cấu hình WhatsApp từ secret mà không build lại; host kiểm đủ trường trước khi dừng container.

Bản AWS luôn chạy với `AI_PROVIDER=bedrock` và `WHATSAPP_ENV=test`. Truy cập thẳng IP máy chủ bị chặn; chỉ vào được qua CloudFront.

**Trạng thái** (chi tiết ở [AWS readiness](aws-readiness.md) và [chương 5 mục 5.9](report-evaluation.md#59-nghiệm-thu-trên-aws)): stack tạo ngày 19/12/2026, đã nghiệm thu đường web (trang công khai, chặn truy cập, hội thoại Haiku có xác nhận, đặt đơn). WhatsApp đã cấu hình và app Meta đã phát hành. Ngày 20/12 tin WhatsApp thật tới AWS và agent trả lời đúng, nhưng Meta chặn tin trả lời (lỗi 131031) vì trang quản lý tài sản doanh nghiệp bị hạn chế; demo dùng web chat. Bảng bếp trên AWS: một đơn thử đi đủ bốn trạng thái (19–20/12). Chi phí chạy stack khoảng 48 USD mỗi tháng; dự kiến gỡ sau ngày bảo vệ.

## 4.10 Kiểm thử tự động

`npm run check` chạy toàn bộ kiểm tra offline bằng model giả, không cần tài khoản AWS: lint, kiểm kiểu TypeScript, test nghiệp vụ, dữ liệu, cấu hình AWS, Bedrock giả, tool agent, kênh WhatsApp, hàng đợi, chốt đơn qua WhatsApp, nhân viên tiếp quản, kịch bản demo, tuân thủ, build, và smoke test HTTP trên bản build thật. CI chạy cùng lệnh trên Ubuntu và Windows cho mỗi PR. Bộ đo với model thật và kết quả nằm ở chương 5.

## 4.11 Ảnh cần chụp từ bản chạy thật

Theo đề cương, ảnh phải chụp từ bản chạy thật và không lộ token, mật khẩu hay số điện thoại thật:

- [ ] Web chat trên AWS: đề xuất chờ xác nhận, giỏ sau khi xác nhận, hộp Chốt đơn, mã đơn và trạng thái đơn.
- [ ] Trang quản trị: Bảng bếp có đơn vừa đặt.
- [ ] Bằng chứng WhatsApp (ngày 20/12): tab Hội thoại có tin khách gửi từ WhatsApp và câu trả lời của AI (số đã che); dòng thông báo trạng thái của Meta với lỗi 131031 ở trang Thử nghiệm API (che số và mã tin).
- [ ] AWS: trang CloudFormation với stack `CREATE_COMPLETE` (che số tài khoản), `/api/health`.
- [ ] Terminal: kết quả `npm run check` và CI xanh.

## 4.12 Giới hạn của bản cài đặt

- Một tiến trình, dữ liệu JSON và khoá trong bộ nhớ; chưa thử tải.
- Hàng đợi WhatsApp trong tiến trình: tắt tiến trình khi còn tin chờ gộp thì mất các tin đó.
- Không có thanh toán trực tuyến, không nối POS; giá là giá demo.
- Bản AWS dùng tạm token người dùng gia hạn khoảng 60 ngày thay cho System User token (mục C-SEC-3 trong [bảng tuân thủ](../compliance.md)).
- Không có WAF phía trước CloudFront; ghi là giới hạn kèm các lớp bảo vệ thay thế.
