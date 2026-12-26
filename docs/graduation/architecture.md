# Kiến trúc và mô hình dữ liệu

## Thành phần

```mermaid
flowchart LR
  C[Khách / tài khoản khách] --> UI[Storefront React]
  O[Quản trị] --> AU[Admin Console]
  UI --> API[Next.js Route Handlers]
  AU --> API
  API --> AUTH[Cookie ký + session server + origin]
  AUTH --> LOCK[Khoá theo khách / quản trị]
  LOCK --> SV[Account / Cart / Checkout / Admin Services]
  LOCK --> AC[agent-core: điều phối agent]
  AC --> P[Mock hoặc Bedrock Provider]
  P --> V[Schema đề xuất]
  V --> POLICY[Policy Engine]
  POLICY --> CONF[UUID + hạn + signature]
  CONF --> TOOL[Tool Registry]
  POLICY -->|Cho phép đọc| TOOL
  TOOL -->|Kết quả đọc| OBS[Observation công khai]
  OBS -->|SHOPPING_PLAN còn hạn| P
  TOOL --> SV
  SV --> RP[Repository Interfaces]
  RP --> LOCAL[Local: JSON snapshot]
  RP --> MOCK[Mock: Maps]
  RP -. chưa nghiệm thu cloud .-> AWS[DynamoDB]
```

Monolith chia lớp giữ đường đi giao dịch dễ kiểm chứng trong một đồ án. Provider và persistence có abstraction riêng để thay đổi hạ tầng mà không đưa AWS vào kiểm thử local.

## Kênh WhatsApp (issue #16)

**Trạng thái pilot.** Stack do Vĩ phụ trách được tạo ngày 19/12/2026. Ngày 20/12, webhook nhận được tin WhatsApp thật và agent tạo câu trả lời. Meta báo lỗi 131031 khi giao tin tới điện thoại. Bot Telegram chạy trên AWS với Haiku thật từ ngày 23/12 và là kênh demo chính khi bảo vệ; web chat là kênh dự phòng. Xem [bằng chứng theo từng đợt](aws-readiness.md) và [phạm vi Telegram](../telegram-channel.md).

Adapter WhatsApp gọi `ChatService` và dùng chung nghiệp vụ giỏ, xác nhận và đặt đơn với web. WhatsApp có thêm bước xử lý tuân thủ và quy tắc gửi tin. Bản pilot chạy trong một tiến trình Next.js với dữ liệu JSON và ngân sách gọi Bedrock.

```mermaid
flowchart LR
  W[Khách WhatsApp] --> M[Meta Cloud API]
  M --> WH[Webhook trong Next.js: kiểm chữ ký, trả 200]
  WH --> Q[Hàng đợi trong tiến trình: bỏ tin trùng, tuần tự theo khách, gộp tin 2,5 giây]
  Q --> G[Compliance Gate: thông báo, dừng nhắn, xoá dữ liệu, che số thẻ và OTP, giới hạn tần suất]
  G --> CS[ChatService và agent-core]
  CS --> TA[Tool agent: Haiku 4.5 trên Bedrock, model local hoặc mock]
  TA --> T[6 tool chung và 3 tool cho kênh nhắn tin]
  TA --> RG[Reply guard R-REPLY-01..07]
  CS --> P[Đề xuất: UUID, hạn 15 phút, chữ ký giỏ và thực đơn, luật server]
  P --> B[Nút Xác nhận / Bỏ qua]
  B --> CART[CartService: revision CAS]
  CART --> CO[Chốt đơn bằng nút: cách nhận, tên, địa chỉ, xem lại, Đặt đơn có idempotency]
  CO --> KB[Bảng bếp: máy trạng thái đơn]
  KB --> OG[Outbound Guard: cửa sổ 24 giờ, allowlist]
  OG --> M
  ST[Nhân viên tiếp quản hội thoại] --> CS
```

| Quyết định | Lý do |
|---|---|
| Webhook chạy trong cùng tiến trình Next.js, trả 200 sau khi đưa tin vào hàng đợi | Meta gửi lại tin khi phản hồi chậm; một tiến trình giữ dữ liệu JSON và budget Bedrock nhất quán |
| Hàng đợi trong tiến trình: bỏ tin trùng theo mã tin, tuần tự theo khách, gộp tin gần nhau (2,5 giây, tối đa 8 giây) | Meta có thể gửi lại cùng một tin; tin của cùng một khách không chạy song song; nhiều tin ngắn liên tiếp được hiểu là một lượt |
| Nút WhatsApp gọi đúng luồng xác nhận hiện có | Giữ UUID, hạn 15 phút, chữ ký giỏ và kiểm tra lại policy; gõ chữ "xác nhận" không thực thi |
| Định danh bằng HMAC của số WhatsApp (`wa_…`) | Số điện thoại không nằm trong id hay log |
| Chốt đơn bằng nút; đơn CONFIRMED lên bảng bếp | Dùng lại checkout có idempotency và máy trạng thái đơn; tổng tiền luôn do server tính |
| Chọn model bằng `AI_PROVIDER` (`mock`, `bedrock`, `local`) | Test và CI miễn phí bằng mock; so sánh Haiku với model local trên cùng bộ đo. Lỗi model trả lỗi có kiểm soát, không chuyển ngầm sang mock |

### Một đơn đi qua hệ thống

