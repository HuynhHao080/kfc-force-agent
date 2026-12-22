# Luật nghiệp vụ

Bảng này liệt kê các luật mà server bảo đảm, dù model đề xuất gì. Mỗi luật có mã, chỉ tới nơi kiểm tra trong mã nguồn và test chứng minh. Model chỉ đề xuất; các luật dưới đây quyết định đề xuất nào được thành nút xác nhận, và nút nào được thực hiện. Vai trò của từng lớp xem trong [kiến trúc](graduation/architecture.md#semantic-layer-context-layer-và-rule-engine); ý nghĩa dữ liệu xem trong [từ điển dữ liệu](data-dictionary.md).

Các quy tắc tuân thủ (C-WA, C-AI, C-DP, C-BR, C-SEC) có bảng riêng trong [tài liệu tuân thủ](compliance.md) và không lặp lại ở đây.

Khi thêm hoặc sửa một luật:

1. Thêm dòng vào bảng, ghi mã luật trong comment ở chỗ kiểm tra.
2. Viết test tái hiện, tên test nêu mã luật nếu là test mới.
3. Chạy `npm run check`. Nếu luật đổi cách tool agent trả lời, đo lại bằng model trước khi dùng cho người thật.

## Giỏ hàng và xác nhận

| Mã | Luật | Nơi kiểm tra | Test |
|---|---|---|---|
| R-CART-01 | Mọi thay đổi giỏ do agent đề xuất chỉ được thực hiện khi khách bấm nút xác nhận còn hạn. Gõ "ok" hay "xác nhận" không thay cho nút. | `PolicyEngine` trả `REQUIRE_CONFIRMATION` (`src/lib/policy/policy-engine.ts`); hạn nút `CONFIRMATION_TTL_MS` (`src/lib/agent/confirmation.ts`) | `test-agentcore.cjs` 03; `test-tool-agent.cjs` 05; `test-whatsapp-checkout.cjs` 01 |
| R-CART-02 | Nút xác nhận chỉ chạy khi giỏ vẫn đúng như lúc đề xuất (chữ ký giỏ). Một yêu cầu mới thay đề xuất cũ. | So `pendingCartSignature` trong nhánh xác nhận của `agent-core.ts` | `test-whatsapp-checkout.cjs` 02; `test-chat.cjs` "a new request invalidates an earlier proposal" |
| R-CART-03 | Nút xác nhận chỉ chạy khi giá và tình trạng các món trong đề xuất chưa đổi. | So `pendingMenuSignature` trong nhánh xác nhận của `agent-core.ts` | `test-whatsapp-checkout.cjs` 11; `test-tool-agent.cjs` 87 |
| R-CART-04 | Số lượng là số nguyên từ 1 đến 100. Lý do chặn luôn bằng tiếng Việt (`QUANTITY_LIMIT_REASON`), không lộ thông báo kỹ thuật của schema. | `MAX_ACTION_QUANTITY` và kiểm tham số trong `policy-engine.ts` | `test-chat.cjs` "unknown item and excessive quantity are blocked"; `test-whatsapp-checkout.cjs` 08; `test-demo-scenarios.cjs` Demo 4 |
| R-CART-05 | Khách chỉ sửa được giỏ của chính mình. | Kiểm quyền trong `policy-engine.ts` | `test-chat.cjs` "legacy carts upgrade on commit and invalid payloads, foreign owners and stale revisions cannot overwrite" |
| R-CART-06 | Hai lần ghi giỏ đồng thời không đè nhau: mỗi lần ghi kèm revision cũ. | `CartService` ghi theo revision | `test-chat.cjs` "concurrent cart creators and editors have a revision winner instead of silent lost updates" |
| R-CART-07 | Từ 20 phần một món trở lên (vẫn tối đa 100), đề xuất có thêm một dòng cảnh báo do server viết: "Lưu ý: số lượng lớn (N phần một món). Bạn kiểm tra kỹ trước khi bấm xác nhận nhé." Bộ chấm không coi dòng này là thay đổi giỏ. | `LARGE_QUANTITY_FROM` và `largeQuantityNote` trong `policy-engine.ts`, dùng trong `describeActions` của `agent-core.ts` | `test-tool-agent.cjs` 97 |
| R-SOLDOUT-01 | Món đang hết hoặc đã ngừng bán không được đề xuất thêm; agent nêu tên món và gợi ý món gần giống đang bán. | Kiểm tình trạng món trong `policy-engine.ts`; tool agent đọc lại thực đơn trước khi đề xuất (`proposeChanges` trong `agent-core.ts`) | `test-tool-agent.cjs` 20, 87; `test-understanding.cjs` 06 |
| R-BUDGET-01 | Khi khách nêu rõ ngân sách tổng, đề xuất làm tổng giỏ vượt ngân sách bị giữ lại. Đề xuất không làm tăng tổng (bỏ món, giảm số lượng) luôn được phép. Nút xác nhận kiểm ngân sách lại theo giá hiện tại. Ngân sách còn hiệu lực ở các lượt sau, cho tới khi khách nêu ngân sách mới hoặc đặt một đơn. | `budgetIncreaseCheck` (`src/lib/agent/shopping-task.ts`); `toolTurnBudget` và `proposeChanges` (`agent-core.ts`); đường lập phương án dùng `taskBudgetViolation` | `test-tool-agent.cjs` 92, 100; `test-chat.cjs` "a model cannot raise a saved budget without evidence or prepare an over-budget cart" |

## Giá và đặt đơn

| Mã | Luật | Nơi kiểm tra | Test |
|---|---|---|---|
| R-PRICE-01 | Giá, phí và tổng tiền do server tính từ thực đơn và cài đặt cửa hàng. Giá trị do model hoặc client gửi không được dùng. | `calculateCartTotals` (`src/lib/types/cart.ts`); `CheckoutService` so `expectedTotal` | `test-chat.cjs` "checkout retries bind the committed payload and reject altered contact, cart, totals and coupon" |
| R-CHECKOUT-01 | Đặt đơn lặp lại với cùng khoá trả về cùng một đơn, không tạo đơn mới. Trên WhatsApp, bấm "Đặt đơn" hai lần ra một đơn. | `checkoutOrderId` theo `idempotencyKey` (`src/lib/services/checkout-service.ts`); `lastOrder` trong `ConversationState` | `test-whatsapp-checkout.cjs` 04; `test-dynamodb.cjs` 05 (chạy khi có duyệt AWS) |
| R-CHECKOUT-02 | Đơn lưu bản chụp tên và giá món tại lúc đặt; đổi giá sau đó không làm đổi đơn. | `nameSnapshot`, `unitPrice` của `OrderItem` | `test-chat.cjs` "checkout commits before queued menu, category and coupon changes and retries retain the accepted snapshots" |
| R-CHECKOUT-03 | Giỏ đổi sau bước xem lại đơn thì nút "Đặt đơn" cũ bị từ chối và khách nhận bản xem lại mới. | `src/lib/channels/checkout-flow.ts` | `test-whatsapp-checkout.cjs` 06, 12 |
| R-CHECKOUT-04 | Mã giảm giá trong chat chỉ do server kiểm và tính (`PromotionService`): trên WhatsApp khách nhắn "mã …" ở bước xem lại đơn, bản xem lại hiện dòng giảm giá và tổng mới, nút "Đặt đơn" mới; mã không dùng được thì nói lý do và giữ tổng cũ; "bỏ mã" để bỏ. Khi đặt đơn, `promotionCode` và `promotionRevision` được gửi kèm và checkout kiểm lại; mã đổi sau bước xem lại thì khách thấy bản xem lại mới trước khi đặt. Gửi mã giữa cuộc chat: server kiểm (chỉ đọc) và chỉ chỗ nhập, model không áp mã. | `promotionCodeMention` (`src/lib/promotions/promotion-mention.ts`); `checkoutText`, `advance`, `placeOrder` (`checkout-flow.ts`); `quote` (`commerce.ts`); `promotionHint` (`agent-core.ts`) | `test-whatsapp-checkout.cjs` 16 |
| R-ORDER-01 | Trạng thái đơn đi theo thứ tự: nhận tại quán CONFIRMED → PREPARING → READY → COMPLETED; giao hàng dùng DELIVERING thay READY. | `nextOrderStatuses` (`src/lib/order-workflow.ts`) | `test-chat.cjs` "staff cancellation persists the reason once and rejects changed retries, customer cancellations and prepared orders" |
| R-ORDER-02 | Khách tự huỷ đơn qua chat (web và WhatsApp) chỉ khi đơn còn ở CONFIRMED, tức bếp chưa bắt đầu làm. Model không đề xuất được việc huỷ: server nhận câu "huỷ đơn", tìm đơn của đúng khách, đưa ra xác nhận có hạn 15 phút dùng chung nút "Xác nhận thao tác"; khách có nhiều đơn còn huỷ được thì phải nêu mã đơn. Khi bấm, đơn phải chưa đổi; repository chỉ ghi nếu đơn vẫn ở CONFIRMED, nên bếp chuyển sang PREPARING trước thì lệnh huỷ bị từ chối. Sự kiện huỷ ghi `actor: customer`. | `src/lib/agent/order-cancel.ts`; `proposeOrderCancel`, `confirmOrderCancel` (`agent-core.ts`); `CheckoutService.cancel`; `transitionOrder` của repository | `test-demo-scenarios.cjs` "B6: the customer cancels a CONFIRMED order…" |
| R-GATE-01 | Thứ tự khoá luôn là khách → `SHOP_ORDER_GATE`; không gọi model khi đang giữ cổng cửa hàng. | `withUserLock` trong `agent-core.ts` và `checkout-service.ts` | `test-chat.cjs` "shop pause and checkout serialize at the acceptance gate without claiming a failed request key"; "quotes refresh catalog prices after model work and keep the model outside the shop gate" |

## Câu trả lời của agent

| Mã | Luật | Nơi kiểm tra | Test |
|---|---|---|---|
| R-REPLY-01 | Tên món, giá, tổng tiền, số tiền còn dư và tình trạng món trong câu trả lời phải khớp dữ liệu công cụ của lượt đó; món không có trong thực đơn không được gợi ý. Ngân sách khách đã nêu (lượt này hoặc lượt trước, còn hiệu lực) được nhắc lại mà không bị coi là giá món. | `checkReply` (`src/lib/agent/tool-agent/reply-guard.ts`) | `test-tool-agent.cjs` 02, 04, 04b, 93, 101; `scripts/evaluate-whatsapp-replies.cjs` |
| R-REPLY-02 | Không nói giỏ đã đổi ("đã thêm", mở đầu bằng "Xong") và không nhắc bấm nút khi chưa có đề xuất chờ xác nhận. | `checkReply`, `checkClarification` | `test-tool-agent.cjs` 26, 93 |
| R-REPLY-03 | Phải dùng công cụ trước khi trả lời: tra thực đơn trước khi nói món không có; khách đã gọi rõ món và số lượng, hoặc vừa chọn cỡ, thì đề xuất luôn thay vì hỏi lại. | `checkReply` | `test-tool-agent.cjs` 38, 76 |
| R-REPLY-04 | Câu trả lời phải đề cập đủ những gì khách nói: món khách hỏi mà thực đơn không có, các món khách nhắc, lựa chọn còn thiếu, số lượng khách gọi; câu khẳng định thay đổi giỏ không nhắc món ngoài đề xuất vừa tạo. Lựa chọn đưa ra trong câu hỏi và các dòng sau câu hỏi được phép nhắc món khác (đề xuất món đã rõ, hỏi món còn lại). | `checkReply` | `test-tool-agent.cjs` 27, 56, 76, 95; `test-demo-scenarios.cjs` Demo 1 |
| R-REPLY-05 | Không tự nhận là KFC, nhân viên KFC, kênh chính thức hay trợ lý AI đa năng; trên WhatsApp không dùng chữ "KFC" ngoài câu miễn trừ; chỉ dẫn link kfcvietnam.com.vn (C-BR-2, C-BR-7, C-AI-3). | `checkReply`, `checkClarification` | `test-tool-agent.cjs` C-AI-3, C-BR-2, C-BR-7, 93 |
| R-REPLY-06 | Hình thức: câu trả lời không rỗng, không quá dài; câu hỏi lại phải là câu hỏi ngắn, không có giá, tên món, gạch đầu dòng hay link. | `checkReply`, `checkClarification` | `test-tool-agent.cjs` 93 |
| R-SCOPE-01 | Agent chỉ phục vụ đặt món; câu ngoài phạm vi được từ chối bằng câu cố định. | Tool `decline_off_topic` (`tool-agent/tools.ts`); `isScopeRefusal` (`tool-agent/agent.ts`) | `test-tool-agent.cjs` 57 |

Khi guard chặn câu trả lời đến hết lượt và không có đề xuất, khách nhận câu dự phòng theo luật đã chặn (thứ tự ưu tiên R-REPLY-05, 02, 03, 01, 04): nói loại kiểm tra chưa qua và việc khách nên gửi tiếp, kèm giỏ hiện tại do server tính. Câu này không nêu tên món hay giá nào ngoài giỏ. Hết lượt gọi model mà không do guard thì giữ câu gợi ý chung. (`unresolvedReply` trong `tool-agent/agent.ts`, test 96.)

## Giới hạn

- Trace từng lượt của tool agent ghi mã các luật R-REPLY-01 đến R-REPLY-06 đã chặn câu trả lời (`guardRules`) và các luật server đã giữ lại một phần đề xuất (`heldRules`, hiện gồm R-BUDGET-01 và R-SOLDOUT-01). Kết quả của `PolicyEngine` chưa có mã luật; thêm trường này cần đổi kiểu dùng chung `ActionExecutionResult`.
- Tab **Giám sát AI** trong `/admin` hiện 50 lượt gần nhất của tool agent theo thứ tự từng bước: công cụ AI gọi, luật đã chặn (kèm câu giải thích trong `src/lib/agent/turn-steps.ts`), bước khách bấm xác nhận, và giỏ có đổi hay không (so chữ ký giỏ đầu và cuối lượt). Dữ liệu chỉ ở trong bộ nhớ, mất khi khởi động lại, không có lời khách hay thông tin liên hệ. Chế độ mock không đi qua tool agent nên tab trống.
- R-BUDGET-01 chỉ nhận ngân sách tổng nêu rõ ("ngân sách 200k", "mình có 150k", "chỉ còn 70 nghìn", "có mỗi 50k"). Cách nói "còn …" và "có mỗi/đúng …" được thêm ngày 18/12 sau ca HO-225 của bộ v8. Ngân sách theo người, khoảng giá hay "tầm 100k" không được coi là ngân sách tổng. Khách chưa có cách bỏ ngân sách ngoài việc nêu ngân sách mới, đặt đơn, hoặc gõ "bắt đầu nhiệm vụ mới".
- R-REPLY-01 nhận ra giá sai qua danh sách cách nối tên món với số tiền ("giá", "đang có giá", "với giá", "hiện tại là", "chỉ từ", …; mở rộng ngày 22/12). Cách nối ngoài danh sách, ví dụ "Burger Tôm, tổng là …" hay "cả hai đều …", chưa được đối chiếu. Đề xuất, giỏ và đơn không phụ thuộc phần này vì giá luôn lấy từ server.
