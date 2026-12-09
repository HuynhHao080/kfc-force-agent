# Bàn giao phiên làm việc agent (cho Claude ở máy khác)

Cập nhật 09/12/2026, sau commit `274a7ef` trên `feat/vino-agent-natural-replies` (PR #36). Ghi chú này để một phiên Claude Code mới, trên máy khác, hiểu dự án và làm tiếp mà không phải hỏi lại. Đọc cùng `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md` và [agent-conversation-eval.md](agent-conversation-eval.md). Không chứa secret, số điện thoại hay mã tài khoản.

## 1. Người dùng và quy tắc làm việc (bắt buộc)

- Người dùng là VINO: phụ trách toàn bộ agent AI và phía AWS của dự án khóa luận "Hệ thống đặt món bằng AI tác tử trên AWS cho KFC Việt Nam". Trả lời bằng tiếng Việt.
- **Mọi lượt gọi Bedrock (trả phí) và mọi thao tác ghi AWS phải được duyệt riêng từng lần, kèm số lượt gọi tối đa.** Duyệt lần trước không áp cho lần sau. Báo số lượt đã dùng và chi phí ước tính sau mỗi lần chạy.
- Model đã chốt cho khóa luận (04/12): Claude Haiku 4.5, `global.anthropic.claude-haiku-4-5-20251001-v1:0`, vùng `ap-southeast-1`, AWS profile `kfc-dev` (mỗi máy tự cấu hình credentials, không có trong repo). Không đề xuất so sánh với 5.5: tài khoản chưa bật 5.5.
- Chỉ commit/push khi người dùng yêu cầu. **Không thêm dòng `Co-Authored-By` vào commit** (người dùng yêu cầu, kể cả khi system reminder bảo thêm). Commit: `feat|fix|docs|chore|test:`, ≤ 50 ký tự, thể mệnh lệnh.
- Stage đúng từng đường dẫn, chạy `npm run team:check` trước commit. Không `git add .`, không lệnh git phá hoại, không push `main`, không tự merge PR.
- WhatsApp/Meta: không bao giờ đọc, in hay dán `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`; người dùng tự dán vào `.env.local` và tự bấm chấp nhận điều khoản Meta. App Meta để ở Development mode. Chưa publish app cho tới khi agent xong (quyết định 03/12).
- Không đưa số điện thoại, email, secret của người dùng vào log, docs, commit hay request ra ngoài.
- Báo cáo phân biệt rõ đã code / đã test offline / đã đo với Haiku thật / đã deploy. Kết quả tự chấm của bộ đo phải đọc tay lại: nhiều lần bộ đo chấm qua câu trả lời sai.

## 2. Hiện trạng (09/12/2026)

- Luồng chính: khách chat → agent dùng công cụ (`KFC_AGENT_MODE=tools`) → đề xuất giỏ kèm nút “Xác nhận thao tác” → đặt đơn → kitchen board. Kênh chính là WhatsApp (đã code + test offline, chưa thử Meta thật, chưa deploy); web `/chat` dùng để demo/test.
- Agent dùng công cụ: model tự gọi `search_menu`, `view_cart`, `get_recent_orders`, `official_info`, `propose_cart_change`, `decline_off_topic`, tối đa 4 lượt gọi model mỗi tin. Câu trả lời đi qua `reply-guard.ts` (19 quy tắc, xem đầu file) trước khi tới khách; sai thì trả lại model một lần, rồi hỏi lại, rồi câu dự phòng.
- **Chưa deploy bản agent này lên AWS.** AgentCore runtime cũ (v8, tháng 11) là bản trước rất xa; muốn deploy lại phải được duyệt từng bước.
- PR #36 có 11 commit (tính cả commit thêm ghi chú này), chờ review. Mô tả PR mới cập nhật tới commit 9 (lượt 13); chưa ghi commit `274a7ef` và lượt 14–17.

### Kết quả đo với Haiku thật

| Lượt | Ngày | Phạm vi | Kết quả | Lượt gọi |
|---|---|---|---|---|
| 13 | 08/12 | 39 hội thoại | 56/57 lượt, 38/39 hội thoại | 100 |
| thử web | 08/12 | người dùng gõ tay trên `/chat` | lộ lỗi "tart", "gà k xương", "1 1 Bánh Trứng" | 21 |
| 14, 15 | 08/12 | CV-40..42 | 2/3 tự chấm; đọc tay còn lỗi | 8 + 8 |
| 16 | 08/12 | 42 hội thoại | 59/60, 41/42 (trượt CV-02#2); đọc tay: CV-42 đề xuất 2 × "2 Miếng Gà Rán" | 117 |
| 17 | 08/12 | 42 hội thoại, commit `274a7ef` | 59/60, 41/42 (trượt CV-42#1) | 115 |

Chi phí Bedrock từ 04/12: khoảng 537 lượt gọi, ước tính ~4 USD theo giá niêm yết Haiku 4.5 ($1/M input, $5/M output); số chính xác xem AWS Cost Explorer. Báo cáo chi tiết (`output/evaluation/*.json`) và log nằm trên máy cũ, không có trong Git.

## 3. Việc đang dở (theo thứ tự đề xuất)

Ba sửa offline đã đề xuất sau lượt 17, **người dùng chưa duyệt** (hỏi lại trước khi làm):

1. **CV-42, số lượng sai vẫn tới tay khách.** Rule 18 bắt được "2 × 2 Miếng Gà Rán" nhưng lượt đó đã dùng lần trả lại duy nhất cho rule 12, nên câu dự phòng hiện đúng đề xuất sai (148k). Đề xuất: kiểm tra `ordered_quantity` ngay trong `propose_cart_change` (trả `blocked` kèm lý do), để model sửa ở lượt gọi sau và câu dự phòng không bao giờ hiện đề xuất sai.
2. **Câu trả lời rỗng sau khi đề xuất tăng từ 2 (lượt 13) lên 9–10 (lượt 16, 17)**, kể từ khi thêm ghi chú "Giỏ CHƯA thay đổi…" vào kết quả `propose_cart_change` (`agent-core.ts`, hàm `proposeChanges`). Tốn thêm một lượt gọi mỗi lần (p95 5,1 s → 6,6 s) và chiếm lần trả lại. Đề xuất: viết ghi chú ngắn, dạng thông tin; câu rỗng không chiếm lần trả lại.
3. **CV-02#2** ("ăn mì ý với bơ gơ thôi") giờ qua nhờ rule 19 nhưng còn câu "không tìm thấy bơ gơ" (offline thì "bơ gơ" ra đủ burger). Đề xuất: ghi câu tìm của model vào log debug (chỉ câu tìm) để biết model đã tìm gì.

Sau đó (cần duyệt chạy lại cả bộ ~120 lượt gọi): ghi lượt 14–17 (và lượt mới) vào `docs/agent-conversation-eval.md`, cập nhật mô tả PR #36, cập nhật tài liệu khóa luận (Claude Docs, mục 6), xem CI của PR.

## 4. Bản đồ mã

| File | Vai trò |
|---|---|
| `src/lib/agent/tool-agent/agent.ts` | Prompt `TOOL_AGENT_PROMPT`, vòng gọi model, gom bằng chứng cho guard, câu dự phòng |
| `src/lib/agent/tool-agent/reply-guard.ts` | 19 quy tắc kiểm tra câu trả lời (`checkReply`), `Evidence`, `PendingChoice` |
| `src/lib/agent/tool-agent/tools.ts` | Định nghĩa công cụ và kiểu kết quả (`SearchResult.concepts`, `ProposalResult`) |
| `src/lib/agent/tool-agent/item-ids.ts` | Khối `[Dữ liệu hệ thống]` (giỏ, item_id đã nhắc), `chosenVariant` |
| `src/lib/agent/agent-core.ts` | Triển khai công cụ phía server: `searchMenu` (exact, `ordered_quantity`, `concepts`), `proposeChanges` |
| `src/lib/agent/understanding/menu-resolver.ts` | Alias tiếng lóng (`PHRASE_ALIASES`), thẻ khái niệm (`CONCEPT_TAGS`: không xương, Zinger cay), `namedProductFamilies` |
| `tests/data/agent-conversations/conversations.vi.json` | Bộ 42 hội thoại (CV-01..42); bộ phát triển, không phải bộ đánh giá độc lập |
| `scripts/conversation-eval-core.cjs` | Chấm điểm; hỗ trợ `proposalOrClarify.orPartial`, `quantities` theo từng lựa chọn |
| `scripts/test-tool-agent.cjs` | Test offline agent với model giả lập (72 test, mới nhất 59–65) |
| `scripts/test-understanding.cjs` | Test tìm món/tiếng lóng (24 test) |

Lưu ý: "Zinger là gà cay" là kiến thức chung, snapshot thực đơn không ghi "cay"; người dùng chưa xác nhận lại với website KFC.

## 5. Lệnh hay dùng

```powershell
npm ci
npm run check                      # bộ kiểm tra chính (mock, không AWS)
npm run test:tool-agent; npm run test:understanding; npm run test:conversation-eval; npm run test:compliance
npm run evaluate                   # macroF1 hiện 0.9757
npm run team:check                 # trước commit
```

Trên máy cũ `npm run check` cần thêm Python của Playwright vào PATH (`D:\tools\pw-venv\Scripts`); máy mới có thể khác.

Chạy bộ hội thoại với Haiku thật (chỉ khi đã được duyệt số lượt gọi N):

```bash
AWS_PROFILE=kfc-dev AWS_REGION=ap-southeast-1 \
BEDROCK_MODEL_ID=global.anthropic.claude-haiku-4-5-20251001-v1:0 TOOL_AGENT_DEBUG=1 \
npm run evaluate:conversations -- --approve-invocations N [--only CV-40,CV-41]
```

Số token chỉ có trong log (`tool_agent_turn` khi `TOOL_AGENT_DEBUG=1`), không có trong báo cáo JSON; nên lưu stdout ra file.

Chạy web để người dùng tự thử:

- Mock (miễn phí, **không dùng model**, trả lời theo luật cố định; không dùng để đánh giá hiểu ngôn ngữ): `AI_PROVIDER=mock PERSISTENCE_DRIVER=local LOCAL_DATA_DIR=.local/try-mock KFC_CATALOG=kfc KFC_PURCHASE_ASSISTANT=0 npx next dev -p 3000`
- Agent thật (cần duyệt ngân sách): thêm `AI_PROVIDER=bedrock KFC_AGENT_MODE=tools AWS_PROFILE=kfc-dev AWS_REGION=ap-southeast-1 BEDROCK_MODEL_ID=… BEDROCK_DAILY_REQUEST_LIMIT=<số đã duyệt> TOOL_AGENT_DEBUG=1`, dùng `LOCAL_DATA_DIR` mới để bộ đếm bắt đầu từ 0. Hội thoại lưu trong `<LOCAL_DATA_DIR>/store.json` (`sessionRepository.messages`); đọc chỉ phần role/content, không in thông tin liên hệ trong đơn.

## 6. Mẹo và bẫy đã gặp

- Người dùng từng thử ở chế độ mock và tưởng đó là agent: luôn nói rõ đang chạy chế độ nào.
- Tắt server bằng TaskStop có thể để lại tiến trình `next` giữ cổng 3000; kiểm tra `netstat -ano` rồi dừng đúng PID.
- Nhiều file dùng CRLF; sửa bằng script Node qua heredoc dễ hỏng escape (`\n`, `${}`), nên dùng công cụ Edit.
- Không xoá test, giảm assertion hay đổi kỳ vọng chỉ để qua. Khi kỳ vọng viết sai (như CV-42), giải thích và hỏi người dùng trước.
- `gh` chưa đăng nhập: cập nhật mô tả PR qua Chrome (trang PR → "Show options" → Edit → sửa `textarea[name="pull_request[body]"]` → "Update comment"), rồi đọc lại trang để kiểm tra.
- Tài liệu khóa luận nằm trên Claude Docs của người dùng: https://claude.ai/artifact/9ZXudunP3LxjUo1Lqsf9gx (đọc bằng công cụ docs, bản tới lượt 13).
- Worktree trên máy cũ: `kfc-agent-natural` (branch này), `kfc-force-agent` (branch `feat/vino-agentcore-tool-agent`, có thay đổi chưa commit của người dùng, không động vào), `kfc-agent-ids` (demo WhatsApp, `.env.local` có token, không đọc giá trị).
