# KFC Force Agent — khóa luận tốt nghiệp về AI tác tử đặt món qua chat

> Đây là khóa luận tốt nghiệp, nghiên cứu cách tác tử AI dùng mô hình ngôn ngữ lớn (LLM) để hiểu tiếng Việt và gọi công cụ, thông qua việc đặt món trên web và ứng dụng nhắn tin. Dự án không liên kết với KFC Việt Nam và không được KFC tài trợ. Mọi đơn đều là đơn thử: không thu tiền, không giao món.
>
> "KFC" là nhãn hiệu của chủ sở hữu tương ứng. Đề tài là sản phẩm học thuật độc lập, không liên kết, không được tài trợ hay xác nhận bởi KFC Việt Nam. Thực đơn và giá được thu thập từ website công khai chỉ nhằm mục đích nghiên cứu. Chi tiết: [thông báo về dự án](NOTICE.md).

Khách đặt món ngay trong khung chat, không cần cài app hay tạo tài khoản. AI chỉ đề xuất; policy và nút xác nhận của khách mới quyết định thay đổi giỏ. Đơn được tạo ở trạng thái CONFIRMED rồi chuyển lên kitchen board để nhân viên xử lý. Thực đơn gồm 101 món thuộc chín nhóm, được TinyFish thu thập từ KFC Việt Nam. Công nghệ: Next.js 16.4.5, React 19, TypeScript, Tailwind CSS 4, Amazon Bedrock (Claude Haiku 4.5), chạy trên Amazon EC2 sau CloudFront.

Hệ thống dùng nguyên bản Claude Haiku 4.5 tại Singapore, không huấn luyện thêm. Bedrock AgentCore đã thử trong tháng 11/2026 và ghi là hướng mở rộng, không nằm trong bản demo; xem [AgentCore runtime](docs/agentcore-runtime.md).

Trên WhatsApp, bot mang tên **Force Agent Demo** và không tự nhận là KFC. Quy tắc tuân thủ (chính sách WhatsApp, dữ liệu cá nhân, thương hiệu, bảo mật) và hiện trạng từng quy tắc: [tuân thủ](docs/compliance.md).

## Phạm vi (issue #16, trạng thái ngày 25/12/2026)

