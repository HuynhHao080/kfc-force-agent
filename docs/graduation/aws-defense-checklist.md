# Phiếu chuẩn bị quay demo AWS với Haiku

Bảo vệ 23/01/2027. Phân vai dự kiến cho Hào ở cửa sổ khách và Vĩ ở bảng bếp, kiêm đối chiếu bản phát hành.
Đây là phiếu nghiệm thu ca HO-222 trên **web dự phòng** trong [issue #125](https://github.com/HuynhHao080/kfc-force-agent/issues/125).
Buổi bảo vệ dùng Telegram trên AWS làm kênh chính theo [dàn ý bảo vệ](defense-demo.md).

**HO-222 trên web vẫn chờ nghiệm thu.** Trước khi quay, Vĩ cần đối chiếu gói với container `kfc-app` trên host,
mở bảng bếp và chốt số lượt Haiku 4.5 cho nhóm.

- **Phát hành lần 15, mã ứng dụng `8ea9b23`.** Theo [PR #299 của Vĩ](https://github.com/HuynhHao080/kfc-force-agent/pull/299),
  lệnh SSM thành công sau 67 giây và 17/17 phép kiểm HTTPS đạt. Khi [thử lại trên Telegram](#thử-lại-trên-telegram-ở-bản-15),
  Vĩ gửi riêng “dừng” rồi “bắt đầu”. Bot mở lại hội thoại bằng lời mời có sẵn, không gọi Haiku.
- **Lưu ý khi dùng bản 15.** [Hồ sơ phát hành](https://github.com/HuynhHao080/kfc-force-agent/blob/28a5d8d47a4236cbac5f4ded716f6b684fc06b2b/docs/graduation/aws-readiness.md?plain=1#L63)
  ghi nhận tin “bắt đầu” gửi sát một tin khác có thể không được trả lời. Hãy gửi riêng từng tin và đợi bot phản hồi.
  Câu “tiền ship” vẫn có thể thành tên người nhận trên bản này. [Bản sửa #297](https://github.com/HuynhHao080/kfc-force-agent/pull/297)
  vào `main` sau lần phát hành 15. Nếu muốn dừng khi xem lại đơn, bấm **Huỷ chốt đơn**. Nhắn “hủy đơn” rồi bấm
  nút **Đặt đơn** cũ vẫn có thể tạo đơn ([#289](https://github.com/HuynhHao080/kfc-force-agent/issues/289)).
- **Bản 14 ngày 02/01/2027.** Trong [bảy ca thử trên Telegram](#bảy-ca-thử-trên-telegram), bot hỏi lại tên khi khách nhắn
  “Phí Ship Bao Nhiêu”. Nhóm chưa thử câu ngắn “tiền ship” trong lượt đó.
- **Kết quả thử Telegram ngày 01/01/2027 trên các bản trước.** [Biên bản thử tay](https://github.com/HuynhHao080/kfc-force-agent/blob/52045af87bbbc3ca00324db6e3895bb6141f46d3/docs/graduation/aws-readiness.md?plain=1#L96-L106)
  ghi bốn ca địa chỉ lúc 12:09 trên **bản 12**. Sau khi lên **bản 13**, lúc 13:58–13:59, bot hỏi lại tên khi khách hỏi giờ mở cửa
  hoặc nhắn “đúng”, rồi nhận tên “Dũng” và hỏi số điện thoại. Cả hai lượt thử đều dừng trước khi tạo đơn.
  Đến 14:06, CloudWatch chưa ghi nhận lượt gọi Haiku nào trong ngày. Ca gõ liền tên món và nơi giao vẫn chờ thử tay trên bot AWS.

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
$available = $menu.items | Where-Object { $_.isAvailable -is [bool] -and $_.isAvailable }
$pepsi = @($available | Where-Object name -eq 'Pepsi (Lon)')
$sevenUp = @($available | Where-Object name -eq '7Up (Lon)')

if ($health.status -ne 'ok' -or $health.aiProvider -ne 'bedrock' -or $health.catalog -ne 'kfc' `
    -or $health.phase -ne 'graduation-demo' -or $health.paymentsEnabled -isnot [bool] `
    -or $health.paymentsEnabled -or $chat.StatusCode -ne 200 `
    -or $admin.StatusCode -ne 200 -or $staff.StatusCode -ne 401 `
    -or $shop.availability.canPickup -isnot [bool] -or !$shop.availability.canPickup) {
    throw 'Kiểm tra trạng thái web, quyền quản trị hoặc nhận tại quán chưa đạt.'
}
if ($pepsi.Count -ne 1 -or $sevenUp.Count -ne 1) {
    throw 'Cần đúng một Pepsi (Lon) và một 7Up (Lon) còn bán.'
}
foreach ($price in $pepsi[0].price, $sevenUp[0].price) {
    if (($price -isnot [int] -and $price -isnot [long]) -or $price -le 0) {
        throw 'Giá mỗi lon phải là số nguyên dương theo đồng Việt Nam.'
    }
}
if ($pepsi[0].price -ne $sevenUp[0].price) {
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
cùng giá 20.000 ₫. Đây là số liệu ngày 24/12. Chạy lại đoạn kiểm tra trên bản chuẩn bị quay và dùng tổng tiền vừa tính.
API health chưa cho biết model, phiên bản gói hay hạn mức. Vĩ kiểm các mục này ở bước sau.

## Đối chiếu cùng Vĩ

Lượt Haiku ngày 22/12 chạy qua API trên bản `a59c17f`. Nhóm vẫn cần thao tác trực tiếp trên `/chat` và đối chiếu đơn ở bảng bếp.

**Dùng [hồ sơ lần 15 tại `28a5d8d`](https://github.com/HuynhHao080/kfc-force-agent/blob/28a5d8d47a4236cbac5f4ded716f6b684fc06b2b/docs/graduation/aws-readiness.md?plain=1#L31-L67) để đối chiếu với máy chủ.**
[Hàng 15](https://github.com/HuynhHao080/kfc-force-agent/blob/28a5d8d47a4236cbac5f4ded716f6b684fc06b2b/docs/graduation/aws-readiness.md?plain=1#L49) ghi mã ứng dụng `8ea9b23` và S3 VersionId của gói phát hành ngày **02/01/2027 lúc 12:57 (giờ Việt Nam)**.
Lấy SHA-256 đầy đủ ở [dòng `whatsapp-refresh` và `telegram-refresh`](https://github.com/HuynhHao080/kfc-force-agent/blob/28a5d8d47a4236cbac5f4ded716f6b684fc06b2b/docs/graduation/aws-readiness.md?plain=1#L66).

Vĩ cập nhật hồ sơ sau khi phát hành. Tệp `aws-readiness.md` trong mã nguồn `8ea9b23`
mới ghi đến lần 14. Chỉ dùng gói lần 14 khi cần quay lại bản trước.

| Thông tin theo hồ sơ lần 15 | Giá trị cần đối chiếu |
| --- | --- |
| Commit Git | [`8ea9b23`](https://github.com/HuynhHao080/kfc-force-agent/commit/8ea9b230ce9efd33bb16ffa4fa804fd490987fce) |
| SHA-256 gói | `492f063970d34f012b5c8f50632d31582348f52bd5853b2ee9a686545f269d5c` |
| S3 VersionId | `EVx4E1Qv3_JGhg9TXnNCtPiRtLyzHuJR` |
| Đích | `kfc-graduation-pilot`, tài khoản đuôi `0407`, vùng `ap-southeast-1` |

**Lần 15 còn thiếu Image ID trong hồ sơ trên.** [Script phát hành](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/infra/aws/release.sh#L45)
tạo image từ mã nguồn. Tệp `/etc/kfc/release-sha` chỉ ghi SHA-256 của gói. Tag Docker có thể được gắn lại,
nên dù tag và container cùng trỏ tới một image, nhóm vẫn phải kiểm tra kết quả lúc tạo image.

### Tìm đúng bản ghi phát hành

1. Vĩ lấy `SHA256_DAY_DU_TU_HO_SO` từ bảng trên. Nếu có bản mới, lấy cả commit, SHA-256 và S3 VersionId của bản đó.
2. Mở [kết quả JSON của lệnh `release`](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/scripts/aws-deploy.cjs#L177-L183)
   đã lưu. Đối chiếu `artifactVersion` với S3 VersionId và `sha256` với SHA-256 đầy đủ trong hồ sơ.
   Dùng `commandId` **đầy đủ** từ chính kết quả này. [Mã `aa5fb49b…` của lần 15](https://github.com/HuynhHao080/kfc-force-agent/blob/28a5d8d47a4236cbac5f4ded716f6b684fc06b2b/docs/graduation/aws-readiness.md?plain=1#L63)
   chỉ là phần đầu để nhận diện.
3. Tra [lệnh SSM](https://docs.aws.amazon.com/cli/latest/reference/ssm/list-commands.html) theo mã đó trong đúng tài khoản và vùng.
   Với lần 15, mục `Comment` phải là `KFC source release 492f063970d3`. Bỏ qua các lệnh `runtime refresh`
   của Telegram và WhatsApp vì chúng dùng lại image, kể cả khi cùng SHA và VersionId.
4. Mở [kết quả thực thi](https://docs.aws.amazon.com/cli/latest/reference/ssm/get-command-invocation.html) bằng `commandId`
   và `HostId` của stack lúc phát hành. Kiểm tra `Status=Success`, `ResponseCode=0` và xem cả `StandardOutputContent`
   lẫn `StandardErrorContent` trong phiên quản trị. Tìm dòng `/opt/kfc/artifacts/<SHA>.tar.gz: OK` từ
   [bước kiểm tra gói](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/scripts/aws-deploy.cjs#L50-L62).
   Lấy `SHA256_GOI_TU_BUILD` từ tên gói ở dòng này và `IMAGE_ID_TU_BUILD` từ kết quả tạo image ứng dụng của **cùng lần chạy**.
   Lưu cặp này cùng mã lệnh trong hồ sơ nhóm.

Image ID phải có dạng `sha256:` kèm 64 ký tự hex. Không lấy ID của image nền, digest manifest, ID container
hay kết quả `docker inspect` hiện tại điền thay. Nếu log bị cắt, tìm bản ghi đầy đủ đã lưu của lần chạy đó.
Nếu vẫn thiếu bằng chứng, ghi **chờ xác minh** vào #125 và dừng. Không chạy lại lệnh phát hành để lấy log.

### Đối chiếu trên máy chủ

Trong phiên quản trị host đã được phép, thay ba giá trị ở dòng đầu rồi chạy cả khối. Lệnh chỉ đọc thông tin
gói, image, container và năm biến cấu hình. Hai giá trị SHA phải lấy riêng từ hai nguồn ở trên.

```bash
sudo bash -s -- 'SHA256_DAY_DU_TU_HO_SO' 'SHA256_GOI_TU_BUILD' 'IMAGE_ID_TU_BUILD' <<'BASH'
set -euo pipefail

fail() { printf 'FAIL: %s\n' "$1" >&2; exit 1; }

sha=${1:-}
build_sha=${2:-}
build_image=${3:-}
[[ $sha =~ ^[0-9a-f]{64}$ ]] || fail 'Cần SHA-256 gồm 64 ký tự hex viết thường.'
if [[ -z $build_sha || $build_sha == SHA256_GOI_TU_BUILD || -z $build_image || $build_image == IMAGE_ID_TU_BUILD ]]; then
  printf '%s\n' 'verification=PENDING' 'Thiếu SHA gói hoặc Image ID từ bản ghi build.'
  exit 2
fi
[[ $build_sha == "$sha" ]] || fail 'Bản ghi build thuộc gói khác.'
[[ $build_image =~ ^sha256:[0-9a-f]{64}$ ]] || fail 'Cần Image ID đầy đủ từ bản ghi build.'

marker=$(cat /etc/kfc/release-sha) || fail 'Không đọc được release marker.'
[[ $marker == "$sha" ]] || fail 'Release marker lệch SHA trong hồ sơ.'

archive="/opt/kfc/artifacts/$sha.tar.gz"
printf '%s  %s\n' "$sha" "$archive" | sha256sum --check --status \
  || fail 'Không đọc được gói hoặc checksum lệch.'

tag_image=$(docker image inspect --format '{{.Id}}' "kfc-force-agent:$sha") \
  || fail 'Không tìm thấy image được gắn tag theo SHA của gói.'
[[ $tag_image == "$build_image" ]] || fail 'Tag phát hành trỏ tới image khác bản build.'

format='{{.Id}} {{.Image}} {{.State.Running}} {{.State.StartedAt}}'
before=$(docker container inspect --format "$format" kfc-app) \
  || fail 'Không đọc được trạng thái kfc-app.'
read -r container_id running_image running started_at <<<"$before"
[[ $container_id =~ ^[0-9a-f]{64}$ && $running == true && -n $started_at ]] \
  || fail 'kfc-app chưa chạy hoặc thiếu thông tin container.'
[[ $running_image == "$build_image" ]] || fail 'kfc-app chạy image khác bản build.'

docker exec "$container_id" node -e '
  const expected = {
    AI_PROVIDER: "bedrock",
    AWS_REGION: "ap-southeast-1",
    BEDROCK_MODEL_ID: "global.anthropic.claude-haiku-4-5-20251001-v1:0",
    KFC_AGENT_MODE: "tools",
    BEDROCK_DAILY_REQUEST_LIMIT: "40",
  };
  for (const [name, value] of Object.entries(expected)) {
    if (process.env[name] !== value) {
      console.error(name + " lệch cấu hình dự kiến");
      process.exitCode = 1;
    }
  }
' || fail 'Kiểm tra lại provider, vùng, model, chế độ agent và hạn mức ngày.'

after=$(docker container inspect --format "$format" kfc-app) \
  || fail 'Không đọc lại được trạng thái kfc-app.'
marker_after=$(cat /etc/kfc/release-sha) || fail 'Không đọc lại được release marker.'
tag_after=$(docker image inspect --format '{{.Id}}' "kfc-force-agent:$sha") \
  || fail 'Không đọc lại được image theo tag phát hành.'
[[ $before == "$after" && $marker_after == "$sha" && $tag_after == "$build_image" ]] \
  || fail 'Bản chạy thay đổi trong lúc kiểm tra.'

printf 'checked_at_utc=%s\n' "$(date -u +%FT%TZ)"
printf 'release_sha=%s\nimage_id=%s\ncontainer_started_at=%s\n' "$sha" "$running_image" "$started_at"
printf '%s\n' 'provider=bedrock' 'region=ap-southeast-1' \
  'model=global.anthropic.claude-haiku-4-5-20251001-v1:0' 'agent_mode=tools' 'daily_limit=40' 'verification=PASS'
BASH
```

- `verification=PASS` chỉ có giá trị khi cặp SHA và Image ID đến từ bản ghi độc lập ở bước 4.
  Ghi vào #125 thời điểm kiểm tra, `release_sha`, `image_id`, `container_started_at`, năm giá trị cấu hình,
  commit Git, S3 VersionId và tham chiếu đến bản ghi build. Không đăng toàn bộ log hay biến môi trường.
- Nếu thiếu bằng chứng (`verification=PENDING`), có lỗi hoặc không thấy `verification=PASS`, ghi lý do vào #125
  và dừng trước bước gửi tin.

## Chốt lượt Haiku trước khi gửi tin

Mở lại `/chat` và kiểm tra [dòng hạn mức](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/src/components/storefront/assistant-usage.tsx#L5-L15).
Khi còn lượt cho web, ghi số hiện trên dòng **AI còn …/40 lượt hôm nay**. Đây là hạn mức chung của web, Telegram và WhatsApp,
đặt lại lúc 00:00 UTC, tức 07:00 giờ Việt Nam. Khi còn [16 lượt trở xuống](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/src/lib/web-chat-budget.ts#L6-L10),
[máy chủ chặn tin mới cần AI trên web](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/src/lib/server/web-chat-limit.ts#L15-L20).
Các nút chọn món và xác nhận vẫn dùng được.

Một tin đổi món ở [chế độ tools](https://github.com/HuynhHao080/kfc-force-agent/blob/8ea9b230ce9efd33bb16ffa4fa804fd490987fce/src/lib/agent/tool-agent/agent.ts#L81) có thể gọi model tối đa bốn lần.
Để dành đủ 16 lượt cho hai kênh nhắn tin, nhóm nên bắt đầu khi còn ít nhất 20/40 lượt.
Ví dụ, 18 lượt vẫn trên ngưỡng chặn chung, nhưng sau bốn lần gọi có thể chỉ còn 14.

Chỉ gửi **một tin đổi món** sau khi Vĩ xác nhận đúng bản chạy, mở được bảng bếp và chốt số lượt cho phép.
Nếu chưa đọc được hạn mức, thông số lệch hoặc web báo hết lượt, dừng phần AI và ghi lý do.
Đối chiếu số lượt gọi thực tế trong log của phiên thử vì các kênh khác cũng dùng chung hạn mức.

## Thứ tự quay ca HO-222

1. Mở `/chat` trong phiên khách mới. Vĩ đăng nhập `/admin` ở cửa sổ khác trước khi quay và mở **Bảng bếp**.
2. Thêm 2 Pepsi (Lon) từ thực đơn, gửi đúng một câu “đổi pepsi thành 7up lon nha”. Quay thẻ đề xuất và giỏ
   còn 2 Pepsi. Nếu đề xuất sai món hoặc sai số lượng, dừng trước nút xác nhận và ghi lỗi.
3. Bấm **Xác nhận thao tác**. Quay giỏ còn đúng 2 7Up. Kiểm tra câu trả lời chỉ có một dòng **Tổng cộng**,
   khớp với giỏ và `ExpectedPickupTotalVnd` vừa tính. Nếu lệch, dừng trước khi chốt đơn.
   Bấm **Chốt đơn**, chọn **Tự đến lấy** và nhập dữ liệu thử. Ở bước **Xem lại đơn**, kiểm món và tổng,
   đánh dấu đã kiểm tra rồi bấm **Xác nhận đặt đơn** một lần. Ghi mã đơn bên khách.
4. Tìm cùng mã ở **Chờ chuẩn bị** (`CONFIRMED`), kiểm đúng một thẻ và đủ 2 7Up. Bấm **Mở chi tiết đơn**
   để đối chiếu tổng tiền. Đến đây là đủ cho ca #125. Nếu bảng bếp chậm, chờ một nhịp đồng bộ hoặc bấm
   **Làm mới bảng bếp**.

Nếu mất kết nối sau khi bấm đặt đơn, giữ nguyên phiên khách và chờ trang tự tra cứu.
Nếu trang chưa xác định được đơn đã lưu hay chưa, bấm **Kiểm tra đơn vừa gửi**. Nút này chỉ tra cứu.
Khi tìm thấy đơn, dùng mã đó để đối chiếu với bếp. Nếu chưa thấy, kiểm **Đơn của tôi** và bảng bếp cùng Vĩ,
dừng lượt quay trước khi quyết định gửi lại.

**Ghi vào hồ sơ nhóm sau khi quay.** Ngày giờ, commit, SHA gói, VersionId, image, model và số lượt gọi, mã đơn,
ảnh thẻ đề xuất, giỏ trước và sau xác nhận, mã đơn khách và thẻ bếp. Che thông tin liên hệ và tài khoản trên ảnh.
Nếu mạng gián đoạn, dùng đoạn quay đã lưu. Ảnh từ [diễn tập local](https://github.com/HuynhHao080/kfc-force-agent/pull/159) có thể minh họa luồng giao diện với chú thích
model giả và dữ liệu thử.

## Bảy ca thử trên Telegram

Theo [biên bản của Vĩ trong #296](https://github.com/HuynhHao080/kfc-force-agent/blob/cd90fcc16e7f6ea3564e659aef2805ab3202fe8a/docs/graduation/aws-readiness.md?plain=1#L105-L115), nhóm thử từng ca một lần trên Telegram Web
với bot AWS bản 14 (`b10fe5b`) ngày 02/01/2027. Nhóm chọn nhận tại quán và không tạo đơn.

| Giờ Việt Nam | Thao tác | Kết quả quan sát |
| --- | --- | --- |
| 11:52 | Nhắn “Phí Ship Bao Nhiêu” khi bot hỏi tên | Bot hỏi lại tên người nhận và không lưu câu hỏi. |
| 11:52 | Nhắn “dung” ở bước nhập tên | Bot hiện ba nút để hỏi khách tên Dung hay muốn ngừng nhận tin. Khách vẫn nhận tin. |
| 11:53 | Nhập tên “Lan”, rồi nhắn “dung” khi bot hỏi số điện thoại | Bot hỏi lại bằng nút và giữ nguyên đơn nháp. |
| 11:53–11:54 | Khi xem lại đơn, chọn **Đổi tên người nhận** rồi bấm **Tên là Dung** từ tin cũ | Bot báo nút đã cũ và giữ nguyên thông tin người nhận. |
| 11:54 | Nhắn “Dung” rồi bấm **Tên là Dung** trong tin mới | Tên người nhận đổi thành Dung, giá giữ nguyên. |
| 11:54 | Nhắn “dung” rồi “dừng” liên tiếp khi xem lại đơn | Bot trả lời một lần rồi ngừng gửi tin. |
| 11:55 | Nhắn “bắt đầu” | Bot mở lại hội thoại và giữ nguyên giỏ. Câu trả lời do AI viết còn thiếu tự nhiên. |

CloudWatch ghi nhận **một lượt gọi Haiku** cho tin “bắt đầu” (8.075 token vào, 53 token ra).
Sau buổi thử, nhóm đã gộp [bản sửa #298](https://github.com/HuynhHao080/kfc-force-agent/pull/298) vào `main`
để bot dùng lời mời có sẵn khi khách mở lại hội thoại.

## Thử lại trên Telegram ở bản 15

Theo [biên bản của Vĩ trong #299](https://github.com/HuynhHao080/kfc-force-agent/blob/28a5d8d47a4236cbac5f4ded716f6b684fc06b2b/docs/graduation/aws-readiness.md?plain=1#L114-L119), ngày 02/01/2027
nhóm thử lại trên Telegram Web với bot AWS bản 15 (`8ea9b23`).

| Giờ Việt Nam | Tin nhắn | Kết quả quan sát |
| --- | --- | --- |
| 13:00 | “dừng” | Bot báo đã ngừng nhận tin. |
| 13:01 | “bắt đầu” | Bot gửi lời mời có sẵn kèm hai nút **Xem thực đơn** và **Giỏ hàng**. |

Đến 13:03, CloudWatch chưa ghi nhận lượt gọi Haiku nào cho hai tin này. Nhóm chưa bấm **Giỏ hàng** để kiểm tra nội dung
và chưa thử lại trên WhatsApp do Meta đang chặn tin trả lời. Ca HO-222 trên web vẫn chờ đối chiếu gói và image trên máy chủ.
