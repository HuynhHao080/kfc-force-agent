# Bản nháp chương 3: Phân tích và thiết kế

Bản nháp để sinh viên biên tập lại theo lời của mình. Nội dung tổng hợp từ [yêu cầu](requirements.md), [kiến trúc](architecture.md), [bảng luật](../business-rules.md) và [từ điển dữ liệu](../data-dictionary.md) trên `main` ngày 19/12/2026. Các sơ đồ viết bằng Mermaid, hiển thị được trên GitHub; khi đưa vào file Word thì xuất thành ảnh.

Chương này trả lời câu hỏi "hệ thống cần làm gì và được thiết kế ra sao". Cách cài đặt nằm ở [chương 4](report-implementation.md).

## 3.1 Bài toán và phạm vi

Đề tài giải quyết hai vấn đề:

1. **Đặt món còn nhiều bước.** Khách thường phải cài ứng dụng, tạo tài khoản và lướt thực đơn. Hệ thống cho khách đặt món ngay trong ứng dụng nhắn tin (WhatsApp, Telegram); web dùng để thử, dự phòng và quản trị.
2. **AI có thể đặt sai đơn.** Model ngôn ngữ có thể hiểu thiếu hoặc hiểu sai: nhầm món, sai giá, tự ghi giỏ khi khách chưa đồng ý. Đề tài tách **đề xuất** khỏi **thực thi**: model chỉ đề xuất; server kiểm tra theo luật và chỉ ghi khi khách bấm xác nhận.

Đầu ra là một đơn ở trạng thái `CONFIRMED` trên bảng bếp. Ngoài phạm vi: thanh toán trực tuyến, nối với POS thật, thực đơn, tồn kho và phân quyền riêng cho từng chi nhánh, nhiều nhân viên có phân quyền chi tiết.

## 3.2 Tác nhân

| Tác nhân | Mô tả và quyền |
|---|---|
| Khách WhatsApp | Định danh bằng số WhatsApp (lưu dưới dạng mã băm), không cần đăng ký; chat, xác nhận đề xuất và đặt đơn bằng nút |
| Khách Telegram | Định danh bằng mã băm của chat ID, không cần đăng ký; quyền như khách WhatsApp, thêm phần xem thực đơn và đặt lại đơn bằng nút; nhập số điện thoại khi chốt đơn |
| Khách web (khách vãng lai hoặc có tài khoản) | Có phiên riêng; dùng thực đơn, chat, giỏ, đặt đơn và xem đơn của mình |
| Quản trị (nhân viên cửa hàng) | Đăng nhập riêng; xử lý đơn theo trạng thái, sửa thực đơn, cài đặt cửa hàng, xem báo cáo, tiếp quản hội thoại |
| Model ngôn ngữ (Haiku 4.5) | Không phải người dùng nhưng là một tác nhân cần giới hạn quyền: chỉ đọc dữ liệu qua tool và trả đề xuất có cấu trúc; không tự quyết định giá, không ghi giỏ, không tạo đơn |
| Meta (WhatsApp Cloud API), Telegram (Bot API) | Hệ thống ngoài: chuyển tin của khách tới webhook và gửi tin trả lời |

## 3.3 Yêu cầu

**Yêu cầu chức năng.** Danh sách đầy đủ FR01–FR36 kèm tiêu chí nghiệm thu nằm ở [requirements.md](requirements.md). Gom theo nhóm:

