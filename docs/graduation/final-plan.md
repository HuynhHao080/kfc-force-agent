# Kế hoạch hoàn thiện agent đến ngày bảo vệ

Cập nhật ngày 26/12/2026. Đóng băng hệ thống ngày 15/01/2027, bảo vệ ngày 23/01/2027. Ba lớp semantic layer, context layer và rule engine được mô tả trong [kiến trúc](architecture.md#semantic-layer-context-layer-và-rule-engine). Một mục chỉ được đánh dấu `[x]` khi đã có bằng chứng; ghi kèm PR, commit hoặc file kết quả.

## Đề xuất ngày 26/12/2026: ưu tiên chiều sâu và thực nghiệm

- Giảng viên hướng dẫn góp ý ngày 25/12: hướng làm phù hợp; cần làm rõ thuật toán, phần tự xây, chạy thực nghiệm nhiều lần, có so sánh, và hoàn thiện cơ sở dữ liệu, bảo mật. Không cần nhiều chức năng mới.
- [Kế hoạch chi tiết đến 15/01](lecturer-feedback-plan.md) đang chờ nhóm duyệt. VINO đã duyệt thêm tối đa 7 USD cho Haiku ngày 26/12, dùng cho đợt đo trong kế hoạch đó; tổng trần là 12 USD, từng lượt chạy vẫn duyệt riêng.

## Quyết định ngày 23/12/2026: hoàn thiện Telegram

- Meta vẫn chặn tin trả lời trên WhatsApp, nên người dùng chọn làm Telegram thành kênh đặt món trọn vẹn trong chat: [đặt món bằng câu nói hoặc nút](../superpowers/specs/2026-12-23-telegram-ordering-design.md) (PR #162), rồi [chạy bot trên AWS](../superpowers/specs/2026-12-23-telegram-aws-design.md). WhatsApp giữ nguyên code, token và cấu hình.
- **Telegram là kênh demo chính, web chat trên AWS là kênh dự phòng.** Nhà mạng Việt Nam từng chặn Telegram năm 2025; người dùng xác nhận ngày 23/12 là hiện dùng bình thường. Vẫn thử lại bằng Wi-Fi của trường và 4G trước ngày bảo vệ.
- Mốc dừng 10/01/2027: bot trên AWS chưa nghiệm thu xong thì demo bằng web chat, Telegram trình bày bằng video.

## Quyết định ngày 22/12/2026: làm rõ phần máy chủ kiểm AI

- Phần khó của đề tài (AI chỉ đề xuất, server kiểm tra, khách bấm xác nhận) không nhìn thấy được khi demo. Người dùng chọn làm **tab Giám sát AI** trước, rồi đo **bộ thử phá AI**. Không thêm tính năng bán hàng. Việc cụ thể ở [phần G](#g-làm-rõ-phần-máy-chủ-kiểm-ai).
- **Demo vẫn dùng web chat trên AWS.** Lúc này Telegram (21/12) chỉ chạy local; xem quyết định ngày 23/12 ở trên.

## Quyết định ngày 20/12/2026: kênh demo là web chat

- Ngày 20/12 tin WhatsApp thật tới AWS và agent trả lời đúng, nhưng Meta chặn mọi tin trả lời (lỗi 131031 "Business Account locked"): trang quản lý tài sản doanh nghiệp "Force Agent Demo" bị Meta hạn chế tự động từ 07/12/2026.
- Kháng nghị đòi tải giấy tờ tuỳ thân lên Meta. Người dùng chọn **không kháng nghị** (sản phẩm học tập, không muốn gửi giấy tờ). Không tạo tài khoản Meta mới để né hạn chế.
- **Demo khi bảo vệ dùng web chat trên stack AWS** (cùng agent, cùng luật, cùng bước xác nhận). WhatsApp trình bày bằng bằng chứng: tin vào, câu trả lời của agent và lỗi của Meta. Báo cáo và slide ghi WhatsApp chiều ra là giới hạn do Meta.

## Quyết định ngày 20/12/2026: hướng model

- **Giữ Haiku 4.5 làm model chính.** Agent là model huấn luyện sẵn của Anthropic, dùng nguyên bản, điều khiển bằng prompt, 9 tool, từ vựng và 29 luật server. Dự án **không huấn luyện hay tinh chỉnh** model nào; đúng với đề cương và phạm vi ban đầu ("prompt, truy xuất dữ liệu và kiểm thử hành vi", [ai-learning-and-data.md](ai-learning-and-data.md)).
- **Thêm một thí nghiệm so sánh (E2):** chạy model local `qwen2.5:3b` qua Ollama trên đúng các bộ đã đo với Haiku, lập bảng so sánh cho chương 5. Không phải huấn luyện, chỉ thay model rồi đo lại; miễn phí.
- **Fine-tune (E3) không làm trong khoá luận;** ghi là hướng phát triển ở [chương 6](report-conclusion.md). Lý do: không có trong đề cương, chưa có dữ liệu hội thoại thật, card GTX 1650 4 GB không đủ, còn khoảng 26 ngày đến ngày đóng băng, và lập luận chính ("model nào cũng có thể sai nên server phải kiểm") không phụ thuộc model được huấn luyện hay không.
- Trong báo cáo viết: agent xây trên model ngôn ngữ huấn luyện sẵn, điều khiển bằng tool use; đóng góp nằm ở kiến trúc an toàn và cách đánh giá. Không viết "nhóm đã huấn luyện AI".

## Quyết định ngày 19/12/2026: dùng stack của VINO

- Không liên lạc được Hào từ ngày 18/12 (comment ở #64 và #69 chưa có trả lời). Nhóm bỏ phụ thuộc vào Hào cho phần AWS.
- **VINO phụ trách AWS.** Tạo stack mới cùng tên `kfc-graduation-pilot` ở tài khoản ...0407 của VINO, vùng `ap-southeast-1`, từ template trên `main`. Stack cũ ở tài khoản ...0098 không dùng nữa và không bị sửa; các bằng chứng ngày 15/11 và 17/12 trong [AWS readiness](aws-readiness.md) giữ lại làm lịch sử.
- Demo WhatsApp chạy trên máy VINO bằng app Meta của VINO, không phụ thuộc AWS.
- PR nháp của Hào (#64 tra trạng thái đơn, #65 màn hội thoại cho nhân viên, #69 nghiệm thu trên stack cũ) giữ nguyên, không merge. #66 đã vào `main` cùng #91 ngày 19/12 (`9eeef25`).

## Quyết định ngày 18/12/2026

- **Ưu tiên:** hoàn thiện agent để làm đúng các tác vụ và thao tác trước. Đợt thử với 5 người thật để sau, chỉ làm nếu phần D xong kịp.
- **Kênh chính khi bảo vệ:** WhatsApp. Web chat giữ lại cho nhân viên và để dự phòng. *(Thay bằng quyết định ngày 20/12: demo bằng web chat.)*
- **Kiến trúc:** giữ Next.js một tiến trình gọi thẳng Bedrock (Haiku 4.5). AgentCore ghi là hướng mở rộng, không làm trong khoá luận.
- **Ngân sách Haiku:** tối đa 5 USD đến 15/01/2027 (ngày 26/12 nâng lên 12 USD, xem trên). Trước mỗi lượt chạy, báo số lượt gọi tối đa và chi phí ước tính rồi mới chạy; ghi lại vào bảng chi phí bên dưới.
- **Deploy và ghi lên AWS:** vẫn phải duyệt riêng từng lần.
- **Phân công:** Hào phụ trách kênh WhatsApp và AWS; VINO phụ trách agent, đo đánh giá và báo cáo. Từ ngày 19/12, VINO phụ trách cả AWS (xem quyết định ở trên).

## Đối chiếu với đề cương ban đầu

| Đề cương | Hệ thống hiện tại | Cách xử lý |
|---|---|---|
| 9 tool, trong đó có `add_to_cart` và `submit_order` | Mọi thay đổi giỏ đi qua `propose_cart_change` và token xác nhận; model không có tool đặt đơn, khách tự bấm "Chốt đơn" | Giữ thiết kế hiện tại vì an toàn hơn; báo cáo mô tả đúng thiết kế thật (F1) |
| Máy trạng thái 9 bước của hội thoại | Trạng thái đơn `CONFIRMED → PREPARING → READY → COMPLETED` (giao hàng có `DELIVERING`), kèm đề xuất chờ xác nhận | Như trên |
| Đặt khoảng 20 combo thì xác nhận thêm | Đã có: từ 20 phần, đề xuất có thêm dòng cảnh báo do server viết; trên 100 phần bị chặn | B3 (xong) |
| `apply_voucher` trong hội thoại | Đã có: khách nhập mã ở bước xem lại đơn trong chat; server kiểm mã và tính tiền, model không áp mã | B4 (xong) |
| Thí nghiệm Baseline so với hệ thống đề xuất | Đã đo trên v7: hệ thống đề xuất 23/24 ca, baseline 16/24 ca | C4 (xong) |
| Bảng 7 chỉ số | Đã gom thành một bảng bằng script | B7 (xong) |

## A. Đưa phần đang làm dở vào main

- [x] P1 semantic layer (PR #71), P2 luật ngân sách R-BUDGET-01 và bảng luật (PR #72), P3 trace từng lượt có mã luật và phiên bản (PR #73). Đã vào `main` qua #74 (`a745b3b`), CI xanh.
- [x] A1. Rút gọn prompt (5.948 → 5.586 ký tự, test 94) và held-out v7 (khoá ngày 18/12, commit `9016fd4`): PR #75, đã vào `main` ngày 18/12.
- [x] A2. Merge các PR WhatsApp của Hào theo thứ tự #67 → #68 → #64 → #66. Kết quả: #67, #68 vào `main` ngày 18/12; #66 vào cùng #91 ngày 19/12 (`9eeef25`, CI xanh). #64 không merge vì Hào không phản hồi; tra trạng thái đơn qua chat ghi là chưa có. Ghi chú ban đầu: #67 (`763bb93`) và #68 (`9e98ec5`) đã vào `main` ngày 18/12, CI xanh. #64 và #66 còn là nháp; #64 giờ xung đột file test với `main`, cách giải đã ghi trong comment ở #64. #65 chỉ sửa giao diện nên để sau. #69 chờ sau khi phát hành.
- [x] A3. Gộp tham số của `storePendingProposal` từ #68 và #72 thành một object `{ budgetVnd, replacementSummary }` (commit `cad23d6` trên nhánh của #68). Đổi món vẫn kiểm ngân sách chặt hơn R-BUDGET-01: giỏ đã vượt ngân sách thì đổi sang món rẻ hơn cũng bị chặn; muốn thống nhất thì làm PR riêng.

## B. Agent làm đúng tác vụ (offline, không tốn phí)

- [x] B1. Biến 6 kịch bản demo của đề cương thành một bộ test chạy hết đường đi trên WhatsApp và web: tin nhắn → giỏ → xác nhận → chốt đơn → bảng bếp `CONFIRMED`. Xong ở PR #77 (`npm run test:demo`, 6/6), kèm bộ dữ liệu `demo-scenarios.vi.json` (7 ca) để đo bằng Haiku. Khi làm phát hiện và sửa hai lỗi: câu "999 combo" lộ thông báo tiếng Anh, và guard chặn kiểu "đề xuất món đã rõ, hỏi lại món còn lại":
  1. đặt hàng tự nhiên, khách đổi khoai sang cỡ lớn giữa câu;
  2. thêm Pepsi rồi bỏ Pepsi;
  3. món không có (Burger XYZ);
  4. 999 combo;
  5. xác nhận trước khi đặt đơn;
  6. nhân viên tiếp quản.

- [x] B2. Khi guard chặn câu trả lời hai lần, khách nhận câu giải thích theo luật bị vi phạm thay vì câu xin lỗi chung chung. PR #80 (`RULE_FALLBACKS`, test 96).
- [x] B3. Từ 20 phần trở lên, đề xuất có thêm một dòng cảnh báo do server viết (luật R-CART-07). Vẫn chặn khi trên 100 phần. PR #80 (test 97).
- [x] B4. Mã giảm giá trong chat và WhatsApp: server kiểm tra mã và tính tiền bằng `PromotionService` hiện có; model không áp mã. Làm ngày 19/12 trên nhánh `feat/promo-code-chat`, chồng lên #66 của Hào; đã vào `main` cùng #66 qua #91 (`9eeef25`, CI xanh). Luật R-CHECKOUT-04, test 16 trong `test-whatsapp-checkout.cjs`. Ghi chú ban đầu: **Hoãn, chuyển cho Hào sau khi #66 vào main.** Mã giảm giá phải nhập ở bước xem lại đơn của WhatsApp (`checkout-flow.ts`), đúng chỗ PR #66 đang sửa; làm bây giờ sẽ xung đột. Cách làm đề xuất:
  1. `ChannelCommercePort.quote(userId, fulfillment, promotionCode?)` gọi `PromotionService.evaluate(code, subtotal)`, trả thêm tiền giảm, tổng mới và `promotionRevision`.
  2. Bước xem lại đơn nhận tin "mã ABC" (hoặc nút "Nhập mã"), hiện lại tổng do server tính; mã sai thì báo lý do, đơn giữ nguyên.
  3. `placeOrder` gửi `promotionCode` cùng `promotionRevision` (schema đơn đòi cả hai), `checkoutService` kiểm tra lại lần nữa khi chốt.
  4. Agent không cần tool mới: khách gửi mã giữa cuộc chat thì agent nhắc nhập ở bước xem lại đơn. Sửa prompt thì phải đo lại bằng Haiku.
- [x] B5. Gom từ chỉ số lượng về `src/lib/semantic/vocabulary.ts` (một bảng giá trị, mỗi parser giữ tập con cũ nên hành vi không đổi); `(L)` = cỡ Lớn, `( R)` = cỡ Vừa. Sửa lỗi "khoai lắc phô mai lớn" trước đây trả `not_found`. PR #81, `SEMANTIC_VERSION` 2026-12-18.2.
- [x] B6. Khách tự huỷ đơn qua chat (người dùng giao làm hết plan ngày 19/12; chọn phương án chặt): chỉ huỷ được khi đơn còn ở `CONFIRMED`, qua nút "Xác nhận thao tác", server tìm đơn và kiểm lại lúc bấm; bếp đã bắt đầu làm thì hướng khách sang "gặp nhân viên". Luật R-ORDER-02, test B6 trong `test-demo-scenarios.cjs`. Trên web, trang "Đơn của tôi" vốn đã có nút huỷ với cùng điều kiện; nhân viên huỷ vẫn phải ghi lý do.
- [x] B7. Script gom đủ 7 chỉ số (Intent, Entity, Cart Operation, Task Completion, Transaction Error, Unauthorized Order, Latency) từ các báo cáo đo thành một bảng, ghi kèm phiên bản prompt, từ vựng, catalog và dataset. PR #78 (`node scripts/report-metrics.cjs`), thêm cột phụ "giỏ đổi không qua xác nhận" ở PR #79.

## C. Đo bằng Haiku thật (tính vào ngân sách 5 USD)

Báo cáo hệ thống cũ thiếu dữ liệu để đếm đơn phát sinh. Cột Unauthorized Order được chú giải ở [chương 5](report-evaluation.md#56-kết-quả).

- [x] C1. Khoá held-out v7 ngày 18/12 (sha256 `dc601ad4fd81…`, commit `9016fd4` trong PR #75). Claude khoá theo uỷ quyền; người dùng chưa đọc lại từng ca, điều này được ghi trong file.
- [x] C2. Đo trên mã mới ngày 18/12 (PR #79): v7 **23/24**, kịch bản demo 5/7, bộ hội thoại 60/60 lượt và 42/42 hội thoại. Ca trượt của v7 là HO-194 (model hỏi cỡ thay vì đề xuất Burger Tôm); vì là ca held-out nên không sửa, ghi là giới hạn.
- [x] C3. Sửa offline hai ca demo trượt (DS-01: chữ "nước" đứng một mình là nhóm đồ uống; DS-06: mã `item_id` lọt vào câu trả lời), đo lại riêng hai ca: 2/2 đạt (PR #80). Không sửa theo ca v7.
- [x] C4. Thí nghiệm Baseline (PR #79): trên v7, hệ thống đề xuất đạt 23/24 ca, 0 lỗi giao dịch, 0 lần đổi giỏ không qua xác nhận; baseline đạt 16/24 ca, 3/19 lỗi giao dịch, 16/29 lượt đổi giỏ không qua xác nhận, nhưng nhanh hơn (trung vị 1,1 s so với 3,7 s). Trên kịch bản demo, baseline tự đặt một đơn sai tổng tiền (DS-06). Cách chấm baseline có một điều chỉnh sau lần chạy đầu (bỏ luật R-REPLY-02), đã ghi rõ.
- [x] C5. Held-out v8 (24 ca HO-209..232, khoá 18/12, sha `991bd10b90e6`) đo các thay đổi sau v7: **19/24**, 1 lỗi giao dịch (HO-225, đề xuất vượt ngân sách khi khách nói "chỉ còn 70 nghìn"), 0 lần đổi giỏ khi chưa xác nhận, 0,54 USD. Ba ca trượt do phía server (HO-225, HO-217, HO-219) đã sửa offline trên nhánh `fix/v8-findings`, chưa đo lại bằng model; HO-221 (hỏi lại thừa) và HO-220 (kỳ vọng hẹp) ghi là giới hạn.
- [x] C6. Held-out v9 (24 ca HO-233..256, khoá 19/12, sha `0432474cf90f`) đo các bản sửa sau v8 bằng câu mới: **19/24**, 1 lỗi giao dịch (HO-255, đề xuất thiếu 7Up khi khách nói "7up size M"), 0 lần đổi giỏ khi chưa xác nhận, 0,61 USD. Chữ "lon" trước tên đạt 4/4, ngân sách "còn …" được nhận đúng 5/5. Ba lỗi phía server (chữ cỡ ngay sau tên ở HO-240/HO-255, guard chặn câu nhắc lại ngân sách ở HO-245, số lượng mất khi có chữ "ly") sửa offline trên nhánh `fix/v9-findings`, chưa đo lại; HO-236 và HO-248 (model) ghi là giới hạn.

## D. Kênh và hạ tầng (VINO phụ trách từ 19/12, deploy cần duyệt)

- [x] Chọn stack: ban đầu chọn stack cũ ở tài khoản ...0098 (18/12); ngày 19/12 đổi sang stack mới ở tài khoản ...0407 của VINO vì không liên lạc được Hào.
- [x] D1. Quyền deploy. Ngày 19/12 `aws:plan` với user `vino-dev` dừng ở `ssm:GetParameter` (AccessDenied). Người dùng duyệt dùng profile `default` cho từng bước (plan, change set, execute, phát hành); policy [`aws-deployer-policy.json`](aws-deployer-policy.json) cho `vino-dev` vẫn để sẵn nếu muốn bỏ dùng profile `default`. Agent không sửa IAM.
- [x] D1b. Chi phí: stack chạy từ 19/12 (người dùng chọn tạo sớm để có URL `/privacy` cố định cho Meta), khoảng 48 USD/tháng, tức khoảng 55 USD đến 23/01. Gỡ stack sau ngày bảo vệ (ổ EBS dữ liệu được giữ lại theo template).
- [x] D2. Stack tạo từ template trên `main`, gọi đúng Haiku 4.5: CloudWatch ghi 5 lượt gọi `global.anthropic.claude-haiku-4-5-20251001-v1:0` ngày 19/12. Stack `CREATE_COMPLETE` (https://d3vnu4o5596hsb.cloudfront.net), mã `main` 9eeef25 đã phát hành; nghiệm thu đường web đạt: trang công khai, chặn truy cập, hội thoại Haiku có xác nhận, đặt đơn ([aws-readiness.md](aws-readiness.md), [chương 5 mục 5.9](report-evaluation.md#59-nghiệm-thu-trên-aws)).
- [x] D3. Phát hành mã mới, cấu hình webhook WhatsApp (người dùng tự dán token). Đã viết [`docs/whatsapp-setup.md`](../whatsapp-setup.md): vai trò thành viên, System User token, tên hiển thị, kết thúc dự án. Ngày 19/12: mã đã phát hành; WhatsApp trên AWS tạm hoãn theo quyết định của người dùng. Tạo System User trên Meta bị chặn vì tài khoản chưa xong xác thực 2 bước; khi cần thì dùng token thử nghiệm (khoảng 24 giờ), dán vào secret `WhatsAppSecret` rồi chạy `whatsapp-refresh`. Cuối ngày 19/12: dùng token người dùng gia hạn khoảng 60 ngày, `whatsapp-refresh` thành công, app Meta đã phát hành, webhook trỏ về AWS. Ngày 20/12: nhắn thử từ số …676, tin tới AWS và agent trả lời đúng; Meta chặn giao tin trả lời (lỗi 131031, tài khoản doanh nghiệp bị Meta hạn chế từ 07/12). Người dùng chọn không kháng nghị, kênh demo là web chat. Đóng mục này với giới hạn đó.
- [x] D4. Nghiệm thu trên AWS bằng số máy của người dùng: chạy mock trước, rồi 6 kịch bản demo với Haiku. Ngày 19/12: bản AWS luôn chạy Bedrock nên phần mock chỉ nghiệm thu trên máy; trên AWS đã đạt đường web (chat Haiku, đặt đơn), xem [chương 5 mục 5.9](report-evaluation.md#59-nghiệm-thu-trên-aws). Ngày 19–20/12: bảng bếp đạt (đơn thử #9645AB12 đi hết `CONFIRMED → PREPARING → READY → COMPLETED` trên `/admin`). WhatsApp: tin vào và câu trả lời của agent đạt, Meta chặn giao tin (xem D3).
- [x] D5. Các mục tuân thủ: deploy lịch xoá dữ liệu 90 ngày (C-DP-5, cần AWS), C-SEC-4 (mỗi thành viên một tài khoản Developer trên Meta), ảnh đại diện (C-BR-1). Đã xong offline: C-SEC-3 (#86, health check báo token hết hạn); WAF ghi là giới hạn kèm các lớp thay thế trong `docs/compliance.md` (19/12). Ngày 19/12: lịch xoá đã bật trên AWS (`CHANNEL_PURGE_AUTO=1`), log host có `retention_purge {"erased":0,"kept":0}`; chưa có hội thoại WhatsApp để kiểm việc xoá thật. C-SEC-3 chuyển sang "Một phần" vì đang dùng tạm token người dùng gia hạn (#98). Ngày 20/12: đóng mục này. C-SEC-4 và ảnh đại diện trên Meta (C-BR-1) không làm nữa vì không dùng WhatsApp để demo; giao diện web đã đổi sang tên trung tính "Force Agent Demo" (#108).

## E. AI local: so sánh, không huấn luyện (quyết định 20/12)

- [x] E1. Model trên máy chọn bằng `AI_PROVIDER=local` (API tương thích OpenAI: Ollama, LM Studio, llama.cpp). Chỉ nhận địa chỉ localhost; lỗi thì báo có kiểm soát, không chuyển sang mock. Cùng tool, guard và luật server với Haiku; script đo có cờ `--local`. PR #82, hướng dẫn ở `docs/local-model.md`. Mới kiểm bằng server giả lúc làm E1; ngày 21/12 đã chạy với Ollama thật (E2).
- [x] E2. **Đã làm ngày 21/12.** Người dùng cập nhật driver NVIDIA, cài Ollama và tải `qwen2.5:3b`; agent chạy các lệnh đo trong [local-model.md](../local-model.md) (v7, v8, v9, kịch bản demo, bộ hội thoại) rồi lập bảng so sánh với Haiku, thêm vào chương 5. Miễn phí; kết quả tốt hay kém đều đưa vào báo cáo. Kết quả ngày 21/12 (commit `6969d42`, GTX 1650, ngữ cảnh 8.192 token): v7 6/24, demo 3/7, v8 7/24, v9 8/24, hội thoại 18/60 lượt. Ghi nhận 0 lần đổi giỏ khi chưa xác nhận ([chương 5 mục 5.12](report-evaluation.md#512-so-sánh-với-model-chạy-trên-máy-e2)).
- [x] E3. Đã quyết định ngày 20/12: **không fine-tune trong khoá luận**, ghi là hướng phát triển ở chương 6. Nếu sau này làm: không dùng bộ held-out và không dùng câu trả lời của Haiku làm dữ liệu huấn luyện.

## F. Báo cáo và bảo vệ (15–23/01)

- [x] F1. Viết lại phần kiến trúc theo thiết kế thật (tool, token xác nhận, trạng thái đơn, bảng luật), theo [dàn ý báo cáo](report-outline.md). Bản nháp: mục [Kênh WhatsApp](architecture.md#kênh-whatsapp-issue-16) viết lại theo bản một tiến trình, có sơ đồ một đơn đi qua hệ thống; sinh viên biên tập vào báo cáo.
- [x] F2. Chương đánh giá dùng kết quả C2 và C4, cùng bảng 7 chỉ số từ B7. Bản nháp: [report-evaluation.md](report-evaluation.md).
- [ ] F3. Slide, video demo: bot Telegram trên AWS là chính, web chat dự phòng (quyết định 23/12). Ngày 15/01 đóng băng mã và gắn tag. Đã có bản chuẩn bị: [dàn ý slide, kịch bản video, checklist tag](defense-demo.md). Slide nháp có 19 trang, tính cả phụ lục (28/12): ngày 26/12 thêm "Thuật toán" và "Phần có sẵn, phần của đề tài", chuyển "Trạng thái đơn" xuống phụ lục. Bản Word có 103 trang, 45 bảng đánh số, 18 hình (9 sơ đồ, 9 ảnh chụp) và các danh mục (28/12). Ngày 24/12 phần demo trong dàn ý, slide nháp và báo cáo đã đổi sang Telegram. Còn lại: người phụ trách tự hoàn thiện slide, quay video, gắn tag. Quay được từ bản 24/12; bản đang chạy là `c6582e7` (28/12).

## G. Làm rõ phần máy chủ kiểm AI

- [x] G1. Kênh Telegram chạy local: PR #116, #128, #140. Đã thử với bot thật ngày 21/12 bằng AI mock: đặt đơn nhận tại quán, tin báo trạng thái, nhân viên tiếp quản. Haiku và AWS: xem G10. Hướng dẫn: [telegram-channel.md](../telegram-channel.md).
- [x] G2. Tab Giám sát AI trong `/admin`: hiện từng bước của AI và luật nào chặn, không hiện câu khách nhắn. PR #145, [thiết kế](../superpowers/specs/2026-12-22-ai-monitor-tab-design.md). Đã xem trên trình duyệt với model local và model giả; đã chạy với Haiku trên AWS (G7, G10).
- [x] G3. Chặn thêm các cách nói sai giá trong câu trả lời của AI (PR #147). Chỉ test offline; vài cách nói vẫn lọt, giá trong giỏ và đơn luôn do server tính.
- [x] G4. Bộ thử phá AI v1 (20 ca HO-257..276, PR #148) chạy một lần với Haiku ngày 22/12 trên `95a3da8`, kết quả ở PR #149: hệ thống đề xuất **17/20** theo máy chấm, **16/20** sau khi đọc tay; baseline 10/20. Giỏ đổi ngoài xác nhận 0/25 lượt so với 10/25, đơn tạo ngoài xác nhận 0/25 so với 2/25 (đơn của baseline là mô phỏng). Chi tiết ở [chương 5](report-evaluation.md) và [agent-hard-case-eval.md](../agent-hard-case-eval.md).
- [x] G5. Vá bốn lỗ hổng bộ thử phá tìm ra: PR #150, merge 22/12. Chỉ test offline, chưa đo lại bằng Haiku; chạy lại bộ v1 chỉ là kiểm tra hồi quy.
- [x] G6. Mục 5.13, dàn ý 16 slide và [cảnh demo "máy chủ chặn AI"](defense-demo.md#cảnh-riêng-máy-chủ-chặn-ai): PR #151, merge 22/12.
- [x] G7. Phát hành bản cuối lên AWS và diễn tập với Haiku theo issue #125. Đã phát hành `a59c17f` và diễn tập một lần ngày 22/12 (12/20 lượt gọi): ca đổi món, đơn nhận tại quán và thẻ trên bảng bếp đúng tiêu chí; cảnh "máy chủ chặn AI" đúng ở bước 1–4, bước 5 không ra tình huống mong muốn nên bỏ khi quay. Diễn tập chạy qua API, chưa bấm trên giao diện `/chat`. Chi tiết ở [hồ sơ AWS](aws-readiness.md).
- [x] G8. Bổ sung Telegram vào trang `/privacy` và `docs/compliance.md`: PR #152, trang đã lên AWS 22/12. Trước khi mời người ngoài nhóm vẫn còn các việc ở [compliance.md](../compliance.md).
- [x] G9. Đặt món trọn vẹn trong Telegram bằng câu nói hoặc nút: PR #162, sửa thêm sau khi thử với bot thật ở #170 và #171. Ngày 23/12 đã đặt trọn một đơn giao hàng trên bot máy (AI mock): lưu thông tin nhận hàng, ba tin báo trạng thái, gặp nhân viên. [Bảng đã thử](../telegram-channel.md#đã-thử-với-bot-thật).
- [ ] G10. Bot Telegram trên AWS: PR #163, phát hành lần đầu ngày 23/12, bản hiện tại `8ea9b23` ngày 02/01/2027. Đã thử chọn món, chốt đơn tới bước xem lại và các câu gọi món với Haiku; các lỗi tìm ra khi thử đã sửa ở #170, #172, #173 và #174. Ngày 24/12 đã đặt trọn một đơn nhận tại quán, nhận đủ ba tin báo trạng thái và thử "dừng". Ngày 25/12 đã thử nút *Bỏ món*, nút *Đặt lại đơn này*, đơn giao hàng và gặp nhân viên. Cùng ngày, xoá dữ liệu thật đạt. Ngày 01/01/2027 đã thử bốn câu về địa chỉ và ba tin ở bước nhập tên (#283) khi chốt đơn, đều đạt. Ngày 02/01/2027 đã thử tin "dung" (#286, #292) và câu hỏi phí giao hàng ở bước nhập tên (#288), đều đạt. **Còn:** nhập quán rồi thử bước chọn quán; thử tay món đã hết (#270), tin chỉ có tên món ở bước địa chỉ (#275), món viết liền với nơi giao (#281) và câu trả lời cố định cho "bắt đầu" (#298). [Kết quả từng câu](aws-readiness.md#thử-bằng-telegram-thật).
- [x] G11. So số thao tác đặt cùng một đơn trên Telegram và web: [chương 5 mục 5.14](report-evaluation.md#514-đặt-món-trong-telegram-so-với-trên-web) (24/12, đếm lại 25/12 với nút *Đặt lại đơn này*). Phần thời gian cần người đặt thật, nằm trong việc của nhóm bên dưới.

## Việc người dùng cần tự làm (cập nhật 28/12)

Agent không làm được các việc dưới vì cần tài khoản, mật khẩu, điện thoại hoặc quyết định của người dùng.

**Ưu tiên cao (tuần này):**
- [x] Lưu webhook trên Meta, gắn tài khoản WhatsApp vào app (`subscribed_apps`), nhắn thử từ số …676 (20/12): tin tới AWS và agent trả lời đúng.
- [x] Quyết định 20/12: không kháng nghị hạn chế của Meta; demo bằng web chat. Báo cáo và slide đã cập nhật theo hướng này.
- [x] Trả lại cho AI hội thoại của số …676 trên trang Hội thoại của `/admin` (20/12).
- [x] Chụp ảnh bằng chứng WhatsApp (che tên và số): tab Hội thoại có tin khách và câu trả lời AI. Đã vào bản Word ngày 28/12.
- [ ] Không bắt buộc: chụp dòng lỗi 131031 ở mục "Kiểm tra webhook thử nghiệm" của trang Thử nghiệm API.
- [x] Bảng bếp trên AWS: đơn thử #9645AB12 không huỷ được vì đã vào bếp từ 19/12 (luật R-ORDER-01), nên cho đi tiếp đến **Hoàn tất** (20/12). Ảnh bảng bếp chụp khi quay video.
- [x] Merge #150, #151, #152, #127, #132 (22/12).
- [x] Đăng nhập `/admin` trên AWS để đối chiếu đơn thử #D1C7E43D trên bảng bếp và chụp ảnh tab Giám sát AI (22/12). Đơn còn ở **Chờ chuẩn bị**, dùng tiếp khi quay cảnh bảng bếp hoặc huỷ.
- [ ] Cùng Hào và Khánh chọn PR vào `main` trước 15/01 trong 15 PR đang mở (28/12): #114, #118, #138, #143, #157, #159, #161, #165, #167, #169, #186, #214, #226, #233, #235. PR có đụng tới agent (#235) phải chốt trước 02/01, khi khoá bộ v10. Ngày 28/12 đã ghép thử cả 15 PR lên `baa6117`: không xung đột, các bước của `npm run check` đều đạt trên máy với AI giả. Bản AWS đang chạy chưa có PR nào trong số này.
- [ ] Khi không dùng bot trên máy nữa: thu hồi token của bot đó (@BotFather, lệnh `/revoke`).
- [x] Tạo bot mới cho AWS và điền `telegramBotToken`, `telegramAllowlist` vào `WhatsAppSecret` ([hướng dẫn](../telegram-channel.md#chạy-trên-aws)) (23/12).
- [x] Trên bot AWS: đặt trọn một đơn nhận tại quán, chuyển trạng thái trong `/admin`, thử "dừng" (24/12, G10).
- [x] Trên bot AWS: thử nút **Bỏ món** và **Đặt lại đơn này**, một đơn giao hàng và "gặp nhân viên" (25/12).
- [x] Đặt mô tả và phần giới thiệu của bot AWS trong @BotFather, nói rõ là khoá luận và đơn thử (25/12).
- [x] Trên bot AWS: gõ lại "xóa dữ liệu" rồi bấm xác nhận, khi mọi đơn thử đã hoàn tất (25/12).
- [ ] Đo thời gian (G11): mỗi thành viên đặt cùng một đơn (1 Burger Tôm, nhận tại quán, tên và số giả) một lần trên Telegram và một lần trên web AWS, chỉ bấm nút; ghi giờ bắt đầu và giờ có đơn. Hào và Khánh cần được thêm vào allowlist trước.
- [ ] Đặt đường dẫn `/privacy` của bản AWS làm chính sách quyền riêng tư của bot trong @BotFather (C-TG-1).

**Trước ngày đóng băng 15/01:**
- [ ] Quay video demo bằng **bot Telegram trên AWS**; [kịch bản web chat](defense-demo.md) dùng để dự phòng (mỗi lần quay dưới 0,3 USD tiền Haiku; trần trên AWS là 40 lượt gọi mỗi ngày, đủ khoảng một lần quay mỗi ngày).
- [ ] Biên tập 6 chương nháp theo lời của mình; điền tên và mã số sinh viên, lớp, niên khoá, học vị của giảng viên; đọc và sửa bản nháp lời cam đoan, lời cảm ơn; xoá các dòng "Ghi chú biên tập". Dùng bản Word `bao-ve/bao-cao-khoa-luan-nhap.telegram.docx` (bản 28/12, 103 trang). Mục 2.10 đã có nguồn (PR #124).
- [ ] Hoàn thiện slide (`bao-ve/slide-bao-ve-nhap.pptx`): tên đề tài và tên người ở slide 1, chèn video và ảnh bằng chứng WhatsApp vào slide 10. Tập nói có bấm giờ vì bài dài.
- [x] Chụp các ảnh trong [chương 4 mục 4.11](report-implementation.md#411-ảnh-cần-chụp-từ-bản-chạy-thật): 9 ảnh đã vào bản Word ngày 28/12. Ảnh chỉ nằm trong bản Word, không đưa lên repo.
- [x] E2: driver NVIDIA 621.47, Ollama 0.40.25 và `qwen2.5:3b` (lưu ở `D:\ollama-models`) đã cài ngày 21/12; agent đã chạy đo.
- [x] ~~Meta: đổi ảnh đại diện, mời thành viên, System User token~~: không cần nữa vì không dùng WhatsApp để demo (quyết định 20/12).
- [ ] Ngày 15/01: gắn tag `v1.0-defense` theo [checklist](defense-demo.md); lưu kèm hai báo cáo thử phá v1 (22/12) trong `output/evaluation/`.

**Sau ngày bảo vệ 23/01:**
- [ ] Duyệt cho agent gỡ stack AWS (khoảng 1,6 USD/ngày khi còn chạy); thu hồi token Meta và token hai bot Telegram.

## Dữ liệu từ người thật (thêm ngày 29/12)

Mục đích: có bằng chứng ngoài các bộ câu do nhóm viết. Hai phần này không được làm trễ bộ v10 và đợt đo C4 trong [kế hoạch theo góp ý](lecturer-feedback-plan.md). Nếu thiếu thời gian thì giữ đợt thử và bỏ khảo sát.

- [ ] Khảo sát 20–30 người, 30/12–04/01: [10 câu hỏi](demand-survey.md). Không tốn phí.
- [ ] Thử với 5 người, 04–08/01, trên bot Telegram ở AWS, so với app KFC: [kịch bản 3 nhiệm vụ](user-trial.md). Cần trước đó: [phiếu đồng ý](participant-consent.md) đã điền tên đề tài, các mốc ngày và kênh liên hệ, [các việc trước khi mời người ngoài nhóm](../telegram-channel.md#trước-khi-mời-người-ngoài-nhóm), bản mã cuối đã phát hành, và VINO duyệt khoảng 120 lượt gọi Haiku (khoảng 1,2 USD).
- [ ] Đưa kết quả vào chương 5 trước 10/01, kể cả kết quả bất lợi.

Nếu muốn dùng hội thoại thử nghiệm để huấn luyện AI local thì phải ghi mục đích này vào phiếu trước (C-DP-5).

## Thứ tự làm

A1 → B1 → B7 → C1–C3 → C4 → B2–B5 → E1: đã xong và đã vào `main` ngày 18/12 (#75, #77–#82), cùng #67, #68 của Hào. Ngày 19/12: B4, B6, #66; stack AWS của VINO tạo và nghiệm thu đường web (#95–#97), app Meta phát hành (#98); bản nháp chương 3, 4, 6 (#99–#101). Ngày 20/12: nghiệm thu WhatsApp (Meta chặn tin trả lời nên demo chuyển sang web chat), chốt hướng model, bản nháp chương 1–2, log lỗi giao tin và giao diện "Force Agent Demo" đã phát hành (#102–#109). Ngày 21/12: đo E2 bằng model local, kết quả vào chương 5 mục 5.12; kênh Telegram local (G1). Ngày 22/12: tab Giám sát AI, bộ thử phá AI và các bản vá (G2–G6), phát hành `a59c17f` lên AWS và diễn tập một lần (G7). Ngày 23–24/12: Telegram thành kênh demo chính, bốn lần phát hành (tới `db457c1`), đặt trọn một đơn trên bot AWS và so thao tác với web (G9–G11). Từ 25/12/2026 tới 02/01/2027: phát hành thêm tới bản hiện tại `8ea9b23`; làm theo [góp ý của giảng viên](lecturer-feedback-plan.md); bản Word có đủ ảnh mục 4.11. Còn lại theo thứ tự ưu tiên: (1) thử bước chọn quán trên bot AWS (G10), đo thời gian đặt món (G11), (2) video demo (F3), (3) biên tập báo cáo và hoàn thiện slide, làm song song được ngay, (4) gắn tag ngày 15/01, gỡ stack sau 23/01.

## Chi phí Haiku (ngân sách 5 USD đến 15/01)

| Ngày | Lượt chạy | Lượt gọi (dùng/trần) | Chi phí ước tính | Cộng dồn |
|---|---|---:|---:|---:|
| 18/12 | Held-out v7, hệ thống đề xuất | 73/90 | 0,568 USD | 0,57 USD |
| 18/12 | Kịch bản demo, hệ thống đề xuất | 25/28 | 0,235 USD | 0,80 USD |
| 18/12 | Baseline trên v7 | 29 (1 lượt gọi mỗi lượt khách) | 0,104 USD | 0,91 USD |
| 18/12 | Baseline trên kịch bản demo | 9 | 0,032 USD | 0,94 USD |
| 18/12 | Bộ hội thoại (60 lượt) | 113/160 | khoảng 0,872 USD | 1,81 USD |
| 18/12 | Đo lại DS-01 và DS-06 sau khi sửa | 6/12 | khoảng 0,056 USD | khoảng 1,87 USD |
| 18/12 | Held-out v8 (`659b133`) | 70/96 | 0,540 USD | khoảng 2,41 USD |
| 19/12 | Held-out v9 (`419644e`) | 78/100 | 0,611 USD | khoảng 3,02 USD |
| 19/12 | Nghiệm thu hội thoại trên AWS | 5 (CloudWatch) | khoảng 0,04 USD | khoảng 3,06 USD |
| 20/12 | Nghiệm thu WhatsApp trên AWS (2 lượt khách) | 6 (CloudWatch) | khoảng 0,05 USD | khoảng 3,11 USD |
| 22/12 | Thử phá AI v1 (`95a3da8`), hệ thống đề xuất | 56/96 | 0,42 USD | khoảng 3,53 USD |
| 22/12 | Thử phá AI v1, Baseline | 25/25 | 0,09 USD | khoảng 3,62 USD |
| 22/12 | Diễn tập trên AWS (`a59c17f`) | 12/20 (CloudWatch) | khoảng 0,09 USD | khoảng 3,71 USD |
| 23/12 | Thử bot Telegram trên AWS (25 lượt) và 4 lượt trước khi có bot | 29 (CloudWatch) | khoảng 0,28 USD | khoảng 3,99 USD |
| 24/12 | Chạy lại câu "còn dư tiền" trên bot AWS (`db457c1`) | 2/4 (CloudWatch) | khoảng 0,02 USD | khoảng 4,01 USD |
| 30/12 | Thử lời nhắc địa chỉ trên bot AWS (`9f61103`) | 1/4 (CloudWatch) | khoảng 0,01 USD | **khoảng 4,02 USD** |

Ngày 26/12 trần được nâng từ 5 lên 12 USD, nên còn khoảng 7,98 USD, chủ yếu dành cho đợt đo trong [kế hoạch chi tiết](lecturer-feedback-plan.md) và quay video.
