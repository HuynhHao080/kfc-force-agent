# Phiếu chuẩn bị quay demo AWS với Haiku

Bảo vệ 23/01/2027. Phân vai dự kiến cho Hào ở cửa sổ khách và Vĩ ở bảng bếp, kiêm đối chiếu bản phát hành.
Đây là cảnh ngắn HO-222 trong [issue #125](https://github.com/HuynhHao080/kfc-force-agent/issues/125).
Kịch bản video đầy đủ và cảnh máy chủ chặn AI ở [dàn ý bảo vệ](defense-demo.md).

## Kiểm tra trước khi quay

Chạy đoạn dưới trong PowerShell 7 trên mạng sẽ dùng khi trình bày. Các yêu cầu đều là GET công khai.

```powershell
$origin = 'https://d3vnu4o5596hsb.cloudfront.net'
$health = Invoke-RestMethod "$origin/api/health" -TimeoutSec 12 -ErrorAction Stop
$menu = Invoke-RestMethod "$origin/api/menu" -TimeoutSec 12 -ErrorAction Stop
$shop = Invoke-RestMethod "$origin/api/shop" -TimeoutSec 12 -ErrorAction Stop
$chat = Invoke-WebRequest "$origin/chat" -TimeoutSec 12 -ErrorAction Stop
$admin = Invoke-WebRequest "$origin/admin" -TimeoutSec 12 -ErrorAction Stop
$staff = Invoke-WebRequest "$origin/api/admin/orders" -TimeoutSec 12 -SkipHttpErrorCheck -ErrorAction Stop
$pepsi = @($menu.items | Where-Object { $_.name -eq 'Pepsi (Lon)' -and $_.isAvailable })
$sevenUp = @($menu.items | Where-Object { $_.name -eq '7Up (Lon)' -and $_.isAvailable })

if ($health.status -ne 'ok' -or $health.aiProvider -ne 'bedrock' -or $chat.StatusCode -ne 200 `
    -or $admin.StatusCode -ne 200 -or $staff.StatusCode -ne 401 -or $shop.availability.canPickup -ne $true) {
    throw 'Kiểm tra trạng thái web, quyền quản trị hoặc nhận tại quán chưa đạt.'
}
if ($pepsi.Count -ne 1 -or $sevenUp.Count -ne 1 -or $pepsi[0].price -le 0 `
    -or $pepsi[0].price -ne $sevenUp[0].price) {
    throw 'Kiểm tra lại món còn bán và giá của ca HO-222 trước khi quay.'
}

[pscustomobject]@{
    CheckedAt = Get-Date -Format 'yyyy-MM-dd HH:mm:ss K'
    Health = $health.status
    Provider = $health.aiProvider
    Chat = $chat.StatusCode
    Admin = $admin.StatusCode
    AdminOrdersWithoutLogin = $staff.StatusCode
    Pickup = $shop.availability.canPickup
    PepsiVnd = $pepsi[0].price
    SevenUpVnd = $sevenUp[0].price
    ExpectedPickupTotalVnd = 2 * $sevenUp[0].price
}
```

Lần kiểm ngày **23/12/2026** đi qua đủ các trang. Health trả `ok`, provider `bedrock`, trang khách và admin
trả 200, API đơn quản trị trả 401 khi chưa đăng nhập. Nhận tại quán đang bật, Pepsi (Lon) và 7Up (Lon)
cùng giá 20.000 ₫. Health chỉ cho biết provider, nên model, phiên bản và hạn mức cần kiểm ở phần dưới.

## Đối chiếu cùng Vĩ

- Hồ sơ 22/12 ghi commit `a59c17f`, gói `2138d389…`, S3 VersionId `aUGLwI_V0H.YjqjRYgU_ZgcxAFYgX27b`,
  stack `kfc-graduation-pilot` tại `ap-southeast-1` và profile model `global.anthropic.claude-haiku-4-5-20251001-v1:0`.
  Lượt Haiku hôm đó qua API, kết quả nằm trong [hồ sơ phát hành](aws-readiness.md#đổi-sang-tài-khoản-của-vino-ngày-19122026).
- Vĩ dùng tài khoản quản lý stack (đuôi `0407`) và hồ sơ lệnh phát hành để lấy SHA-256 đầy đủ và S3 VersionId.
  Có thể xem lại kết quả lệnh qua [SSM GetCommandInvocation](https://docs.aws.amazon.com/cli/latest/reference/ssm/get-command-invocation.html).
  Lệnh cũ báo thành công chỉ ghi nhận kết quả tại thời điểm phát hành.
- Trong phiên quản trị host đã được phép, đối chiếu `sudo cat /etc/kfc/release-sha` với SHA-256 của gói,
  rồi so `sudo docker inspect --format '{{.Image}} {{.State.Running}}' kfc-app` với ID từ
  `sudo docker image inspect --format '{{.Id}}' kfc-force-agent:<SHA-256-gói>` và trạng thái `true`.
  Ghi commit Git, SHA gói, VersionId và image ID theo các cột riêng. Bước đọc host vẫn chờ Vĩ.
- Trước lượt quay, Vĩ đối chiếu `BEDROCK_MODEL_ID`, `BEDROCK_DAILY_REQUEST_LIMIT` của bản chạy và số lượt còn lại trong ngày UTC.
  Một tin nhắn có thể sinh nhiều lượt gọi model. Chốt phạm vi lượt chạy với Vĩ trước khi gửi tin,
  rồi ghi số lượt và model quan sát được sau khi quay.

## Thứ tự quay ca HO-222

1. Mở `/chat` trong phiên khách mới. Vĩ đăng nhập `/admin` ở cửa sổ khác trước khi quay và mở **Bảng bếp**.
2. Thêm 2 Pepsi (Lon) từ thực đơn, gửi đúng một câu “đổi pepsi thành 7up lon nha”. Quay thẻ đề xuất và giỏ
   còn 2 Pepsi. Nếu đề xuất sai món hoặc sai số lượng, dừng trước nút xác nhận và ghi lỗi.
3. Bấm **Xác nhận thao tác**. Quay giỏ còn đúng 2 7Up, đối chiếu tổng với giá vừa kiểm.
   Chốt đơn nhận tại quán bằng dữ liệu thử đã chốt trước và ghi mã đơn bên khách.
4. Tìm cùng mã ở **Chờ chuẩn bị**, kiểm đúng một thẻ và đủ 2 7Up. Bấm **Mở chi tiết đơn** để đối chiếu tổng.
   Chuyển **Đang chuẩn bị** rồi **Sẵn sàng nhận**, chờ phía khách hiện từng trạng thái. Nếu bảng bếp chậm,
   chờ một nhịp đồng bộ hoặc bấm **Làm mới bảng bếp**. Nếu nút đặt đơn mất phản hồi, tra đơn theo phiên
   và kiểm bảng bếp trước khi bấm lại.

**Ghi vào hồ sơ nhóm sau khi quay.** Ngày giờ, commit, SHA gói, VersionId, image, model và số lượt gọi, mã đơn,
ảnh thẻ đề xuất, giỏ trước và sau xác nhận, mã đơn khách và thẻ bếp. Che thông tin liên hệ và tài khoản trên ảnh.
Nếu mạng gián đoạn, dùng đoạn quay đã lưu. Ảnh từ [diễn tập local](https://github.com/HuynhHao080/kfc-force-agent/pull/159) có thể minh họa luồng giao diện với chú thích
model giả và dữ liệu thử.