| Nhóm | Yêu cầu tiêu biểu |
|---|---|
| Thực đơn | FR01 tìm có/không dấu, ẩn món không bán; FR14 và FR22 quản trị món và danh mục; FR25 nhật ký thay đổi |
| Hội thoại và xác nhận | FR04 hiểu câu gọi món, đổi số lượng, xoá; FR05 thiếu hoặc mơ hồ thì không đổi trạng thái; FR06 đề xuất có UUID, hạn 15 phút, xem trước; FR31 hiểu số lượng an toàn |
| Giỏ hàng | FR02 giá do server tính; FR03 1–100 phần mỗi dòng, tối đa 50 dòng; FR36 ghi cả giỏ một lần, chặn thao tác theo dữ liệu cũ |
| Đặt đơn | FR07 kiểm lại giỏ và giá rồi ghi đơn, món, sự kiện cùng lúc; FR08 gửi lại cùng khoá trả về cùng đơn; FR28 khuyến mãi có kiểm soát; FR29 đặt lại đơn cũ |
| Vận hành | FR10 khách chỉ huỷ khi đơn còn CONFIRMED; FR13 nhận tại quán và giao hàng có bước khác nhau; FR33 bảng bếp; FR34 cài đặt cửa hàng quyết định có nhận đơn hay không |
| Tài khoản và phiên | FR11 email duy nhất, mật khẩu băm, phiên thu hồi được; FR12 quản trị không có mật khẩu mặc định; FR23 thao tác từ giao diện cũ không áp dụng cho người dùng mới |
| Báo cáo | FR15, FR21, FR32: 200 đơn gần nhất, lọc theo ngày giờ Việt Nam, CSV không chứa thông tin liên hệ |
| Tái lập | FR16 khởi động lại vẫn giữ dữ liệu; FR17 kiểm thử và đánh giá không cần AWS; FR26 sao lưu có mã hoá |

Hai kênh nhắn tin bổ sung các yêu cầu tuân thủ ghi trong [bảng tuân thủ](../compliance.md): chỉ trả lời người đã đồng ý (allowlist), thông báo quyền riêng tư, lệnh "dừng" và "xóa dữ liệu", che số thẻ và OTP, giới hạn tần suất; riêng WhatsApp chỉ gửi trong cửa sổ 24 giờ.

**Yêu cầu phi chức năng và giới hạn.**

- Xác nhận giao dịch làm tăng độ trễ. Trên v7, trung vị phản hồi là 3,7 giây ở hệ thống đề xuất và 1,1 giây ở baseline. Hệ thống ghi nhận 0/29 lượt đổi giỏ khi chưa xác nhận. Bước đặt đơn được kiểm thử riêng ở chương 5.
- Tái lập: test và CI chạy bằng model giả, không cần tài khoản cloud.
- Chưa có số đo chứng minh tải lớn, độ sẵn sàng hay khả năng phục vụ khách thật; hệ thống chạy một tiến trình.

## 3.4 Use case

```mermaid
flowchart LR
  KW([Khách WhatsApp])
  KB([Khách web])
  QT([Quản trị])
  subgraph He_thong[Hệ thống đặt món]
    UC07[UC07 Đặt món qua WhatsApp]
    UC01[UC01 Hội thoại và xác nhận đề xuất]
    UC02[UC02 Đặt đơn]
    UC08[UC08 Huỷ đơn qua chat]
    UC05[UC05 Tài khoản]
    UC03[UC03 Xử lý đơn trên bảng bếp]
    UC04[UC04 Sửa thực đơn]
    UC09[UC09 Tiếp quản hội thoại]
  end
  KW --> UC07
  UC07 -. bao gồm .-> UC01
  UC07 -. bao gồm .-> UC02
  KW --> UC08
  KB --> UC01
  KB --> UC02
  KB --> UC05
  QT --> UC03
  QT --> UC04
  QT --> UC09
```