```mermaid
sequenceDiagram
  actor K as Khách
  participant WA as WhatsApp / Meta
  participant WK as Webhook + worker
  participant AG as Tool agent (model)
  participant SV as Server: policy, giỏ, đơn
  participant NB as Nhân viên / bảng bếp
  K->>WA: "cho 2 combo gà rán với 1 pepsi"
  WA->>WK: webhook (đã ký)
  WK->>WK: Compliance Gate, gộp tin
  WK->>AG: lượt khách
  AG->>SV: search_menu, view_cart
  SV-->>AG: món, giá, tình trạng từ thực đơn
  AG->>SV: propose_cart_change
  SV->>SV: luật R-CART, R-SOLDOUT, R-BUDGET, lưu đề xuất (UUID, hạn, chữ ký)
  AG-->>WK: câu trả lời (qua reply guard)
  WK-->>K: tóm tắt đề xuất + nút Xác nhận / Bỏ qua
  K->>WK: bấm Xác nhận
  WK->>SV: kiểm mã, hạn, chữ ký, ngân sách, rồi ghi giỏ
  WK-->>K: tổng giỏ + nút Chốt đơn
  K->>WK: Chốt đơn → cách nhận → tên → xem lại → Đặt đơn
  WK->>SV: đặt đơn (khoá idempotency, giá chụp lại)
  SV->>NB: đơn CONFIRMED trên bảng bếp
  NB->>SV: PREPARING → READY → COMPLETED
  SV-->>K: tin báo trạng thái (trong cửa sổ 24 giờ)
```

Model không gọi được tool nào ghi giỏ hay tạo đơn. Mọi thay đổi giỏ phải qua nút xác nhận, và đơn chỉ tạo khi khách bấm "Đặt đơn" ở bản xem lại. Luật server có mã trong [bảng luật](../business-rules.md).

**Đã kiểm:** `test:whatsapp-channel`, `test:whatsapp-checkout` (17 test), `test:demo` (6 kịch bản đề cương), `test:compliance` và smoke HTTP (90 kiểm tra, gồm một đơn WhatsApp lên bảng bếp), đều chạy offline với mock.

**Hướng mở rộng, chưa làm:** API Gateway + Lambda + SQS FIFO cho webhook và worker (adapter `sqs-queue.ts` đã có nhưng bản triển khai không dùng), Step Functions cho vòng đời đơn, và storage nhiều tiến trình. Nhóm không dùng Bedrock AgentCore (quyết định ngày 18/12/2026); `agent-core.ts` là tên module điều phối agent trong mã, không phải dịch vụ AWS.
## Trình tự chat

```mermaid
sequenceDiagram
  actor Khach
  participant UI
  participant API
  participant Agent
  participant Policy
  participant Repo
  Khach->>UI: Cho mình 2 combo gà cay
  UI->>API: message + cookie
  API->>API: Xác thực, khoá theo khách
  API->>Agent: Yêu cầu đã xác định chủ thể
  Agent->>Policy: ADD_TO_CART, query, quantity
  Policy-->>Agent: REQUIRE_CONFIRMATION, ID cụ thể
  Agent->>Repo: UUID, expiresAt, actions, cartSignature
  Agent-->>UI: Preview tên/số lượng/giá
  Khach->>UI: Nhấn xác nhận
  UI->>API: confirm + confirmationId
  API->>Agent: Kiểm tra đúng phiên
  Agent->>Repo: Đọc đề xuất hiện tại
  Agent->>Agent: Kiểm tra mã, hạn, signature
  Agent->>Policy: Đánh giá lại
  Policy-->>Agent: ALLOW
  Agent->>Repo: Tool và Service đổi giỏ
  Agent-->>UI: Kết quả thực thi
```

Provider chỉ đề xuất. Giá, tên chính thức, quyền sở hữu, chuyển trạng thái và commit do server quyết định. Gõ “Xác nhận” không cấp quyền thực thi. Tab cũ không tự lấy mã mới rồi gửi lại mà phải cho khách xem lại.

## Agent lập phương án nhiều bước

Provider Bedrock hỗ trợ nhận kết quả công cụ. Với nhiệm vụ cần nhiều bước, model trả intent `SHOPPING_PLAN` và các hành động đọc. `planning-loop.ts` thực thi qua policy/tool hiện có, dựng observation công khai rồi đưa lại model để quyết định truy vấn tiếp hoặc đề xuất sửa giỏ. Câu hỏi tìm món đơn giản tiếp tục kết thúc sau một lượt model.

Mỗi nhiệm vụ giới hạn tối đa ba lượt model gồm lượt đầu, sáu công cụ đọc và deadline khoảng 17 giây. Timeout của transport được thu hẹp theo thời gian còn lại để phù hợp timeout 20 giây của client. Truy vấn lặp bị dừng trước khi chạy lại. Lỗi provider hoặc hết hạn mức dừng vòng lập phương án. Từng lượt model được tính vào budget Bedrock hiện có là 25 lượt/ngày UTC.

Observation chứa SKU/tên/giá công khai, số lượng, thành tiền và tổng giỏ. Trường liên hệ, ghi chú, ID phiên và ID dòng giỏ được loại khỏi dữ liệu gửi model. Nếu một phản hồi có cả đọc và ghi trong giai đoạn lập phương án, server chạy phần đọc và đưa kết quả về model trước. Đề xuất ghi đi qua luồng xác nhận, snapshot giá và owner như các thao tác giỏ hiện có.

Lịch sử tin nhắn bổ sung metadata `steps` dạng optional gồm loại hành động và trạng thái. Các bước được dựng từ kết quả thực thi trên server và hiển thị trong phần mở rộng của câu trả lời. Lịch sử cũ tiếp tục đọc được. Các bước đang chạy được gom trong một HTTP request, kết quả từng bước được lưu vào lịch sử khi phản hồi hoàn tất.

### Tiến độ trực tiếp và phương án có cấu trúc

Cập nhật UI ngày 16/11/2026 bổ sung `GET /api/agent/status`. Route xác thực cookie và owner hiện tại, trả dữ liệu private/no-store. Việc đọc tiến độ lấy từ bộ nhớ và đi riêng với khoá request chat để quan sát được tác vụ đang chạy. Endpoint nhận người dùng từ phiên, từ chối query string và owner header khác phiên. Trạng thái gồm mã lượt, giai đoạn, danh sách loại công cụ/trạng thái và thời điểm cập nhật.

