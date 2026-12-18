# Từ điển dữ liệu

Tài liệu này ghi ý nghĩa của các khái niệm nghiệp vụ mà agent dùng để hiểu câu của khách, và của các bản ghi hệ thống lưu lại. Kiến trúc ba lớp (semantic layer, context layer, rule engine) được mô tả trong [kiến trúc](graduation/architecture.md#semantic-layer-context-layer-và-rule-engine); các luật server bảo đảm nằm trong [luật nghiệp vụ](business-rules.md).

## Từ vựng nghiệp vụ

Nguồn duy nhất: [`src/lib/semantic/vocabulary.ts`](../src/lib/semantic/vocabulary.ts). Phiên bản hiện tại: `SEMANTIC_VERSION = "2026-12-18.1"`. Báo cáo của `scripts/evaluate-hard-cases.cjs` ghi phiên bản này cạnh `promptSha256`.

Khi đổi một giá trị:

1. Sửa trong `vocabulary.ts` và tăng `SEMANTIC_VERSION`.
2. Cập nhật bảng dưới đây.
3. Chạy `npm run check` và `npm run evaluate`. Nếu mô tả tool hoặc prompt đổi theo, phải đo lại bằng model trước khi dùng cho người thật.

Dạng "fold" là chữ thường, bỏ dấu, bỏ dấu câu (`foldText` trong `understanding/vietnamese-input.ts`).

### Cỡ món

Nhãn là chữ trong ngoặc ở tên món của catalog, ví dụ `Pepsi (Vừa)`.

| Nhãn | Token sau khi fold | Cụm khách hay viết (đổi thành token) | Có trong mô tả tool |
|---|---|---|---|
| Vừa | `vua` | size m, medium, size vua, co vua | vừa |
| Lớn | `large` | size l, large, size lon | lớn |
| Đại | `dai` | size xl, extra large, size dai | đại |
| Lon | `lon` | — | lon |
| Tiêu Chuẩn | `tieu`, `chuan` | — | — |

- **"Lớn" và "Lon":** hai chữ trùng nhau khi bỏ dấu. Nếu câu còn dấu, "lớn" được đổi thành token `large` trước khi bỏ dấu. Nếu khách gõ không dấu, "lon" được hiểu là cả `lon` (lon nước) lẫn `large`; resolver giữ cả hai, nên món nào khớp được thì trả về món đó, khớp nhiều món thì hỏi lại.
- **Nhãn chưa được coi là cỡ:** catalog còn có `(L)` và `( R)` ở hai món khoai lắc. Hai nhãn này chưa được xem là cỡ. Test số 25 trong `scripts/test-understanding.cjs` sẽ báo lỗi nếu catalog xuất hiện thêm nhãn lạ.

### Từ chỉ đơn vị

Các từ `cai`, `phan`, `mieng`, `lon`, `ly`, `hop`, `suat`, `chai` đứng giữa số lượng và tên món ("2 miếng gà", "1 lon pepsi"). Bản thân chúng không cho biết là món nào.

- Lệnh giảm món ("bớt 1 cái bánh trứng") và việc đếm số lượng trước tên món dùng danh sách này.
- Khi kiểm tra khách có nhắc tới món khác không, `agent-core.ts` bỏ qua các từ này, cùng với `vua` và `khong` (của "Không Đường").
- Vật chứa đồ uống (`ly`, `lon`, `chai`) được dùng để đếm số nước trong mô tả combo, từ đó xác định combo dành cho nhóm.

### Kết quả khi tìm món

Resolver (`understanding/menu-resolver.ts`) chỉ trả về món có trong catalog và không tự tạo mã, tên hay giá. "Không rõ" là một kết quả hợp lệ:

| Trạng thái | Ý nghĩa | Agent làm gì |
|---|---|---|
| `resolved` | Đúng một món đang bán | Đề xuất món đó, khách bấm xác nhận |
| `ambiguous` | Nhiều món đang bán | Hỏi lại, nêu đúng tên các lựa chọn |
| `unavailable` | Món có trong thực đơn nhưng đang hết | Báo hết, gợi ý món khác |
| `not_found` | Có từ không có trong catalog | Nói rõ là không bán, không đoán |

### Khái niệm chưa gom về một chỗ

| Khái niệm | Nơi định nghĩa hiện tại | Ghi chú |
|---|---|---|
| Từ chỉ số lượng ("hai", "ba"…) | `COUNT_WORDS` trong `agent-core.ts` và trong `menu-resolver.ts`; biểu thức trong `tool-agent/agent.ts`; `writtenNumber` trong `providers/mock-message.ts` | Hai bảng khác nhau có chủ đích: resolver bỏ "một" và thêm "tư" khi đếm số người. Gom lại sẽ làm đổi hành vi, cần test riêng. |
| Ngân sách | `parsePriceConstraint`, `extractVndAmounts` trong `vietnamese-input.ts`; `maxCartTotalVnd` của `ShoppingTask` | Đã có một nơi xử lý câu chữ. |
| Trạng thái đơn và chuyển trạng thái | `OrderStatus` trong `types/order.ts`; luật chuyển trong `order-workflow.ts` | Pickup: CONFIRMED → PREPARING → READY → COMPLETED. Giao hàng dùng DELIVERING thay READY. |
| Câu ngoài phạm vi | Tool `decline_off_topic` và `isScopeRefusal` trong `tool-agent/agent.ts` | Phạm vi chỉ là đặt món (C-AI). |
| Từ đệm trong dòng liệt kê | `LIST_WORDS` trong `tool-agent/reply-guard.ts` | Có trùng một phần với từ chỉ đơn vị nhưng là khái niệm khác: đây là những từ được phép đứng cạnh tên món trong câu trả lời của bot. |

## Dữ liệu được lưu

Giá, tổng tiền, danh tính và quyền đều do server tính. Model và client không cung cấp các giá trị này.

| Bản ghi | Kiểu (file) | Trường chính | Dữ liệu cá nhân | Thời gian lưu |
|---|---|---|---|---|
| Giỏ hàng | `Cart`, `CartItem` (`types/cart.ts`) | `status` (ACTIVE, CHECKED_OUT, ABANDONED); tổng tiền tính từ các dòng; `revision` để chống ghi đè; dòng giỏ giữ `nameSnapshot`, `unitPrice` | Không | Giỏ đang mở bị xoá khi khách xoá dữ liệu |
| Đơn hàng | `Order` (`types/order.ts`) | `status`; `subtotal`, `discount`, `deliveryFee`, `total` (VND); `fulfillment` (pickup, delivery); `paymentMethod` chỉ có COD; `store` là bản chụp thông tin cửa hàng | `customerName`, `phone`, `shippingAddress`, `note`, `feedback` | Khi khách xoá dữ liệu, các trường cá nhân bị bỏ và mã khách chuyển sang mã ẩn danh `erased_…`; còn lại món, tiền, trạng thái, thời điểm (`privacy/erasure.ts`) |
| Dòng đơn | `OrderItem` (`types/order.ts`) | `nameSnapshot`, `unitPrice`, `quantity`, `subtotal`: bản chụp tại lúc đặt, không đổi theo giá mới | Không | Như đơn hàng |
| Sự kiện đơn | `OrderEvent` (`types/order.ts`) | `type`, `metadata`, `createdAt` | Không được chứa | Như đơn hàng |
| Hội thoại theo kênh | `ConversationState` (`channels/types.ts`) | `customerId` là `wa_` + HMAC của số WhatsApp; `mode` (AI, HUMAN); `checkout` (bản nháp chốt đơn); `lastOrder`; `optedOutAt`; `erasure`; `agentUsage`; `revision` | `externalUserId` (số WhatsApp), `profileName`. Không ghi log, không đưa vào id | 90 ngày kể từ tin cuối của khách (`privacy/retention.ts`) |
| Nhiệm vụ mua hàng | `ShoppingTask` (`agent/shopping-task.ts`) | `maxCartTotalVnd`; `status` (planning, proposed, approved, needs_input); `selection` gồm mã món và số lượng | Không | Theo phiên hội thoại |
| Ngữ cảnh phiên | `ConversationContext` (`types/session.ts`) | Ngữ cảnh agent, gồm đề xuất đang chờ và `pendingCartSignature` | Có thể có nội dung chat | Xoá cùng hội thoại |
| Nhật ký tuân thủ | `ComplianceEvent` (`channels/types.ts`) | `type` (NOTICE_SHOWN, OPT_OUT…); `detail` chỉ chứa mã lý do như `C-WA-4` | Không được chứa số điện thoại hay nội dung chat | Làm bằng chứng cho [tuân thủ](compliance.md) |

Xoá dữ liệu của một khách WhatsApp (khi khách yêu cầu, hoặc tự động sau 90 ngày kể từ tin cuối) chạy cùng một thủ tục trong `channels/erasure-service.ts`: xoá hội thoại và ngữ cảnh phiên, làm trống giỏ đang mở, ẩn danh các đơn đã đặt. Trên stack EC2, việc xoá theo lịch chạy trong tiến trình web (`privacy/retention-schedule.ts`); chạy tay bằng `npm run channel:purge`.

### Trace từng lượt của tool agent

Mỗi lượt trả lời ghi một dòng log `tool_agent_turn` dạng JSON (`runToolAgent` trong `agent-core.ts`). Dòng này không chứa câu của khách, prompt, mã khách hay số điện thoại.

| Trường | Ý nghĩa |
|---|---|
| `aiProvider`, `modelId` | Provider và model đã trả lời |
| `channel` | `web` hoặc `whatsapp` |
| `promptSha256` | 12 ký tự đầu SHA-256 của system prompt kênh đó, giống báo cáo đo |
| `semanticVersion` | `SEMANTIC_VERSION` của từ vựng |
| `catalogVersion` | 12 ký tự đầu `catalogFingerprint` của thực đơn lúc trả lời |
| `calls`, `toolCalls`, `inputTokens`, `outputTokens`, `latencyMs` | Số lượt gọi model, tên công cụ đã gọi, số token, thời gian |
| `guardRetries`, `guardRules` | Số lần câu trả lời bị chặn rồi viết lại; mã luật R-REPLY đã chặn |
| `heldRules` | Mã luật server đã giữ lại một phần đề xuất (R-BUDGET-01, R-SOLDOUT-01) |
| `outcome` | Kết quả: trả lời, hỏi lại, dùng câu dự phòng, lỗi provider, từ chối ngoài phạm vi… |

Trace chỉ nằm trong log của tiến trình, không lưu vào kho dữ liệu. `scripts/evaluate-hard-cases.cjs` đọc các dòng này để ghi vào báo cáo đo.

Không bao giờ hỏi hoặc lưu số thẻ, số tài khoản, CCCD, OTP hay mật khẩu (C-DP-4). Lớp che dữ liệu nằm ở `src/lib/privacy/index.ts`.
