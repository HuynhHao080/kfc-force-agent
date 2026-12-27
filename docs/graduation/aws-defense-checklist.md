# Phiếu chuẩn bị quay demo AWS với Haiku

Bảo vệ 23/01/2027. Phân vai dự kiến cho Hào ở cửa sổ khách và Vĩ ở bảng bếp, kiêm đối chiếu bản phát hành.
Đây là phiếu nghiệm thu ca HO-222 trên **web dự phòng** trong [issue #125](https://github.com/HuynhHao080/kfc-force-agent/issues/125).
Buổi bảo vệ dùng Telegram trên AWS làm kênh chính theo [dàn ý bảo vệ](defense-demo.md).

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

Lần kiểm ngày **24/12/2026 lúc 17:24 (giờ Việt Nam)** đi qua đủ các trang. Health trả `ok`, provider `bedrock`, trang khách và admin
trả 200, API đơn quản trị trả 401 khi chưa đăng nhập. Nhận tại quán đang bật, Pepsi (Lon) và 7Up (Lon)
cùng giá 20.000 ₫. Đây là kết quả trước lần phát hành 25/12. Chạy lại đoạn kiểm tra trên bản chuẩn bị quay.
Health chỉ cho biết provider, nên model, phiên bản và hạn mức cần kiểm ở phần dưới.

## Đối chiếu cùng Vĩ

Lượt Haiku ngày 22/12 chạy qua API trên bản `a59c17f`. Bản đối chiếu cho buổi diễn tập lấy từ
[hồ sơ phát hành lần 7](https://github.com/HuynhHao080/kfc-force-agent/blob/46c1253fbcb8f9428a7501043a1d93b6f729d153/docs/graduation/aws-readiness.md?plain=1#L29-L49), ngày 25/12/2026 lúc 14:06 (giờ Việt Nam).
Đọc commit và S3 VersionId ở dòng số 7 của bảng. SHA-256 đầy đủ nằm ở dòng ghi gói lần 7 dùng cho `whatsapp-refresh` và `telegram-refresh`.
Web và Telegram dùng chung gói. Vĩ vẫn cần xác nhận gói và image thực tế trên host.

| Thông tin trong hồ sơ ngày 25/12 | Giá trị |
| --- | --- |
| Commit Git | `c44b058` |
| SHA-256 gói | `d3a4bf132b272885ff5678ef737063c7f49e11ea3c7d7b2c053d424066555851` |
| S3 VersionId | `4NBvYteb6Q9u45jkQi45Wcr49SvcgCPk` |
| Đích | `kfc-graduation-pilot`, tài khoản đuôi `0407`, vùng `ap-southeast-1` |

1. Vĩ kiểm tra hồ sơ của lần phát hành gần nhất. Nếu có bản mới, dùng **commit, SHA-256 đầy đủ và S3 VersionId của cùng lần phát hành**.
   Có thể xem lại kết quả phát hành qua [SSM GetCommandInvocation](https://docs.aws.amazon.com/cli/latest/reference/ssm/get-command-invocation.html).
2. Trong phiên quản trị host đã được phép, Vĩ thay `SHA256_DAY_DU_TU_HO_SO` bằng SHA-256 đầy đủ từ hồ sơ
   rồi chạy cả khối lệnh. Lệnh chỉ đọc file đánh dấu bản phát hành, gói, trạng thái Docker và ba biến cấu hình
   cần đối chiếu. Chỉ ghi kết quả khi thấy `verification=PASS`. Nếu báo lỗi, ghi bước bị lệch.

```bash
sudo bash -s -- 'SHA256_DAY_DU_TU_HO_SO' <<'BASH'
set -euo pipefail

fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }

sha=${1:-}
[[ $sha =~ ^[0-9a-f]{64}$ ]] || fail 'Cần SHA-256 gồm 64 ký tự hex viết thường.'
marker=$(cat /etc/kfc/release-sha) || fail 'Không đọc được release marker.'
[[ $marker == "$sha" ]] || fail 'Release marker lệch SHA trong hồ sơ.'

archive="/opt/kfc/artifacts/$sha.tar.gz"
printf '%s  %s\n' "$sha" "$archive" | sha256sum --check --status \
  || fail 'Không đọc được gói hoặc checksum lệch.'

image_id=$(docker image inspect --format '{{.Id}}' "kfc-force-agent:$sha") \
  || fail 'Không tìm thấy image được gắn tag theo SHA của gói.'
[[ $image_id =~ ^sha256:[0-9a-f]{64}$ ]] || fail 'Image ID không hợp lệ.'

format='{{.Id}} {{.Image}} {{.State.Running}} {{.State.StartedAt}}'
before=$(docker container inspect --format "$format" kfc-app) \
  || fail 'Không đọc được trạng thái kfc-app.'
read -r container_id running_image running started_at <<<"$before"
[[ $container_id =~ ^[0-9a-f]{64}$ && $running_image == "$image_id" && $running == true && -n $started_at ]] \
  || fail 'kfc-app chưa chạy hoặc đang dùng image khác.'

docker exec "$container_id" node -e '
  const expected = {
    AI_PROVIDER: "bedrock",
    AWS_REGION: "ap-southeast-1",
    BEDROCK_MODEL_ID: "global.anthropic.claude-haiku-4-5-20251001-v1:0",
  };
  for (const [name, value] of Object.entries(expected)) {
    if (process.env[name] !== value) {
      console.error(name + " lệch cấu hình dự kiến");
      process.exitCode = 1;
    }
  }
' || fail 'Provider, vùng hoặc model không khớp.'

after=$(docker container inspect --format "$format" kfc-app) \
  || fail 'Không đọc lại được trạng thái kfc-app.'
marker_after=$(cat /etc/kfc/release-sha) || fail 'Không đọc lại được release marker.'
[[ $before == "$after" && $marker_after == "$sha" ]] \
  || fail 'Bản chạy thay đổi trong lúc kiểm tra.'

printf 'checked_at_utc=%s\n' "$(date -u +%FT%TZ)"
printf 'release_sha=%s\nimage_id=%s\ncontainer_started_at=%s\n' "$sha" "$image_id" "$started_at"
printf '%s\n' 'provider=bedrock' 'region=ap-southeast-1' \
  'model=global.anthropic.claude-haiku-4-5-20251001-v1:0' 'verification=PASS'
BASH
```

Ghi kèm commit Git và S3 VersionId từ **cùng hồ sơ phát hành**. Kết quả trên host xác nhận gói và container,
còn commit và VersionId được đối chiếu với hồ sơ.

3. Chốt với Vĩ số lượt còn lại trong ngày UTC và phạm vi cho buổi thử. Ca đề xuất dùng một phiên khách,
   một tin đổi món và tối đa bốn lượt gọi model trên bản vừa đối chiếu. Dừng nếu SHA hoặc model lệch, chưa có lượt được duyệt,
   hoặc Vĩ chưa mở phiên bảng bếp. Ghi model và số lượt thật từ log sau khi thử.

Hồ sơ đã ghi thông tin gói. Nhóm còn chờ Vĩ kiểm trực tiếp trên host và thử ca HO-222 trên giao diện web.

## Thứ tự quay ca HO-222

1. Mở `/chat` trong phiên khách mới. Vĩ đăng nhập `/admin` ở cửa sổ khác trước khi quay và mở **Bảng bếp**.
2. Thêm 2 Pepsi (Lon) từ thực đơn, gửi đúng một câu “đổi pepsi thành 7up lon nha”. Quay thẻ đề xuất và giỏ
   còn 2 Pepsi. Nếu đề xuất sai món hoặc sai số lượng, dừng trước nút xác nhận và ghi lỗi.
3. Bấm **Xác nhận thao tác**. Quay giỏ còn đúng 2 7Up, đối chiếu tổng với giá vừa kiểm.
   Chốt đơn nhận tại quán bằng dữ liệu thử đã chốt trước và ghi mã đơn bên khách.
4. Tìm cùng mã ở **Chờ chuẩn bị** (`CONFIRMED`), kiểm đúng một thẻ và đủ 2 7Up. Bấm **Mở chi tiết đơn**
   để đối chiếu tổng tiền. Đến đây là đủ cho ca #125. Nếu bảng bếp chậm, chờ một nhịp đồng bộ hoặc bấm
   **Làm mới bảng bếp**. Nếu nút đặt đơn mất phản hồi, kiểm lịch sử đơn ở phiên khách và kiểm bảng bếp trước khi bấm lại.

**Ghi vào hồ sơ nhóm sau khi quay.** Ngày giờ, commit, SHA gói, VersionId, image, model và số lượt gọi, mã đơn,
ảnh thẻ đề xuất, giỏ trước và sau xác nhận, mã đơn khách và thẻ bếp. Che thông tin liên hệ và tài khoản trên ảnh.
Nếu mạng gián đoạn, dùng đoạn quay đã lưu. Ảnh từ [diễn tập local](https://github.com/HuynhHao080/kfc-force-agent/pull/159) có thể minh họa luồng giao diện với chú thích
model giả và dữ liệu thử.