`run-status.ts` giữ tối đa 500 lượt theo chủ thể, loại bản ghi sau năm phút và kiểm tra mã lượt trước cập nhật. Một response của lượt cũ không ghi đè lượt mới. Dữ liệu trả về là bản sao, chỉ chứa metadata bước. Khi giao diện bận, component `AgentProgress` đọc mỗi 750 ms, dừng lịch và huỷ request khi unmount. Nội dung tiến độ phản ánh giai đoạn trên server và số công cụ đã hoàn thành.

Phương án mua hàng được dựng bởi `plan-summary.ts` từ các action thêm món đã qua policy, kết quả công cụ và giá catalog. Metadata `plan` dạng optional lưu ảnh/tên/SKU công khai, số lượng, giá từng phần và tạm tính. Căn cứ mức giá thấp nhất được tính bằng dữ liệu các món đã tra. Các phương án có bước bị chặn dùng phản hồi kết quả đầy đủ để người dùng xem vấn đề. Giá trong thẻ phương án là snapshot lúc lập, giao diện có nhãn thời điểm để phân biệt với thẻ thực đơn hiện tại.

Tin nhắn, phản hồi chat và lịch sử storefront hỗ trợ trường optional mới. Giao diện hiển thị thẻ phương án, nhóm món nguồn có thể mở rộng và các bước thực thi. Các cập nhật này dùng mô hình một tiến trình local đang áp dụng. Tiến độ là dữ liệu tạm trong bộ nhớ, phương án và lịch sử bước được lưu cùng tin nhắn.

### Bộ nhớ nhiệm vụ và ngân sách tổng giỏ

`shopping-task.ts` định nghĩa nhiệm vụ có ID, ngân sách tổng giỏ, trạng thái và danh sách SKU/số lượng của lựa chọn trước. Nhiệm vụ được lưu trong `ConversationContext.shoppingTask`, độc lập với cửa sổ mười lượt hội thoại gần nhất. Model nhận `SHOPPING_TASK_JSON` gồm ngân sách và lựa chọn công khai được đối chiếu lại với catalog hiện tại. UI đọc nhiệm vụ từ snapshot theo đúng chủ thể và hiển thị ngân sách đang dùng.

Model có thể trả hai trường optional `taskBudgetVnd` và `budgetEvidence`. Ngân sách mới được đối chiếu với đoạn trích nguyên văn từ tin nhắn hiện tại và giá trị số tiền trong đoạn đó. Các định dạng số, k/nghìn/ngàn/triệu và số chữ phổ biến được kiểm tra trước lưu. Nếu chỉ đổi loại món, ngân sách đã lưu được dùng tiếp. Đoạn trích chỉ phục vụ xác thực lần cập nhật, dữ liệu nhiệm vụ lưu ngân sách số và SKU/số lượng.

Trước tạo đề xuất, server mô phỏng thêm, đổi số lượng, xoá dòng hoặc xoá giỏ trên các dòng thuộc chủ thể hiện tại. Tổng được tính lại qua `calculateCartTotals`, bao gồm món đã có trong giỏ. Phương án vượt ngân sách chuyển thành kết quả bị chặn, không có token duyệt cho thay đổi đó. Thẻ phương án ghi cả tạm tính món đề xuất, ngân sách tổng giỏ và tổng giỏ dự kiến sau duyệt.

Bước chốt phương án và bước xác nhận lấy `SHOP_ORDER_GATE` bên trong khoá khách đang có, cùng thứ tự khách → shop → lưu dữ liệu. Lượt model chạy bên ngoài gate này. Chốt phương án đọc lại catalog và giỏ để tính ngân sách, tạm tính, mô tả và signature trên cùng trạng thái giá. Xác nhận kiểm tra lại hạn, signature và ngân sách gắn với đề xuất trước thực thi. Trạng thái approved lấy lựa chọn từ giỏ đã lưu sau thực thi.

Nút “Nhiệm vụ mới” gửi yêu cầu quản lý nhiệm vụ, xoá bộ nhớ ràng buộc và đề xuất cũ, bắt đầu lại ngữ cảnh model ngắn hạn. Giỏ hàng và lịch sử tin nhắn vẫn là các bản ghi riêng. Trường optional mới cho phép đọc dữ liệu các phiên trước nâng cấp.

## Semantic layer, context layer và rule engine

Mục này nhìn agent theo cách làm context engineering, gồm ba khái niệm:

- **Semantic layer** (lớp ngữ nghĩa): nơi định nghĩa dữ liệu và luật nghiệp vụ có nghĩa là gì. Mỗi định nghĩa chỉ nên nằm ở một chỗ.
- **Context layer** (lớp ngữ cảnh): phần code chọn đúng và đủ thông tin đưa cho model ở mỗi lần gọi.
- **Rule engine**: phần code tất định (deterministic) ra quyết định nghiệp vụ. Model chỉ đề xuất và viết câu trả lời.

Mục này mô tả đường đi của tool agent (`runToolAgent` trong `agent-core.ts`), là đường chung của web chat, WhatsApp và Telegram khi bật Bedrock. Trạng thái: đã code, đã test offline, chạy trên AWS từ ngày 19/12/2026.

