# Từ điển dữ liệu

Tài liệu này ghi ý nghĩa của các khái niệm nghiệp vụ mà agent dùng để hiểu câu của khách, và của các bản ghi hệ thống lưu lại. Kiến trúc ba lớp (semantic layer, context layer, rule engine) được mô tả trong [kiến trúc](graduation/architecture.md#semantic-layer-context-layer-và-rule-engine); các luật server bảo đảm nằm trong [luật nghiệp vụ](business-rules.md).

## Từ vựng nghiệp vụ

Nguồn duy nhất: [`src/lib/semantic/vocabulary.ts`](../src/lib/semantic/vocabulary.ts). Phiên bản hiện tại: `SEMANTIC_VERSION = "2026-12-19.1"` (bản `2026-12-18.2` thêm mã cỡ `L`/`R` và gom số đếm; bản `.3` thêm cách gọi tên món kèm cỡ; bản `2026-12-19.1` thêm chữ cỡ đứng ngay sau tên, xem dưới). Báo cáo của `scripts/evaluate-hard-cases.cjs` ghi phiên bản này cạnh `promptSha256`.

Khi đổi một giá trị:

1. Sửa trong `vocabulary.ts` và tăng `SEMANTIC_VERSION`.
2. Cập nhật bảng dưới đây.
3. Chạy `npm run check` và `npm run evaluate`. Nếu mô tả tool hoặc prompt đổi theo, phải đo lại bằng model trước khi dùng cho người thật.

Dạng "fold" là chữ thường, bỏ dấu, bỏ dấu câu (`foldText` trong `understanding/vietnamese-input.ts`).

### Cỡ món

Nhãn là chữ trong ngoặc ở tên món của catalog, ví dụ `Pepsi (Vừa)`.

| Nhãn | Mã cỡ | Token sau khi fold | Cụm khách hay viết (đổi thành token) | Chữ cỡ ngay sau tên | Có trong mô tả tool |
|---|---|---|---|---|---|
| Vừa | `R` | `vua` | size m, medium, size vua, co vua, size r | m, r | vừa |
| Lớn | `L` | `large` | size l, large, size lon | l | lớn |
| Đại | — | `dai` | size xl, extra large, size dai | xl | đại |
| Lon | — | `lon` | — | — | lon |
| Tiêu Chuẩn | — | `tieu`, `chuan` | — | — | — |

- **"Lớn" và "Lon":** hai chữ trùng nhau khi bỏ dấu. Nếu câu còn dấu, "lớn" được đổi thành token `large` trước khi bỏ dấu. Nếu khách gõ không dấu, "lon" được hiểu là cả `lon` (lon nước) lẫn `large`; resolver giữ cả hai, nên món nào khớp được thì trả về món đó, khớp nhiều món thì hỏi lại.
- **Mã cỡ `(L)` và `( R)`:** `Khoai Lắc Phô Mai (L)`, `Khoai Lắc Bơ Tỏi (L)` là cỡ Lớn (Large); `Gà Popcorn Lắc Phô Mai ( R)`, `Gà Popcorn Lắc Bơ Tỏi ( R)` là cỡ Vừa (Regular). Mỗi món này chỉ bán một cỡ nên khách không phải chọn. Mã được tính như một từ chỉ cỡ trong phần mô tả món (`sizeCodeTokens`), nên "khoai lắc phô mai lớn" và "popcorn lắc phô mai size R" tìm ra món, còn "khoai lớn" vẫn chỉ ra các món có chữ "Lớn" trong tên. Trước 18/12, hỏi kèm cỡ ("khoai lắc phô mai lớn") thì không tìm thấy món. Hỏi cỡ không bán ("khoai lắc bơ tỏi vừa") vẫn trả `not_found`.
- **Gọi tên món kèm cỡ (bản `.3`):** `sizedNamePhrases(tên, nhãn)` sinh các cách khách hay gọi một món có cỡ: tên + từ chỉ cỡ ("7up vừa", "7up size m", "7up size r"), tên + mã ("khoai lắc bơ tỏi l", "... size l"), và với lon thì chữ "lon" đứng trước tên ("lon pepsi"). Công cụ `search_menu` dùng các cách gọi này để đánh dấu món là khớp chính xác và đọc số lượng đứng trước ("12 lon 7up" là 12 × 7Up (Lon)). Nếu một tên dài hơn cũng khớp (ví dụ "lon pepsi không đường"), món có tên dài hơn được chọn. Câu hỏi ("7up lon còn không?") không tính là gọi món. Bổ sung này đến từ hai ca trượt của bộ held-out v8 (HO-217, HO-219); test 100 trong `scripts/test-tool-agent.cjs` dùng câu khác với câu trong bộ đó.
- **Chữ cỡ ngay sau tên (bản `2026-12-19.1`):** "pepsi m", "pepsi r" là Pepsi (Vừa). Chữ cỡ chỉ được hiểu khi đứng ngay sau tên món, vì "m" đứng riêng thường là "mình". Câu tra món của model kết thúc bằng chữ cỡ ("lipton M") được viết lại thành "lipton size m" (`spellSizeLetter`) trước khi tra. Số lượng đứng trước tên đọc qua mọi từ đơn vị trong `UNIT_WORDS` ("3 ly 7up size r" là 3 phần), thay cho danh sách viết tay thiếu "ly", "chai". Bổ sung này đến từ bốn ca trượt của held-out v9 (HO-236, HO-240, HO-255 và HO-245 ở phần guard); test 101 dùng câu khác với câu trong bộ đó.
- Test số 25 trong `scripts/test-understanding.cjs` báo lỗi nếu catalog có nhãn trong ngoặc chưa định nghĩa ở đây; test 26 kiểm tra mã cỡ.

### Số đếm viết bằng chữ

Bảng giá trị duy nhất là `COUNT_WORD_VALUES`: mot 1, hai 2, ba 3, bon 4, tu 4, nam 5, sau 6, bay 7, tam 8, chin 9, muoi 10. Khi bỏ dấu, `tu`, `nam`, `sau`, `bay`, `tam` trùng từ thường (từ, Nam, sau, bay, tạm), ghi trong `COUNT_WORDS_ALSO_COMMON`.

Mỗi parser dùng một tập con có tên. Các tập con giữ đúng danh sách từng parser dùng trước khi gom (18/12), nên hành vi không đổi:

| Tập con | Từ | Dùng ở |
|---|---|---|
| `ALL_COUNT_WORDS` | một đến mười, kể cả "tư" | `product-followup.ts` ("thêm hai phần món thứ ba") |
| `ITEM_COUNT_WORDS` | một đến mười, không có "tư" | `agent-core.ts`, số lượng trước tên món |
| `LATER_COUNT_WORDS` | một đến bốn | `agent-core.ts`, số nhắc lại ở phần sau câu; chỉ các chữ không trùng từ thường |
| `PARTY_COUNT_WORDS` | hai đến mười, có "tư" | `menu-resolver.ts`, số người trong nhóm |
| `SHORT_COUNT_WORDS` | một đến năm | `tool-agent/agent.ts`, "bớt hai cái" và số lượng khi hỏi lại món |

Đọc số tiền là khái niệm khác: `shopping-task.ts` và `grounded-reply.ts` lấy `COUNT_WORD_VALUES` rồi thêm "trăm", "linh", "lẻ", "chục"; `vietnamese-input.ts` có bộ đọc giá riêng. `writtenNumber` (đọc "hai trăm năm mươi") vẫn nằm trong `providers/mock-message.ts` và được `shopping-task.ts` dùng lại; nên chuyển sang `understanding/` khi có dịp.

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
| Hội thoại theo kênh | `ConversationState` (`channels/types.ts`) | `customerId` là `wa_` + HMAC của số WhatsApp, hoặc `tg_` + HMAC của chat id Telegram; `mode` (AI, HUMAN); `checkout` (bản nháp chốt đơn, gồm `promotionCode` khách nhắn ở bước xem lại và `storeId` quán khách chọn trên Telegram; không có vị trí của khách); `lastOrder`; `lastTap` (nút Telegram vừa bấm, để bỏ qua bấm đúp); `optedOutAt`; `erasure`; `agentUsage`; `revision` | `externalUserId` (số WhatsApp hoặc chat id Telegram), `profileName`, `savedContact` (mã quán, tên, số, địa chỉ nhận hàng, chỉ khi khách Telegram bấm "Lưu cho lần sau"). Không ghi log, không đưa vào id | 90 ngày kể từ tin cuối của khách (`privacy/retention.ts`) |
| Nhiệm vụ mua hàng | `ShoppingTask` (`agent/shopping-task.ts`) | `maxCartTotalVnd`; `status` (planning, proposed, approved, needs_input); `selection` gồm mã món và số lượng | Không | Theo phiên hội thoại |
| Ngữ cảnh phiên | `ConversationContext` (`types/session.ts`) | Ngữ cảnh agent, gồm đề xuất đang chờ, `pendingCartSignature` và `pendingOrderCancel` (mã đơn và `updatedAt` của đơn khách xin huỷ, chờ nút xác nhận; xem R-ORDER-02) | Có thể có nội dung chat | Xoá cùng hội thoại |
| Nhật ký tuân thủ | `ComplianceEvent` (`channels/types.ts`) | `type` (NOTICE_SHOWN, OPT_OUT, LOCATION_CONSENT…); `detail` chỉ chứa mã lý do như `C-WA-4` hoặc phiên bản câu xin phép như `vi-tri-3` | Không được chứa số điện thoại hay nội dung chat | Làm bằng chứng cho [tuân thủ](compliance.md) |

Xoá dữ liệu của một khách WhatsApp hoặc Telegram (khi khách yêu cầu, hoặc tự động sau 90 ngày kể từ tin cuối) chạy cùng một thủ tục trong `channels/erasure-service.ts`: xoá hội thoại và ngữ cảnh phiên, làm trống giỏ đang mở, ẩn danh các đơn đã đặt. Trên stack EC2, việc xoá theo lịch chạy trong tiến trình web (`privacy/retention-schedule.ts`); chạy tay bằng `npm run channel:purge`. Trên máy local lịch này tắt cho tới khi đặt `CHANNEL_PURGE_AUTO=1`. Chat trên website chưa có lệnh xoá và không nằm trong lịch 90 ngày.

### Trace từng lượt của tool agent

Mỗi lượt trả lời ghi một dòng log `tool_agent_turn` dạng JSON (`runToolAgent` trong `agent-core.ts`). Dòng này không chứa câu của khách, prompt, mã khách hay số điện thoại.

| Trường | Ý nghĩa |
|---|---|
| `provider`, `aiProvider`, `modelId` | Model đã trả lời: `bedrock` (Haiku, `BEDROCK_MODEL_ID`) hoặc `local` (model trên máy, `LOCAL_MODEL_ID`, xem [model local](local-model.md)) |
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