| Use case | Luồng chính |
|---|---|
| **UC01 Hội thoại và xác nhận** | Khách gửi yêu cầu → model tra thực đơn qua tool và gọi tool đề xuất → server kiểm luật, lưu đề xuất (UUID, hạn 15 phút, chữ ký giỏ và thực đơn) → khách xem tóm tắt và bấm Xác nhận → server kiểm lại rồi ghi giỏ |
| **UC02 Đặt đơn** | Khách chọn nhận tại quán hoặc giao hàng, nhập tên (và địa chỉ), xem lại, bấm Đặt đơn → server đọc lại giỏ và giá, so tổng, ghi đơn kèm sự kiện, đóng giỏ. Mất phản hồi thì gửi lại cùng khoá |
| **UC03 Xử lý đơn** | Quản trị mở đơn và chọn bước tiếp theo → server kiểm trạng thái mong đợi và hình thức nhận → cập nhật có điều kiện kèm sự kiện |
| **UC04 Sửa thực đơn** | Quản trị đổi giá hoặc đánh dấu hết món → giỏ chưa đặt được tính lại giá khi tải; đề xuất và đặt đơn cũ bị kiểm lại; đơn đã tạo giữ giá cũ |
| **UC05 Tài khoản** | Đăng ký, đăng nhập, đổi mật khẩu; đăng xuất thu hồi đúng phiên |
| **UC07 Đặt món qua WhatsApp** | Khách nhắn số WhatsApp của cửa hàng → webhook kiểm chữ ký, gộp tin → UC01 → nút Chốt đơn → UC02 bằng các nút → đơn lên bảng bếp → khách nhận tin báo trạng thái |
| **UC08 Huỷ đơn qua chat** | Khách nói muốn huỷ → hệ thống đề xuất huỷ đơn gần nhất → khách bấm xác nhận → chỉ huỷ được khi đơn còn CONFIRMED |
| **UC09 Tiếp quản hội thoại** | Quản trị nhận một hội thoại WhatsApp → agent dừng trả lời khách đó → nhân viên trả lời trực tiếp → trả lại cho agent |

Kênh Telegram được thêm sau (21/12/2026) và dùng lại đúng UC07, UC08 và UC09; phần khác nhau ở mục 3.13.

## 3.5 Ma trận quyền

| Thao tác | Khách WhatsApp | Khách web | Quản trị | Model |
|---|---|---|---|---|
| Xem thực đơn | Có | Có | Có | Đọc qua tool |
| Chat với agent | Có | Có | Không | — |
| Tạo đề xuất thay đổi giỏ | Gián tiếp qua agent | Gián tiếp qua agent | Không | **Chỉ đề xuất** |
| Xác nhận đề xuất | Có (nút) | Có (nút) | Không | **Không** |
| Sửa giỏ trực tiếp | Không | Có (giao diện web) | Không | **Không** |
| Đặt đơn | Có (nút) | Có | Không | **Không** |
| Xem đơn | Đơn của mình | Đơn của mình | Mọi đơn | Đơn gần đây của khách đang chat (qua tool) |
| Huỷ đơn | Khi còn CONFIRMED | Khi còn CONFIRMED | Có, kèm lý do | Không |
| Đổi trạng thái đơn | Không | Không | Có, theo máy trạng thái | Không |
| Sửa thực đơn, cài đặt cửa hàng, khuyến mãi | Không | Không | Có | Không |
| Xem báo cáo, xuất CSV | Không | Không | Có | Không |
| Tiếp quản hội thoại | Không | Không | Có | Không |

Danh tính và quyền luôn lấy từ server (cookie phiên, mã băm số WhatsApp hoặc chat ID Telegram); `userId` hay vai trò gửi trong body không có tác dụng.

## 3.6 Kiến trúc tổng thể

```mermaid
flowchart LR
  KW[Khách WhatsApp] --> META[Meta Cloud API]
  META --> WH[Webhook: kiểm chữ ký]
  KB[Khách web] --> UI[Giao diện web]
  QT[Quản trị] --> AD[Trang quản trị]
  WH --> Q[Hàng đợi trong tiến trình + compliance gate]
  Q --> CS[ChatService / agent-core]
  UI --> API[Route Handlers]
  AD --> API
  API --> CS
  CS --> M[Model: Haiku 4.5 / local / mock]
  M -->|gọi tool đọc| T[Tool đọc: thực đơn, giỏ, đơn]
  M -->|gọi tool đề xuất| P[Đề xuất + luật server]
  P --> C[Xác nhận của khách]
  C --> SV[Service: giỏ, đặt đơn, đơn hàng]
  API --> SV
  SV --> R[Repository: JSON cục bộ]
  SV --> KBD[Bảng bếp]
```