```mermaid
flowchart LR
  K[Tin nhắn khách] --> CL[Context layer: tool search_menu, view_cart, get_recent_orders, official_info]
  SL[Semantic layer: thực đơn trong kho server + từ vựng menu-resolver] --> CL
  CL --> LLM[Haiku 4.5: chọn tool, đề xuất, viết câu trả lời]
  LLM -->|propose_cart_change: item ID + số lượng| RE[Rule engine: policy, xác nhận, checkout, state machine]
  SL --> RE
  RE -->|tóm tắt đề xuất do server dựng + nút| OUT[Tin gửi khách]
  LLM -->|câu trả lời| RG[reply-guard: đối chiếu thực đơn hiện tại]
  SL --> RG
  RG --> OUT
```

### Ba lớp nằm ở đâu

| Lớp | Thành phần | File chính |
|---|---|---|
| Semantic layer | Thực đơn trong kho server: tên, giá, `isActive`, `isAvailable`. Đây là nguồn duy nhất, không có cache riêng; version là `catalogFingerprint` | `catalog/`, `services/menu-service.ts` |
| | Từ vựng khách dùng: alias ("my y" → mì ý, "fries" → khoai tây chiên), từ chỉ cỡ, khái niệm ("không xương"), cách xử lý không dấu và gõ sai | `semantic/vocabulary.ts` (cỡ, đơn vị), `agent/understanding/menu-resolver.ts`, `vietnamese-input.ts` |
| | Luật nghiệp vụ: giỏ, đề xuất, checkout, trạng thái đơn, điều kiện cửa hàng, quy tắc tuân thủ C-* | `policy/policy-engine.ts`, `agent/confirmation.ts`, `services/checkout-service.ts`, `order-workflow.ts`, `docs/compliance.md` |
| Context layer | Tool chỉ trả phần liên quan tới câu khách hỏi, không đưa cả thực đơn. `search_menu` trả món khớp kèm các cờ `exact`, `similar`, `discontinued`, `soldOut`, `unknownTerms`; lọc theo giá khi model đặt `max_price`. Mỗi tool đọc lại thực đơn khi được gọi | `agent/tool-agent/tools.ts`, `agent-core.ts` |
| Rule engine | Kiểm item ID có thật và còn bán, số lượng, chữ ký giỏ, hạn 15 phút của đề xuất, giá; checkout có idempotency dưới `SHOP_ORDER_GATE` | như dòng luật nghiệp vụ ở trên |
| Kiểm tra output | reply-guard chặn câu trả lời bịa món hoặc giá, cộng tổng sai, nói "đã thêm" khi chưa có xác nhận, nhắc nút khi không có đề xuất, tự nhận là KFC | `agent/tool-agent/reply-guard.ts` |

### Model làm gì, server làm gì

| Việc | Model | Server |
|---|---|---|
| Hiểu khách muốn món nào | Chọn trong danh sách item ID do tool trả về | Chỉ nhận item ID có thật; không chắc thì trả `ambiguous`, `not_found`, `unknownTerms` để model hỏi lại |
| Thay đổi giỏ | Gọi `propose_cart_change` | Tạo đề xuất có mã, hạn và chữ ký giỏ. Giỏ chỉ đổi khi khách bấm nút; gõ "ok" không có tác dụng |
| Giá, tổng tiền | Không tính | Tính từ thực đơn; tóm tắt đề xuất do server dựng |
| Đặt đơn | Không có tool | Luồng chốt đơn cố định, không qua model |
| Món hết | Được báo qua cờ `soldOut` | Giữ món đó khỏi đề xuất; từ chối lúc xác nhận và lúc đặt đơn |
| Câu trả lời | Viết bằng lời tự nhiên | reply-guard đối chiếu với thực đơn; sai thì yêu cầu model viết lại, cuối cùng dùng câu cố định |

"Không biết" là kết quả hợp lệ ở mọi bước: resolver trả trạng thái không chắc, model hỏi lại, và lỗi Bedrock được báo cho khách chứ không chuyển ngầm sang mock.

### Quy tắc khi sửa agent

- Cỡ món, từ chỉ đơn vị và vật chứa chỉ sửa trong `src/lib/semantic/vocabulary.ts`, rồi tăng `SEMANTIC_VERSION`. Alias tên món và khái niệm khác chỉ thêm vào `PHRASE_ALIASES` hoặc `CONCEPT_TAGS` trong `menu-resolver.ts`. Không viết bảng từ riêng trong prompt, tool hay guard.
- Sự thật về món (tên, giá, còn bán, thành phần) chỉ lấy từ kho thực đơn. Prompt không chép giá hay danh sách món.
- Luật mới viết trong code tất định (policy, guard, checkout) và có test; không viết luật chỉ bằng câu trong prompt.
- Đổi prompt, alias hoặc guard thì chạy lại bộ đo offline. Lượt đo có Bedrock phải ghi `promptSha256`, phiên bản dataset và commit ([đo hard-case](../agent-hard-case-eval.md)).
- Khoá bộ held-out trước lượt đo đầu. Khi một ca dẫn tới sửa code, dùng bộ câu khác để đánh giá bản sửa và giữ lại điểm lượt đầu.

### Giới hạn đã biết