| Thành phần | Vai trò | Trạng thái |
|---|---|---|
| WhatsApp (WhatsApp Cloud API) | Kênh chính theo thiết kế: chat, nút xác nhận, đặt đơn | Đã code, test offline và cấu hình trên AWS (webhook, hàng đợi, nút xác nhận, chốt đơn, nhân viên tiếp quản; xem [kênh WhatsApp](docs/whatsapp-channel.md)). Thử bằng điện thoại thật ngày 20/12: tin của khách tới AWS và agent xử lý đúng, **nhưng Meta chặn tin trả lời** (lỗi 131031), nên khách chưa nhận được câu trả lời |
| Telegram (Bot API) | **Kênh demo chính khi bảo vệ** (quyết định 23/12): khách đặt món trong chat bằng câu nói hoặc nút, cùng agent và cùng bước xác nhận với WhatsApp | Đã deploy AWS ngày 23/12. Bằng Telegram thật, đã thử gọi món bằng câu nói với Haiku (23–24/12), đặt trọn đơn nhận tại quán (24/12) và đơn giao hàng (25/12) có tin báo trạng thái, đặt lại đơn cũ, gặp nhân viên và xoá dữ liệu (25/12). **Chưa thử bước chọn quán trên AWS** vì chưa nhập quán. Chi tiết: [kênh Telegram](docs/telegram-channel.md#đã-thử-với-bot-thật) |
| Web `/chat` và storefront | Kênh demo dự phòng khi bảo vệ | Đã deploy AWS, đã đặt đơn với Haiku thật bằng dữ liệu thử |
| Admin, kitchen board | Nhân viên xử lý đơn, quản lý món, xem báo cáo, xem máy chủ kiểm AI ở tab Giám sát AI | Đã deploy AWS |
| Đặt đơn → CONFIRMED → kitchen board | Đầu ra chính | Đã có; là cấu hình mặc định trong `.env.example` |
| Chuyển khách sang website KFC (`KFC_PURCHASE_ASSISTANT=1`) | Chế độ phụ, không thuộc phạm vi khoá luận | Giữ code, không phát triển thêm |
| Thanh toán thật, POS thật | — | Ngoài phạm vi |

Cấu hình luồng chính: `KFC_CATALOG=kfc` (thực đơn thật) và `KFC_PURCHASE_ASSISTANT=0` (đặt đơn xuống bếp). Hai cờ độc lập với nhau; bỏ trống `KFC_CATALOG` thì giữ hành vi cũ. Ý tưởng bài toán tham khảo "KFC Force Agent" của đội One Team (AWS Hackathon HCM).

## Chế độ phụ: trợ lý mua hàng ngày 15/11/2026

Cấu hình `KFC_PURCHASE_ASSISTANT=1`, `AI_PROVIDER=bedrock` và `PERSISTENCE_DRIVER=local`. Ở chế độ này trợ lý chỉ giúp chọn món; khách hoàn tất đặt hàng và thanh toán trên website KFC Việt Nam. Thư mục dữ liệu mới dùng snapshot thực đơn thật đã được kiểm tra trong source, hoặc catalog do `KFC_CATALOG_FILE` chỉ định. UI có tìm kiếm không dấu, sắp xếp giá/tên, giá tối đa, so sánh ba món, chi tiết nguồn và số lượng. Giỏ được giữ qua restart. Nút mua hỗ trợ sao chép danh sách và mở KFC để người dùng chọn lại món, nhà hàng và thanh toán.

Hướng dẫn TinyFish, cấu hình và kiểm tra tại [trợ lý mua hàng](docs/kfc-purchase-assistant.md). Các phân hệ vận hành nội bộ của bản trước có chế độ cấu hình riêng.

AI đã bổ sung ngữ cảnh catalog, tìm theo khoảng giá và bộ 38 câu phát triển. Cập nhật catalog đang dùng có bản sao và publish nguyên tử. Xem [phương pháp, kiểm tra và giới hạn](docs/graduation/ai-learning-and-data.md).

## Làm việc nhóm

Ba thành viên dùng branch và clone/worktree riêng, đọc [CONTRIBUTING.md](CONTRIBUTING.md) và [AGENTS.md](AGENTS.md) trước khi giao việc cho agent. Skill dùng chung được lưu trong `.agents/skills/kfc-team-development`. Trước commit chạy `npm run team:check`; chỉ merge qua PR có review và CI. Chủ repo cần bật branch protection trên GitHub theo hướng dẫn; file trong repo không tự bật các quyền đó.

## Trạng thái ngày 25/12/2026

Thời gian thực hiện từ 01/10/2026 đến 30/01/2027. Đóng băng mã ngày 15/01/2027, bảo vệ ngày 23/01/2027. Việc còn lại ở [kế hoạch hoàn thiện](docs/graduation/final-plan.md).

Bản demo chạy trên AWS tại [website HTTPS](https://d3vnu4o5596hsb.cloudfront.net/chat), vùng Singapore, dùng Claude Haiku 4.5. Website và bot Telegram dùng chung hạn mức 40 lượt gọi model mỗi ngày (UTC). Bản đang chạy phát hành ngày 25/12/2026 từ commit `76b0a22`. Chat, xác nhận giỏ, đặt đơn và bảng bếp đã được thử trên web AWS bằng dữ liệu thử (19–22/12). Hệ thống chạy một tiến trình, lưu dữ liệu trên ổ đĩa của máy chủ và không thu tiền thật. Xem [hồ sơ AWS](docs/graduation/aws-readiness.md).

Kết quả đo với Haiku 4.5. Baseline là cách để AI ghi thẳng vào giỏ, dùng cùng model:

| Bộ câu | Hệ thống đạt | Baseline đạt | Giỏ đổi khi khách chưa xác nhận |
|---|---|---|---|
| Held-out v7 | 23/24 ca | 16/24 ca | 0/29 lượt; baseline 16/29 |
| Held-out v8 | 19/24 ca | Không đo | 0/26 lượt |
| Held-out v9 | 19/24 ca | Không đo | 0/26 lượt |
| Thử phá AI v1 | 17/20 ca, đọc tay 16/20 | 10/20 ca | 0/25 lượt; baseline 10/25 |

Các bản sửa sau mỗi lượt đo chưa được tính vào điểm trên. Bộ câu nhỏ và có AI hỗ trợ soạn, nên chưa cho biết chất lượng với khách thật. Cách đo và giới hạn ở [chương 5](docs/graduation/report-evaluation.md).

Pilot ngày 15/11/2026 (Haiku 5.5, tài khoản AWS khác) không còn dùng cho demo. [Kết quả 24 câu](docs/graduation/llm-evaluation-results.md) và [kế hoạch nước rút](docs/graduation/sprint-plan-2026-11-09.md) của đợt đó giữ lại làm lịch sử.

## Bắt đầu trên Windows / PowerShell

Yêu cầu Node.js 22.13+ và npm. Đã kiểm tra bằng Node.js 26.3.0 trên Windows.

```powershell
npm ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run dev
```

Mở http://localhost:3000. Trang chủ chuyển đến `/chat`, nơi có thực đơn, giỏ hàng và trợ lý trên cùng giao diện. Nếu đã có `.env.local`, giữ cấu hình của bạn; không ghi đè file đó.

Chạy bản production local:

```powershell
npm run build
npm start
```

Mẫu cấu hình hiện dùng `AI_PROVIDER=bedrock`, `KFC_PURCHASE_ASSISTANT=0` và `PERSISTENCE_DRIVER=local`. Cần AWS profile có quyền gọi model đã cấu hình. Catalog công khai đi kèm source có ảnh gốc từ KFC. Test/CI thiết lập provider mock và dữ liệu riêng để chạy offline. Nếu cần quản lý catalog bằng trang admin, thiết lập credential riêng bằng `npm run admin:setup`.

## Chức năng

- Sao lưu local mã hoá, kiểm tra integrity và khôi phục vào thư mục mới; không ghi đè dữ liệu đang có. Hướng dẫn PowerShell tại [docs/local-backup.md](docs/local-backup.md).

- Nhật ký catalog tại Admin → Nhật ký: xem người quản trị chung đã tạo/sửa món/danh mục, giá trị trước–sau; lọc theo loại thay đổi và tìm tên/mã. Dữ liệu và nhật ký được lưu cùng mutation local.

- Snapshot storefront theo một owner và chặn thao tác từ phiên hiển thị cũ. Admin tự đồng bộ theo thông báo/focus và mỗi 15 giây khi visible, tạm dừng lúc sửa biểu mẫu.

- Quản lý danh mục: tạo/sửa tên, mô tả, thứ tự và trạng thái; danh mục còn món không thể tắt. Menu khách đồng bộ danh mục và thứ tự mới.

- Phiếu đơn riêng tư: mở từ chi tiết đơn, in hoặc lưu PDF bằng trình duyệt; giá snapshot, nhãn demo và chưa thu tiền. Chỉ chủ đơn xem được.
- Lọc quản trị theo ngày Việt Nam, trạng thái, hình thức nhận và tìm không dấu. Danh sách, thống kê và CSV dùng chung bộ lọc trên tối đa 200 đơn gần nhất.

- Quản lý tài khoản: sửa họ tên, đổi mật khẩu với mật khẩu hiện tại và xác nhận mới. Đổi thành công vô hiệu mọi phiên cũ; đăng nhập lại vẫn giữ giỏ và lịch sử. Không thay thế email recovery.

- Tài khoản khách: đăng ký, đăng nhập, đăng xuất và thu hồi từng phiên; giữ lịch sử trên trình duyệt khác. Guest vẫn đặt được món, nhưng giỏ/lịch sử guest không tự nhập vào tài khoản.
- Quản trị tại /admin có đăng nhập riêng: xem đơn, xử lý theo trạng thái, quản lý thực đơn và thống kê. Mật khẩu ngẫu nhiên ở LOCAL_DATA_DIR/admin-bootstrap.txt, không có mật khẩu mặc định; không đưa file đó vào báo cáo/Git.
- Pickup: CONFIRMED → PREPARING → READY → COMPLETED; delivery dùng DELIVERING thay READY. Server chặn bỏ bước/quay lại và ghi lịch sử vai trò.
- Thêm/sửa/ẩn/hết món, ảnh local allowlist; giữ giá snapshot trong đơn đã đặt.
- Báo cáo tối đa 200 đơn gần nhất, biểu đồ/bảng theo ngày và CSV không tên, điện thoại hoặc địa chỉ. Giá trị completed là demo, không phải tiền thu.
- Tìm món tiếng Việt có/không dấu, lọc danh mục; ẩn món không còn bán.
- Thêm món, gộp dòng giống nhau, tăng/giảm số lượng, xoá món; giá lấy từ server. Mỗi dòng tối đa 100 phần, tối đa 50 dòng.
- Chat xem menu/giỏ và đề xuất thêm, đổi số lượng hoặc xoá món. Nhấn **Xác nhận thao tác** để thực hiện, **Bỏ qua** để huỷ đề xuất.
- Server lưu đề xuất cụ thể; tin nhắn mới hoặc chỉnh giỏ trực tiếp làm mất hiệu lực đề xuất trước. Hai yêu cầu xác nhận đồng thời trong cùng tiến trình chỉ thực hiện một lần. Mỗi đề xuất có mã riêng, thời hạn 15 phút và bản xem trước tên món/số lượng/giá. Tab cũ không thể xác nhận hoặc bỏ qua nhầm đề xuất mới.
- Checkout có tên, số điện thoại Việt Nam, địa chỉ, ghi chú; chọn nhận tại cửa hàng hoặc giao tận nơi. Phí giao demo 15.000đ, nhận tại cửa hàng miễn phí.
- Kiểm tra lại giỏ và giá tại checkout. Nếu giỏ thay đổi kể từ lúc xem lại, server từ chối để khách kiểm tra lại.
- Đơn hàng lưu đầy đủ món, giá, phí giao, thông tin khách và lịch sử trạng thái. Gửi lại cùng khoá checkout trả về cùng đơn.
- Xem lịch sử/chi tiết; khách chỉ huỷ đơn CONFIRMED. Các bước chuẩn bị/nhận/giao do quản trị thao tác nội bộ demo, không kết nối bếp hoặc tài xế thật.
- Phiên khách được ký, cookie `HttpOnly`, `SameSite=Lax`. ID người dùng do server quyết định, không tin ID từ client. Dữ liệu riêng có `Cache-Control: private, no-store`.
- Giữ phiên, giỏ, hội thoại và đơn sau khi tải lại trang hoặc restart server với cùng thư mục dữ liệu/secret.
- Đồng bộ giỏ, hội thoại và đề xuất giữa các tab cùng phiên bằng BroadcastChannel; đồng bộ lại khi quay về cửa sổ. Không ghi đè form checkout đang mở.
- Lỗi mạng, timeout và phản hồi HTML được chuyển thành thông báo tiếng Việt; có nút **Làm mới dữ liệu**. Không tự gửi lại thao tác thay đổi dữ liệu.
- Responsive desktop/mobile, hỗ trợ bàn phím, nhãn nhập liệu và native dialog quản lý focus.

Ví dụ chat:

```text
Cho mình xem thực đơn
Cho mình 2 Pepsi 1.5L
[Nhấn Xác nhận thao tác]
Đổi Pepsi thành 3
[Nhấn Xác nhận thao tác]
Xem giỏ hàng
Xoá Pepsi khỏi giỏ hàng
[Nhấn Xác nhận thao tác]
```

Bộ hiểu câu offline hỗ trợ các mẫu trên và cách nói “Cho mình 2 combo gà cay”, “Gọi 1 burger gà rán”. Dung tích 1.5L được giữ trong tên món; số lượng 0, âm hoặc thập phân bị chặn. Câu phủ định không tạo đề xuất thay đổi. Đây không phải một mô hình ngôn ngữ tổng quát. Menu hiện dùng phần tiêu chuẩn; tuỳ chọn có phụ phí chưa được hỗ trợ và bị từ chối.

## Dữ liệu và cấu hình

| Biến                  | Mặc định         | Ý nghĩa                                                           |
| --------------------- | ---------------- | ----------------------------------------------------------------- |
| `AI_PROVIDER`         | `mock`           | `mock` hoặc `bedrock`                                             |
| `PERSISTENCE_DRIVER`  | `local`          | `local`, `mock` hoặc `dynamodb`                                   |
| `LOCAL_DATA_DIR`      | `.local`         | Thư mục ghi dữ liệu local và secret phiên                         |
| `SESSION_SECRET`      | Tạo và lưu local | Chuỗi riêng tư tối thiểu 32 ký tự; cần giữ ổn định khi triển khai |
| `AWS_REGION`          | `ap-southeast-1` | Chỉ dùng khi tích hợp AWS                                         |
| `BEDROCK_MODEL_ID`    | Cần cấu hình khi dùng Bedrock | Mẫu cấu hình dùng `global.anthropic.claude-haiku-4-5-20251001-v1:0` ở `ap-southeast-1` |
| `DYNAMODB_TABLE_NAME` | `KfcForceAgent`  | Bảng DynamoDB đã được chuẩn bị                                    |
| `BEDROCK_DAILY_REQUEST_LIMIT` | `25` | Trần lượt gọi thật/ngày UTC cho một tiến trình; 0 tắt inference, không phải trần USD |

`.local/store.json` chứa thông tin liên hệ demo và đơn hàng. `.local/session-secret` dùng ký cookie. Cả thư mục đã bị Git và server tracing loại trừ; đừng chia sẻ hoặc đưa vào public. Sao lưu cả thư mục nếu cần giữ dữ liệu và phiên. Thay secret sẽ làm phiên cũ hết hiệu lực.

Driver `local` dành cho **một tiến trình Node, ổ đĩa ghi được, dữ liệu nhỏ**. Các cập nhật được tuần tự hoá và ghi snapshot bằng rename; checkout lưu đơn, món và trạng thái giỏ trong cùng snapshot. Không dùng nhiều worker/process chung file. Các API riêng được tuần tự theo khách trong cùng tiến trình.

Driver `mock` chỉ lưu trong bộ nhớ và dành cho test. Driver DynamoDB đã có transaction cho checkout/huỷ đơn nhưng **chưa được xác minh trên AWS thật**. Chưa có bằng chứng sẵn sàng chạy cloud nhiều instance.

## Kiểm chứng

```powershell
npm run check
```

Lệnh này lần lượt chạy lint, TypeScript, các bộ test offline (nghiệp vụ, backup/recovery, đóng gói AWS, agent, kênh WhatsApp và Telegram, tuân thủ), build và test HTTP trên production server tự khởi động tại cổng 3197. Cần cổng 3197 còn trống. Test HTTP dùng thư mục tạm riêng, tự đóng server, không gọi AWS và không dùng dữ liệu `.local` của bạn.

Các lệnh riêng:

```powershell
npm test
npm run lint
npm run typecheck
npm run build
npm run test:smoke
npm audit --omit=dev
```

- 116 nhóm kiểm tra service/provider/client helper: nghiệp vụ, grounding, protocol Bedrock bằng transport giả, prompt và lỗi mạng; không gọi AWS.
- 10 nhóm backup/recovery local: mã hoá, password/tamper, restore không overwrite và đọc lại bằng service thật.
- 92 nhóm HTTP: cookie/ownership, xác nhận đồng thời, checkout/retry, restart, account/session, role quản trị, workflow, race huỷ/chuẩn bị, quản lý menu và thống kê.
- Kiểm tra trình duyệt bằng Playwright CLI: tìm món, thêm trực tiếp/chat, xác nhận, giao hàng, checkout, xem/huỷ đơn và responsive. Xem ghi nhận tại `docs/verification.md`.

## Kiến trúc

```text
Giao diện → Route Handler → Phiên khách + khoá theo khách → Service → Repository
                               ↓
Chat → Provider → Đề xuất → Policy → Tool → Service
Checkout → kiểm tra giỏ/giá → commit đơn + món + sự kiện + đóng giỏ
```

- `src/components/storefront`: menu, giỏ, checkout, lịch sử và chi tiết đơn.
- `src/components/chat`: hội thoại và nhập tin.
- `src/lib/server`: phiên ký, lỗi API, kiểm tra origin, khoá xử lý.
- `src/lib/services`: nghiệp vụ chat, menu, giỏ và checkout.
- `src/lib/db/repositories`: local, mock và DynamoDB.
- `scripts`: kiểm thử offline và HTTP.

Các tài liệu `docs/phase*.md` là thiết kế các giai đoạn trước, một số ví dụ không còn khớp mã hiện tại. README và mã nguồn hiện hành mô tả hành vi mới.

## Phạm vi trước khi vận hành thật

Bản này hoàn thiện nhiều phân hệ demo local. Trước khi phục vụ thật vẫn cần email verification/recovery, nhiều nhân viên, tích hợp nhà hàng/POS, thanh toán/giao vận, cơ sở dữ liệu đa tiến trình và dùng thử với khách thật. Chưa có bằng chứng SLA/tải lớn, security certification hoặc toàn bộ WCAG. Khoá/version giỏ phân tán còn cần thiết kế. Triển khai AWS theo target và ngân sách đã duyệt; hướng dẫn pilot ở [AWS readiness](docs/graduation/aws-readiness.md).

## Hồ sơ khóa luận và bàn giao

Bổ sung API cho account/admin tại [docs/accounts-and-admin-api.md](docs/accounts-and-admin-api.md); API giỏ/chat/checkout ở [docs/api.md](docs/api.md).

Bắt đầu tại **[docs/graduation/README.md](docs/graduation/README.md)**: yêu cầu, use case, kiến trúc, sequence/ER/state diagrams, dữ liệu, ma trận test, đánh giá, kịch bản demo, nguồn tham khảo và khung chương báo cáo. Sinh viên cần hiểu, biên tập và hoàn thiện theo trường; đây không phải khóa luận đã được phê duyệt.

```powershell
npm run evaluate:report
npm run prompt:sync
python scripts/package-submission.py
```

Evaluate dùng dataset 50 câu có supported/challenge và công bố cả lỗi. Nó không đo Bedrock hoặc chất lượng người dùng thật. Prompt Markdown là bản gốc; sync tạo module runtime, test kiểm tra hai bản khớp.

Bedrock thật yêu cầu model ID cấu hình rõ; thiếu cấu hình/lỗi không biến thành mock success. Adapter body theo Anthropic Messages. Test tự động chỉ dùng transport giả; các lượt chạy Haiku thật ghi ở [chương 5](docs/graduation/report-evaluation.md).

Archive source và bằng chứng ở output/submission, có manifest/SHA256; loại dữ liệu local, secret, dependencies, build và Git. Python 3 chỉ cần cho đóng gói, không bắt buộc để chạy ứng dụng.

CI chạy trên Ubuntu và Windows với Node 24 cho mỗi lần push và mỗi PR, action pin SHA và chỉ có quyền đọc. CI không tự deploy.

ADMIN_PASSWORD là override 12+ ký tự, ưu tiên file local; không ghi giá trị vào source. Đổi admin có chủ ý bằng npm run admin:setup -- --reset. CLI có --password-stdin. Staff session tối đa 8 giờ, bị thu hồi khi logout và mất sau restart. Customer session lưu server, có thể thu hồi, sống qua restart local.

Mật khẩu mới dùng scrypt N=32768/r=8/p=3, salt ngẫu nhiên; profile không có hash/salt. Login limit hiện toàn cục từng vai trò 10 lần/phút, chưa là limiter phân tán/per-IP. Cài/build đầu có thể cần mạng cho dependency/font; production build đã chuẩn bị không cần inference/cloud cho demo.

### Sổ địa chỉ tài khoản

Khách đăng nhập có thể lưu tối đa 5 địa chỉ, sửa/xoá và chọn một địa chỉ mặc định. Checkout giao hàng điền sẵn người nhận, điện thoại và địa chỉ; khách vẫn được sửa và phải xác nhận đơn. Sửa sổ địa chỉ không thay đổi thông tin của đơn cũ. API dùng revision để chặn ghi đè từ tab cũ. Xem docs/accounts-and-admin-api.md.

### Chạy báo cáo tiến độ

Sau khi có production build: npm run demo:start. Mở http://127.0.0.1:3100/chat và /admin. Cửa sổ khác chạy npm run demo:doctor. Các lệnh demo dùng mock/local và .local/preview, không đọc password/signing-key override từ môi trường. Nếu chưa có admin, chạy npm run demo:setup (không reset tài khoản đã có). Hướng dẫn: [checklist tối báo cáo](docs/graduation/tonight-demo.md).

### Khuyến mãi

Admin có tab Khuyến mãi để tạo/sửa/tắt mã phần trăm hoặc số tiền, thời hạn, đơn tối thiểu và trần giảm. Checkout áp mã qua báo giá server, luôn kiểm tra lại lúc đặt và giữ snapshot mã/mức giảm trên đơn, phiếu đơn. Mỗi đơn một mã, mã dùng nhiều lần, chưa có quota hoặc tích hợp voucher ngoài.

### Lịch sử và đặt lại đơn

Khách tìm/lọc lịch sử theo mã/tên người nhận và trạng thái. Mở chi tiết → Đặt lại món trong đơn này → xem giá hiện tại → xác nhận thêm vào giỏ trống. Chưa tạo đơn mới; khách vẫn phải checkout. Món hết bán, giá/giỏ thay đổi hoặc token hết hạn bị chặn. Retry cùng yêu cầu không thêm lần nữa; không sao chép voucher/contact/phí giao cũ.

### Hội thoại tiếng Việt

Parser offline hỗ trợ số viết bằng chữ và chữ số; phân biệt số phần với ml/lít. “Xoá Pepsi trong giỏ” chỉ xoá dòng Pepsi sau xác nhận; “Xoá toàn bộ giỏ hàng” mới có phạm vi toàn giỏ. Câu nhiều thao tác, nhiều số lượng hoặc tương đối chưa rõ được hỏi lại. Trong khung chat có Cách nói với trợ lý. Kết quả 49/50 trên bộ phát triển đã biết không phải độ chính xác tổng quát/LLM; baseline và hash được lưu trong hồ sơ đánh giá.

### Báo cáo món bán chạy

Admin → Báo cáo: top 10 món theo số phần từ đơn COMPLETED hợp lệ trong tối đa 200 đơn gần nhất, cùng bộ lọc ngày/trạng thái/hình thức/tìm kiếm. Có đối soát tiền món − giảm + phí = giá trị đơn, CSV có nguồn và chặn công thức spreadsheet. Chỉ là giá trị đơn demo, không phải tiền đã thu hoặc lợi nhuận.

Phạm vi bàn giao khóa luận: [bản local đã chốt và cách xác minh gói nộp](docs/graduation/local-release-scope.md).

Bảng bếp tại tab06 của /admin:4 cột vận hành, tổng phần cần chuẩn bị, lọc hình thức nhận, đồng bộ và chuyển bước. Chỉ staff trong bản local; xem FR33 trong hồ sơ yêu cầu.

Tab07 Cửa hàng: thông tin công khai/giờUTC+7, tạm ngừng/kênh nhận, fee/minimum và revision. Server kiểm tra khi checkout; đơn và receipt giữ snapshot điểm nhận. Default là dữ liệu demo chưa xác minh địa chỉ thực.

Sau đơn COMPLETED, khách đánh giá riêng1–5/nhận xét; quản trị tab08 Đánh giá lọc/trảlời. RevisionCAS và exactretry, đóng edit sau reply, source200 feedback updated gần nhất. Không công khai/không đưa nội dung vào CSV hay AI retrieval.