**Lựa chọn: một ứng dụng nhiều lớp chạy trong một tiến trình.** Đường đi giao dịch nằm gọn trong một nơi nên dễ kiểm chứng, dễ test và chi phí thấp. Model và kho dữ liệu đều có lớp trừu tượng (provider, repository) để có thể đổi hạ tầng. Đổi lại, dữ liệu JSON, khoá và hàng đợi đều trong bộ nhớ của tiến trình, nên không chạy được nhiều bản song song (mục 3.12).

## 3.7 Thiết kế agent: model đề xuất, server quyết định

Agent được tổ chức theo ba lớp (chi tiết ở [kiến trúc](architecture.md#semantic-layer-context-layer-và-rule-engine)):

| Lớp | Vai trò | Ở đâu |
|---|---|---|
| Semantic layer (từ điển nghiệp vụ) | Một định nghĩa duy nhất cho từ vựng như cỡ món, đơn vị, có phiên bản | `src/lib/semantic/vocabulary.ts`, `menu-resolver.ts` |
| Context layer (chọn ngữ cảnh) | Mỗi lượt chỉ đưa cho model phần dữ liệu cần: kết quả tool, giỏ, đơn gần đây | Các tool trong `tool-agent/tools.ts` |
| Rule engine (luật) | Quyết định đề xuất có hợp lệ, câu trả lời có được gửi | Luật R-… trong server và reply guard |

| Việc | Model làm | Server làm |
|---|---|---|
| Hiểu khách muốn món gì | Đọc câu, gọi `search_menu` | Trả món, giá, tình trạng từ thực đơn |
| Thay đổi giỏ | Gọi `propose_cart_change` | Kiểm luật, lưu đề xuất, chờ khách xác nhận |
| Giá và tổng tiền | Nhắc lại con số từ tool | Tự tính; bỏ qua mọi con số từ client hay model |
| Đặt đơn | Không làm được | Chỉ khi khách bấm Đặt đơn ở bản xem lại |
| Câu trả lời | Viết câu trả lời | Reply guard kiểm trước khi gửi |

**Bảng 25 luật** (chi tiết ở [business-rules.md](../business-rules.md)), mỗi luật có mã, đoạn code và test tương ứng:

| Nhóm | Số luật | Ý chính |
|---|---|---|
| R-CART | 7 | Chỉ ghi khi khách xác nhận; giỏ, giá và tình trạng món chưa đổi; 1–100 phần; chỉ giỏ của mình; ghi đồng thời không đè nhau; cảnh báo từ 20 phần |
| R-SOLDOUT | 1 | Không đề xuất món đang hết |
| R-BUDGET | 1 | Khách nêu ngân sách tổng thì đề xuất làm tổng vượt ngân sách bị giữ lại |
| R-PRICE | 1 | Giá, phí, tổng do server tính |
| R-CHECKOUT | 4 | Đặt lại cùng khoá trả cùng đơn; chụp giá; giỏ đổi sau bước xem lại thì phải xem lại; mã giảm giá do server kiểm |
| R-ORDER | 2 | Thứ tự trạng thái; khách chỉ huỷ khi còn CONFIRMED |
| R-GATE | 1 | Thứ tự khoá cố định; không gọi model khi đang giữ khoá cửa hàng |
| R-REPLY | 7 | Câu trả lời khớp dữ liệu tool; không nói đã thêm khi chưa xác nhận; tra trước khi khẳng định; đủ ý; đúng danh tính; đúng hình thức; không kể lại hướng dẫn nội bộ |
| R-SCOPE | 1 | Chỉ phục vụ đặt món |

## 3.8 Đề xuất và xác nhận

Một đề xuất gồm: mã UUID, thời điểm hết hạn (15 phút), bản tóm tắt cho khách xem, danh sách thao tác cụ thể, chữ ký của giỏ và của thực đơn lúc đề xuất. Khi khách bấm **Xác nhận thao tác**, server kiểm theo thứ tự:

1. Mã bấm đúng là đề xuất đang chờ của khách này (một đề xuất mới thay thế đề xuất cũ; nút ở tin cũ không chạy).
2. Còn hạn.
3. Giỏ chưa đổi kể từ lúc đề xuất (R-CART-02).
4. Giá và tình trạng các món chưa đổi (R-CART-03), luật số lượng và ngân sách vẫn đạt.

Chỉ khi cả bốn đạt, thao tác mới được ghi. Gõ chữ "xác nhận" không thực thi gì, vì chữ có thể là ý khác hoặc là phản hồi muộn cho một đề xuất cũ; nút gắn với đúng một mã đề xuất nên không nhầm được.

## 3.9 Giỏ hàng nhất quán (FR36)

- **Ghi cả giỏ trong một lần:** mỗi thao tác (thêm, đổi số lượng, xoá dòng, xoá giỏ, cập nhật giá theo thực đơn) ghi metadata, toàn bộ dòng món và tổng tiền cùng lúc. Lỗi khi ghi không để lại trạng thái nửa vời.
- **Revision (compare-and-set):** mỗi lần ghi kèm revision đã đọc; hai cập nhật cùng revision thì chỉ một được nhận. Giỏ đã đặt đơn không mở lại được.
- **Chữ ký nội dung:** giao diện gửi chữ ký của giỏ đang hiển thị cùng các nút sửa giỏ. Giỏ hoặc thực đơn đã đổi thì server trả `409 CART_CHANGED`, giao diện tải giỏ mới và yêu cầu khách xem lại, không tự gửi lại thao tác.

**Atomicity khác idempotency.** Atomicity bảo đảm một lần ghi hoặc xong trọn hoặc không có gì. Idempotency bảo đảm gửi lại cùng một yêu cầu không tạo hiệu ứng lần hai. Khi phản hồi "đã thêm món" bị mất, atomicity không giúp được: khách không biết món đã vào giỏ chưa. Thiết kế xử lý bằng chữ ký: gửi lại với chữ ký cũ bị chặn vì giỏ đã khác, buộc khách nhìn số lượng đã lưu thay vì vô tình thêm lần hai. Chữ ký là điều kiện nội dung, không phải khoá idempotency hay mật khẩu.

## 3.10 Đặt đơn

```mermaid
sequenceDiagram
  actor K as Khách
  participant API
  participant CO as Checkout service
  participant TD as Thực đơn
  participant R as Repository
  K->>API: cartId, chữ ký giỏ, tổng đã thấy, khoá idempotency, xác nhận
  API->>CO: userId lấy từ phiên server
  CO->>CO: vào khoá SHOP_ORDER_GATE
  CO->>R: tìm đơn có mã = băm(userId, khoá)
  alt Đã có đơn
    CO->>CO: so hash nội dung request
    R-->>K: trả đúng đơn cũ (nội dung khác thì từ chối)
  else Chưa có
    CO->>R: đọc giỏ
    CO->>TD: đọc giá, tình trạng, cài đặt cửa hàng
    CO->>CO: so chữ ký giỏ và tổng tiền
    CO->>R: ghi đơn + món (giá chụp) + sự kiện + đóng giỏ
    R-->>K: đơn CONFIRMED
  end
```

Đặt đơn dùng chung khoá `SHOP_ORDER_GATE` với thao tác sửa thực đơn và cài đặt cửa hàng, nên không có đơn được tạo giữa lúc giá đang đổi hay cửa hàng vừa tắt nhận đơn.

## 3.11 Máy trạng thái đơn

```mermaid
stateDiagram-v2
  [*] --> CONFIRMED: đặt đơn
  CONFIRMED --> CANCELLED: khách hoặc quản trị
  CONFIRMED --> PREPARING: quản trị
  PREPARING --> READY: nhận tại quán
  PREPARING --> DELIVERING: giao hàng
  READY --> COMPLETED: khách đã nhận
  DELIVERING --> COMPLETED: giao xong
  COMPLETED --> [*]
  CANCELLED --> [*]
```

Mỗi lần đổi trạng thái gửi kèm trạng thái mong đợi (`expectedStatus`); service và repository cùng kiểm. Nếu khách huỷ và bếp bấm chuẩn bị cùng lúc, chỉ một bên thắng. Đổi trạng thái và ghi sự kiện đi cùng nhau; bấm lại một bước đã đạt không tạo sự kiện trùng.

## 3.12 Khoá trong tiến trình và giao dịch phân tán

Hệ thống dùng hai loại khoá, cả hai đều nằm **trong bộ nhớ của một tiến trình**:

- Khoá theo khách: các thao tác của cùng một khách chạy tuần tự.
- Khoá `SHOP_ORDER_GATE`: đặt đơn, sửa thực đơn, cài đặt cửa hàng không chen nhau.

Thứ tự khoá luôn là khách trước, cổng cửa hàng sau (R-GATE-01), để tránh deadlock; không gọi model khi đang giữ cổng cửa hàng vì lượt gọi model có thể mất vài giây.

Đây **không** phải giao dịch phân tán. Nếu chạy hai tiến trình trên cùng dữ liệu, hai khoá ở hai bộ nhớ khác nhau không thấy nhau và có thể ghi đè. Muốn chạy nhiều tiến trình cần kho dữ liệu có giao dịch hoặc điều kiện ghi (ví dụ DynamoDB `TransactWrite` với điều kiện revision) và hàng đợi ngoài (ví dụ SQS FIFO). Repo có adapter cho cả hai nhưng chưa nghiệm thu, nên được ghi là hướng mở rộng.

## 3.13 Kênh WhatsApp

```mermaid
sequenceDiagram
  actor K as Khách
  participant WA as Meta
  participant WK as Webhook + hàng đợi
  participant AG as Agent (model)
  participant SV as Server
  K->>WA: tin nhắn
  WA->>WK: webhook có chữ ký
  WK->>WK: kiểm chữ ký, bỏ tin trùng, gộp tin, compliance gate
  WK->>AG: lượt khách
  AG->>SV: tool đọc, tool đề xuất
  SV->>SV: kiểm luật, lưu đề xuất
  WK-->>K: tóm tắt + nút Xác nhận / Bỏ qua
  K->>WK: bấm Xác nhận
  WK->>SV: kiểm lại rồi ghi giỏ
  K->>WK: Chốt đơn → cách nhận → tên → xem lại → Đặt đơn
  WK->>SV: đặt đơn (mục 3.10)
  SV-->>K: mã đơn, rồi tin báo trạng thái
```

Thiết kế kênh tuân theo các ràng buộc của Meta và quy tắc riêng của đề tài: webhook trả lời nhanh rồi xử lý sau (Meta gửi lại tin nếu phản hồi chậm); khách được nhận diện bằng mã băm thay cho số điện thoại; chỉ gửi tin trong 24 giờ kể từ tin gần nhất của khách; ở chế độ thử chỉ trả lời số trong allowlist.

**Kênh Telegram** dùng lại luồng này từ hàng đợi trở đi, nên agent, luật và bước xác nhận không đổi. Khác biệt chính:

- webhook được xác thực bằng một header bí mật thay cho chữ ký;
- khách xem thực đơn, chọn món và đặt lại đơn cũ hoàn toàn bằng nút, không cần gọi model;
- khách phải cho số điện thoại khi chốt đơn, vì chat ID không phải số điện thoại;
- không có cửa sổ 24 giờ, nên tin báo trạng thái đơn gửi được bất cứ lúc nào.

## 3.14 Mô hình dữ liệu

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

Đây là mô hình khái niệm, không có nghĩa dữ liệu nằm trong cơ sở dữ liệu quan hệ. `OWNER_IDENTITY` là chủ thể logic (khách vãng lai, khách có tài khoản, khách WhatsApp `wa_…` hoặc khách Telegram `tg_…`). `ORDER_ITEM` lưu tên và giá tại lúc đặt. Đề xuất chờ xác nhận nằm trong `CONVERSATION_CONTEXT`.

| Nhóm | Thuộc tính chính | Vai trò |
|---|---|---|
| Menu item | id, categoryId, price, isActive, isAvailable | Nguồn giá và khả năng bán |
| Cart / cart item | id, userId, status, revision, total / menuItemId, unitPrice, quantity | Giỏ theo chủ thể, có revision |
| Đề xuất | id, expiresAt, summary, actions, chữ ký | Đúng thay đổi khách đã xem |
| Order / order item | id, userId, status, fulfillment, total / nameSnapshot, unitPrice, quantity | Đơn với giá đã chụp |
| Order event | orderId, type, actor, previousStatus, createdAt | Lịch sử vận hành |
| Trace mỗi lượt | kênh, phiên bản prompt, model, phiên bản từ vựng, luật đã chặn | Truy vết; không chứa nội dung tin hay số điện thoại |

Từ điển đầy đủ ở [data-dictionary.md](../data-dictionary.md).

## 3.15 Đường đi khi lỗi

| Tình huống | Hệ thống xử lý |
|---|---|
| Model (Bedrock) lỗi hoặc hết lượt gọi trong ngày | Khách nhận thông báo lỗi có kiểm soát; không chuyển ngầm sang model giả |
| Câu trả lời của model vi phạm luật R-REPLY | Trả lại cho model sửa; vi phạm lần hai thì khách nhận câu giải thích theo luật |
| Model đề xuất món không có, món hết, quá 100 phần, vượt ngân sách | Đề xuất bị giữ lại, model nhận lý do để giải thích cho khách |
| Khách bấm nút của đề xuất cũ hoặc hết hạn | Không thực thi; khách được báo xem đề xuất mới |
| Giỏ hoặc thực đơn đổi giữa lúc xem và lúc bấm | `409 CART_CHANGED`; tải lại và yêu cầu xem lại |
| Mất phản hồi khi đặt đơn | Gửi lại cùng khoá trả về đúng đơn cũ; có API tra trạng thái lần đặt |
| Ghi file dữ liệu lỗi | Không ghi dở (ghi file tạm rồi đổi tên); dữ liệu trong bộ nhớ được khôi phục |
| Webhook không có chữ ký đúng / verify token sai | Từ chối (401 / 403) |
| Meta gửi lại cùng một tin | Bỏ qua theo mã tin |
| Token Meta hết hạn (lỗi 190) | Không thử lại vô hạn; log và `/api/health` báo token không hợp lệ |
| Tiến trình dừng khi còn tin đang chờ gộp | Mất các tin đó (giới hạn của hàng đợi trong tiến trình) |

## 3.16 Quyết định và đánh đổi

| Quyết định | Lợi ích | Đánh đổi |
|---|---|---|
| Model chỉ đề xuất, khách xác nhận bằng nút | Không có giỏ đổi hay đơn tạo khi khách chưa đồng ý (chương 5: 0 so với 16/29 lượt ở baseline) | Thêm một bước bấm; chậm hơn khoảng 3 lần |
| Ứng dụng nhiều lớp, một tiến trình | Dễ kiểm chứng, chi phí thấp | Không chạy nhiều bản song song |
| Dữ liệu JSON cục bộ | Không cần cơ sở dữ liệu, dễ sao lưu | Chi phí ghi tăng theo dữ liệu; một tiến trình |
| Model giả mặc định khi test | Test tái lập, miễn phí | Phải đo riêng với model thật (chương 5) |
| Luật viết bằng code, có mã và test | Truy được luật nào chặn, đổi luật có test bảo vệ | Luật chỉ chặn được cách nói nó nhận ra |
| Một bảng từ vựng có phiên bản | Không có định nghĩa trùng ở nhiều nơi | Thêm cách nói mới phải sửa bảng và chạy lại test |
| Khoá theo khách và cổng cửa hàng | Đơn giản, đúng trong một tiến trình | Không phải giao dịch phân tán |
| Báo cáo 200 đơn gần nhất | Giới hạn dữ liệu demo | Không phải toàn bộ lịch sử khi vượt 200 đơn |