- **Từ vựng cỡ món đã gom về một chỗ, trừ prompt.** Từ 18/12/2026, cỡ món, cách phân biệt "lớn" với "lon", từ chỉ đơn vị và vật chứa đồ uống nằm trong `src/lib/semantic/vocabulary.ts`. Resolver, parser, `agent-core.ts`, tool agent và mô tả tool `search_menu` đọc từ module này. Hai chỗ còn lại:
  - ví dụ viết tay trong `prompts/system-prompt.ts` và prompt tool agent: đổi prompt phải đo lại bằng model, nên để sang đợt rút gọn prompt;
  - từ chỉ số lượng vẫn nằm ở nhiều nơi, có khác biệt chủ đích (xem [từ điển dữ liệu](../data-dictionary.md#khái-niệm-chưa-gom-về-một-chỗ)).
- **Prompt và guard lớn dần theo từng ca lỗi.** Ngày 18/12/2026 prompt tool agent được rút gọn từ 5.948 xuống 5.586 ký tự (40 → 35 dòng): gộp các câu nói trùng nhau và bỏ phần đã có trong mô tả tool, không bỏ luật nào (test 94 giữ mỗi luật đã gộp đúng một lần). Bản rút gọn đã được đo bằng Haiku ở [lượt v7 ngày 18/12](../agent-hard-case-eval.md#lượt-2026-12-18-held-out-v7-bộ-demo-và-thí-nghiệm-baseline). Reply-guard và resolver mỗi file khoảng 450–480 dòng. Một số alias được thêm sau khi trượt ca held-out (ghi chú như "HO-142"). Các lần này đã được công khai, nhưng điểm held-out của các vòng sau vì vậy lạc quan hơn so với dữ liệu thật sự chưa thấy. Đánh giá với người dùng thật mới là số liệu độc lập.
- **Gợi ý theo ngân sách do model chọn, server chặn phần vượt.** Ở đường tool agent, model tự đặt `max_price` (giá mỗi món) khi gọi `search_menu` và tự chọn combo. Từ 18/12/2026, khi khách nêu rõ ngân sách tổng, server giữ lại đề xuất làm tổng giỏ vượt ngân sách và kiểm lại khi khách bấm xác nhận (R-BUDGET-01 trong [luật nghiệp vụ](../business-rules.md)). Ngân sách theo người hoặc "tầm 100k" vẫn chỉ là gợi ý cho model.
- **Phiên bản từ vựng.** `SEMANTIC_VERSION` trong `vocabulary.ts` được ghi vào báo cáo đo hard-case, cạnh `promptSha256`. Thực đơn được theo dõi qua `catalogFingerprint`. Trace từng lượt của tool agent ghi các phiên bản này cùng mã luật đã chặn ([từ điển dữ liệu](../data-dictionary.md)).

## Checkout

```mermaid
sequenceDiagram
  actor Khach
  participant API
  participant Checkout
  participant Menu
  participant Repo
  Khach->>API: cartId, signature, total, key, confirm
  API->>Checkout: userId từ server
  Checkout->>Repo: Tìm orderId = hash(userId:key)
  alt Đơn đã tồn tại
    Repo-->>API: Trả cùng đơn, không ghi lại
  else Chưa có
    Checkout->>Repo: Đọc giỏ
    Checkout->>Menu: Đọc món, giá, availability
    Checkout->>Checkout: So signature và tổng
    Checkout->>Repo: Commit order + items + event + CHECKED_OUT
    Repo-->>API: Đơn CONFIRMED
  end
```

Local commit checkout thay đổi các map rồi ghi một snapshot qua temporary file và rename. Khi ghi lỗi, adapter khôi phục snapshot trong bộ nhớ. Đây không phải transaction database đa tiến trình. DynamoDB dùng TransactWrite ở ranh giới tương ứng nhưng chưa được nghiệm thu thật.

## Máy trạng thái đơn

```mermaid
stateDiagram-v2
  [*] --> CONFIRMED: checkout
  CONFIRMED --> CANCELLED: khách hoặc quản trị
  CONFIRMED --> PREPARING: quản trị
  PREPARING --> READY: pickup
  PREPARING --> DELIVERING: delivery
  READY --> COMPLETED: đã nhận demo
  DELIVERING --> COMPLETED: giao xong demo
  COMPLETED --> [*]
  CANCELLED --> [*]
```

ExpectedStatus được kiểm tra ở service và repository. Race huỷ/chuẩn bị chỉ có một bên thắng. Cập nhật trạng thái và event đi cùng nhau; retry bước đã đạt không thêm event trùng. PENDING/SUBMITTED chỉ là giá trị type tương thích, không được tạo bởi checkout hiện hành.

## ER logic

```mermaid
erDiagram
  CUSTOMER_ACCOUNT ||--o{ AUTH_SESSION : owns
  OWNER_IDENTITY ||--o| CUSTOMER_ACCOUNT : account_for
  OWNER_IDENTITY ||--o{ CART : owns
  OWNER_IDENTITY ||--o{ ORDER : places
  MENU_CATEGORY ||--o{ MENU_ITEM : groups
  CART ||--o{ CART_ITEM : contains
  MENU_ITEM ||--o{ CART_ITEM : references
  CART ||--o| ORDER : checked_out_as
  ORDER ||--|{ ORDER_ITEM : snapshots
  ORDER ||--|{ ORDER_EVENT : records
  OWNER_IDENTITY ||--o{ CHAT_SESSION : converses
  CHAT_SESSION ||--o{ MESSAGE : stores
  CHAT_SESSION ||--o| CONVERSATION_CONTEXT : keeps
```

Đây là mô hình khái niệm, không khẳng định storage quan hệ. OWNER_IDENTITY là chủ thể logic guest/user, không phải collection lưu riêng. Guest không có bản ghi account. Order item giữ snapshot. Staff session ở map riêng trong tiến trình, không phải auth-session khách được lưu local.

## Từ điển dữ liệu

| Nhóm         | Thuộc tính chính                                | Vai trò                                  |
| ------------ | ----------------------------------------------- | ---------------------------------------- |
| Account      | id, email, fullName, passwordSalt/Hash/Kdf      | Danh tính; chỉ public profile trả client |
| Auth session | sessionId, accountId, expires                   | Thu hồi từng phiên                       |
| Menu         | id, categoryId, price, isActive/Available       | Nguồn giá và khả năng bán                |
| Cart         | id, userId, status, subtotal, total             | Giỏ theo chủ thể                         |
| Cart item    | id, menuItemId, unitPrice, quantity             | Dòng chuẩn, giới hạn số lượng            |
| Proposal     | id, expiresAt, summary, actions, signature      | Đúng thay đổi khách đã xem               |
| Order        | id, userId, cartId, status, fulfillment, total  | Snapshot đơn demo                        |
| Order item   | orderId, nameSnapshot, unitPrice, quantity      | Không phụ thuộc menu thay đổi sau đó     |
| Event        | orderId, type, actor, previousStatus, createdAt | Lịch sử vận hành                         |

Email được chuẩn hoá chữ thường. Account và email index được tạo cùng nhau. Local snapshot gồm account/session; secret ký và credentials admin ở file riêng bị Git ignore.

## Quyền và mật khẩu

Guest/customer/staff dùng cookie khác nhau. Customer/staff token có HMAC theo domain khác nhau. Customer cần session server còn hiệu lực; staff cần nonce được cấp trong tiến trình và đúng phiên bản credential. Logout thu hồi nonce tương ứng. Staff mất phiên sau restart; customer giữ phiên khi local store và secret còn nguyên.

Mật khẩu mới dùng scrypt N=32768, r=8, p=3, salt ngẫu nhiên; maxmem 64 MiB cho phép tính. Đây là một phương án được [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) công bố, không phải chứng nhận an toàn toàn hệ thống. API thực thi dùng [Node.js crypto](https://nodejs.org/api/crypto.html#cryptoscryptpassword-salt-keylen-options-callback).

Cookie không chứa mật khẩu. Hash/salt không trả qua profile, menu hoặc order. Origin, SameSite và HttpOnly là các lớp bổ sung. Rate limit hiện theo vai trò trên toàn tiến trình; cần thiết kế khác trước khi mở cho lượng người dùng lớn.

## Quyết định và đánh đổi

| Quyết định          | Lợi ích                           | Giới hạn                                      |
| ------------------- | --------------------------------- | --------------------------------------------- |
| Monolith chia lớp   | Dễ chạy và truy vết               | Chưa tách tải từng dịch vụ                    |
| JSON local          | Persistence không tài khoản cloud | Một tiến trình; chi phí ghi tăng theo dữ liệu |
| Mock mặc định       | Test tái lập, không phí inference | Parser quy tắc, không phải LLM                |
| Adapter cloud       | Có ranh giới tích hợp             | Chưa có nghiệm thu AWS                        |
| BroadcastChannel    | Đồng bộ tab cùng trình duyệt      | Không thay WebSocket đa thiết bị              |
| Compare-and-set đơn | Chặn bước cũ, có audit            | Giỏ phân tán vẫn cần versioning               |
| Báo cáo 200 đơn     | Bounded dữ liệu demo              | Không phải toàn lịch sử khi vượt 200          |

Adapter DynamoDB ghi pointer ADMIN#ORDERS cho đơn checkout mới. Dữ liệu cloud lịch sử chưa có pointer không tự backfill. Chưa thực hiện migration cloud.

## Sổ địa chỉ và cạnh tranh cập nhật

AddressService dùng UserRepository cho book riêng mỗi account. Revision SHA-256 bao gồm owner và các trường địa chỉ; repository so revision trước khi ghi toàn book. Local proxy tuần tự hoá và rollback cùng snapshot; Dynamo dùng conditional Put trên USER#id/ADDRESS_BOOK (chưa kiểm chứng cloud). Checkout tiếp tục nhận contact snapshot và xác nhận đơn như trước. Backup giữ addresses Map cùng kho dữ liệu, không thêm tệp contact riêng.

## Khuyến mãi (FR28)

PromotionService qua IMenuRepository đọc/sửa cấu hình theo code và revision UUID. Map promotions dùng cùng local snapshot; adapter Dynamo có conditional Put. Mã khuyến mãi tách khỏi catalog audit (nhật ký hiện chỉ món/danh mục). Order giữ AppliedPromotion snapshot chứ không liên kết động với chương trình hiện tại.

~~~mermaid
sequenceDiagram
  participant C as Checkout UI
  participant Q as Quote API
  participant S as PromotionService
  participant O as CheckoutService
  C->>Q: cart signature + code + fulfillment
  Q->>S: kiểm tra mã, thời gian, minimum; tính giảm
  S-->>C: code/revision/discount và tổng server
  C->>C: khách xem lại và xác nhận
  C->>O: contact + code/revision + expectedTotal + key
  O->>S: đọc lại điều kiện hiện tại
  alt mã/giỏ/giá đổi
    O-->>C: từ chối, yêu cầu xem lại
  else hợp lệ
    O->>O: commit order/items/event/cart cùng snapshot
    O-->>C: order có promotion snapshot
  end
~~~

Không có usage counter/reservation; mã có thể dùng lại. Revision chống tab quản trị cũ và phát hiện thay đổi giữa báo giá và kiểm tra checkout, không phải khóa phân tán xuyên bước tính giá/commit.

## Đặt lại và tính idempotent (FR29)

ReorderService đọc OrderRepository/MenuService, đối chiếu quyền và giỏ trống, ký preview bằng session-token helper với domain reorder. Xác nhận không nhận items/giá từ client: service resolve lại source và menu, so hai SHA256 rồi gọi CartRepository.completeReorder.

Operation UUID trong token tạo cart ID xác định theo owner. Cart lưu sourceOrderId/reorderOperationId; không thêm map/file dữ liệu. Local proxy serialise completeReorder, rollback Maps nếu ghi/rename snapshot thất bại. Tạo cart và mọi dòng trong cùng operation; cart rỗng cũ được bỏ active. Khi retry đã có cart ID tương ứng, trả cart hiện tại mà không ghi lại các dòng. Đã checkout thì không mở lại. Invalidation đề xuất chat chỉ xảy ra lần đầu, replay không xóa proposal mới.

Giới hạn local một process giữ nguyên. Dynamo TransactWrite đặt cart/items/index/base status cùng nhau nhưng các API giỏ cũ chưa có đầy đủ distributed CAS, nên chưa tuyên bố chống mọi race đa instance hoặc cloud acceptance. Token ký không mã hoá, không chứa contact và vẫn bắt buộc cookie đúng chủ.

## Báo cáo món (FR32)

AdminService.sales lấy200 order gần nhất, hash window bằng orderWindowRevision, kiểm tra basis từ dashboard rồi filterOrders dùng chung. Chỉ read items của completed bằng batch tối đa8. aggregateSales là hàm thuần, kiểm tra reconciliation, group SKU và rank; không đọc menu hiện tại, không ghi kho dữ liệu và không thêm map backup.

SalesReportPanel tách khỏi admin console. Key gồm window revision + filter + manual reload; kết quả cũ chỉ được render khi key khớp, effect cleanup abort và active guard, debounce250ms và timeout20s. Export disabled ngay khi key đổi/invalid/loading/empty. 401 gọi clearStaffView. Fingerprint không cấp quyền; cookie staff vẫn bắt buộc. Contact chỉ tham gia digest thay đổi khi cần lọc, không trả contact/raw search trong DTO/CSV.


## FR33 — view điều phối từ đơn đã lưu

```mermaid
sequenceDiagram
    participant UI as KitchenBoardPanel
    participant API as Admin API
    participant S as AdminService
    participant R as Order repository
    UI->>API: GET kitchen (fulfillment)
    API->>API: Auth + admin lock
    API->>S: kitchen(filter)
    S->>R: Recent 200 + active details (batch 8)
    S->>S: Validate, allowlist, lanes + preparation
    S-->>UI: Private snapshot
    UI->>API: PATCH order (expectedStatus, nextStatus)
    API->>API: Admin lock + owner lock + reauth
    API->>R: Conditional transition + event
    API-->>UI: Persisted result
    UI->>API: Reload board
```

Không thêm map/table hoặc sao chép đơn sang queue thứ hai; mọi lane được suy ra từ trạng thái nguồn. GET có thể cũ ngay sau khi trả, nên thao tác luôn dựa trên CAS và auth tại API. Polling chỉ là đồng bộ view trong tiến trình local, không phải message broker/distributed queue. Ghi chú thuộc dữ liệu riêng staff; API board không gửi trường contact nhưng không đảm bảo khách không tự nhập contact vào note.


## FR34 — shop settings và acceptance gate

Một record main trong menuRepository.shopSettings chứa thông tin công khai, lịch, phí/minimum và revision. Map optional khi đọc backup cũ, được local snapshot và encrypted backup giữ cùng dữ liệu khác. Record thiếu →default demo; record hiện hữu nhưng sai schema →failclosed. Dynamo adapter dùng SHOP/SETTINGS conditional revision, chưa nghiệm thu live.

```mermaid
sequenceDiagram
    participant A as Staff settings
    participant C as Customer checkout
    participant G as Local shop gate
    participant R as Repositories
    A->>G: Save settings + revision
    G->>G: Reauth staff
    G->>R: Conditional settings update
    G-->>A: New revision + availability
    C->>G: Checkout + shopRevision + expectedTotal
    G->>G: Reauth customer, existing retry lookup
    G->>R: Read terms/menu/cart and validate
    G->>G: Recheck acceptance before commit
    G->>R: Atomic order/items/event/cart + store snapshot
    G-->>C: Persisted order
```

Lock order: customer→shop→disk hoặc admin→shop→disk. Không giữ shop rồi xin owner/admin lock ngược chiều. Guard sau chờ gate kiểm tra auth tại boundary bắt đầu xử lý; không hứa huỷ request đã bắt đầu. Public shop reads có thể stale ngay sau response, UI revision/checkbox chỉ hỗ trợ UX; server quyết định nhận đơn. Snapshot đơn tách khỏi settings mutable; sửa settings không backfill lịch sử.


## FR35 — trao đổi riêng gắn với đơn hoàn tất

Order.feedback chứa rating/comment/revision/createdAt/updatedAt và optionalreply.message/createdAt. Chỉ stateCOMPLETED được ghi; không tạo OrderEvent trạng thái. Local order map đã có nên encrypted snapshot giữ cả feedback/reply mà không schema map mới. getRecentFeedback dùng feedback.updatedAt từ toàn orders; số đơn mới hơn không che feedback mới trên đơn cũ.

```mermaid
sequenceDiagram
    participant C as Owner
    participant A as Staff
    participant S as FeedbackService
    participant R as OrderRepository
    C->>S: POST owned completed order + rating/comment/revision
    S->>R: CAS feedback revision
    R-->>C: Persisted feedback
    A->>S: Reply + current feedback revision
    S->>R: CAS completed/owner/revision + reply
    R-->>A: Published exchange
    C->>S: Reload owned feedback
    S-->>C: Reply + read-only feedback
```

CustomerAPI ownerlock và staffAPI admin→ownerlock/reauth là boundary local; repositoryCAS vẫn bảo vệ khi service được gọi đồng thời. Dynamo dùng metadataPut conditional và ADMIN#FEEDBACK pointer replacement trong transaction; không Scan toàntable, chưa nghiệm thulive. Index list/metadata có thể đổi khi đang đọc, nên reply luôn dùng revision, không tin sourceUI. Feedback inbox DTO không gửi contact nhưng freeform text vẫn private. AI tool registry không thêm feedback tool/data source; CSV và receipt giữ các trường đã có.

## FR36 — Một commit cho metadata và các dòng giỏ

CartService chuẩn bị view mới trong bộ nhớ, không sửa mảng/đối tượng do repository đang giữ. saveCartView(cart, items, expectedRevision) kiểm tra tính hợp lệ rồi so revision/owner/ACTIVE. Lần tạo đầu dùng expectedRevision=null và kiểm tra chưa có giỏ active; legacy dùng điều kiện không có revision. Commit mới gắn UUID revision. Chữ ký nội dung vẫn gồm cartId, dòng món, số lượng, giá, tên và options; không gồm revision/updatedAt để một lần lưu không đổi nội dung không vô hiệu hoá đề xuất một cách không cần thiết.

```mermaid
sequenceDiagram
    participant U as Customer UI
    participant A as Cart API / owner lock
    participant S as CartService
    participant R as Repository
    U->>A: Mutation + displayed cart signature
    A->>S: Read/reprice and compare snapshot
    alt Snapshot changed
        A-->>U: 409 CART_CHANGED
        U->>A: Refresh and review
    else Snapshot matches
        S->>S: Prepare complete next view
        S->>R: saveCartView + expected revision
        R->>R: Validate / CAS / atomic persistence
        R-->>U: Committed view
    end
```

Local Proxy bọc saveCartView bằng disk lock, chụp Maps rồi ghi store.json.tmp/rename một lần; lỗi ghi phục hồi Maps và giữ file cũ. Các method primitive còn dùng cho fixture/nội bộ tin cậy; không xem chuỗi primitive là transaction. Checkout và reorder vẫn dùng commit riêng đã có, nay checkout kiểm tra revision trước đóng giỏ. Không thay đổi lock order hoặc mô hình local một tiến trình.

Dynamo adapter dùng consistent pointer/cart/items reads, conditional metadata/pointer và diff dòng trong một TransactWrite; tối đa100 actions được kiểm tra trước ghi. Checkout/reorder cũng kiểm tra revision của giỏ nguồn. Unit chỉ dùng client transport giả để kiểm tra command/conditions/consistent flags; không có nghiệm thu AWS. Read consistency và transaction code không chứng minh an toàn của mọi workflow trên nhiều instance.

## Checkout và cập nhật catalog dùng cùng acceptance gate

Từ 08/11/2026, SHOP_ORDER_GATE bao quanh cả saveMenu, saveCategory, PromotionService.save, ShopService.save và CheckoutService.checkout. Mỗi service chuẩn bị/kiểm tra và lưu trong gate. Route staff dùng callback requireAdminSession sau khi lấy gate. Thứ tự lock giữ customer/admin trước, gate tiếp theo và disk cuối cùng. Service đang giữ gate không gọi một public mutation khác cũng xin gate.

```mermaid
sequenceDiagram
    participant C as Customer checkout
    participant G as Local acceptance gate
    participant A as Staff catalog update
    participant R as Repository
    C->>G: Acquire gate
    C->>R: Validate cart, menu, shop and coupon
    A->>G: Wait for gate
    C->>R: Recheck shop/coupon and commit order
    C->>G: Release gate
    G-->>A: Acquire gate
    A->>A: Recheck staff session
    A->>R: Validate and save catalog with audit
```

Nếu staff lấy gate trước, checkout đọc catalog mới sau khi cập nhật hoàn tất. Retry đã có order được xử lý trước kiểm tra điều kiện mutable, giữ snapshot đơn cũ. Thời gian coupon vẫn trôi trong khi giữ lock nên evaluate được gọi lại ngay trước commit. Quote chỉ là snapshot ở thời điểm trả lời, checkout tiếp tục kiểm tra revision/tổng tiền. Phạm vi bảo đảm này áp dụng cho các service entry point trong một tiến trình local.

## Phiên bản nội dung cho form món và danh mục

AdminService.catalog trả DTO clone có catalogRevision SHA256 từ ID, timestamps và các trường catalog xác định. Các trường giá/trạng thái/tên/mô tả/danh mục/ảnh hoặc displayOrder được đưa vào phiên bản. Metadata riêng của món nằm ngoài tập trường editable này. Token được tính lại từ record, không thêm field persistence hoặc migration. Đọc catalog giữ Maps/file dữ liệu như trước.

PATCH đọc X-KFC-Catalog-Revision, kiểm tra định dạng64hex rồi truyền expectedRevision vào service. So sánh diễn ra bên trong acceptance gate sau reauth. catalogAudit đã có được dùng để xác định nội dung editable có thay đổi hay không. Sai phiên bản và có thay đổi trả409. Nếu đúng cùng nội dung hiện tại, service trả previous và giữ audit/updatedAt, cho phép phục hồi PATCH khi mất acknowledgement. Header optional cho client cũ, token không cấp quyền truy cập.

Form giữ snapshot riêng khi mở, polling dừng trong editor. Reload chỉ đọc /api/admin/menu, dùng generation guard cùng refreshVersion để bỏ kết quả cũ. Form có resetKey tăng sau reload thành công, kể cả server trả cùng phiên bản, để các uncontrolled inputs bỏ đúng bản nháp khi người dùng yêu cầu. Lỗi đọc giữ form,401 clear staff view. Hash/version và gate cung cấp bảo vệ cho bản local một tiến trình.


## Cập nhật phạm vi 09/11/2026

Giảng viên yêu cầu AI thật và triển khai AWS trước 01/01/2027. [Kế hoạch nước rút](sprint-plan-2026-11-09.md) và [AWS readiness](aws-readiness.md) bổ sung mục tiêu/bằng chứng cho phạm vi này. Bộ hiện hành đạt 101 unit + 9 recovery + 76 HTTP = 186 nhóm local, thêm 3 test AWS package offline và 3 test verifier ZIP riêng. Các mốc/số đếm trước đó là lịch sử. Preflight AWS chỉ đọc đã qua; inference, image Linux và nghiệm thu trên AWS còn chờ thực hiện, chưa đánh dấu hoàn tất.
