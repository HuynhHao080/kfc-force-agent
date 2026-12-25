import type { Metadata } from "next";
import { RETENTION_DAYS } from "@/lib/privacy/retention";

/**
 * Chính sách quyền riêng tư công khai (Meta cần URL này để publish app WhatsApp; Telegram yêu cầu bot có chính sách
 * riêng, C-TG-1). Nội dung phải khớp với những gì hệ thống thật sự làm: docs/compliance.md mục C-DP và 6.1b, notices.ts,
 * erasure-service.ts, retention.ts. Đổi trang này thì sửa cả docs/graduation/participant-consent.md.
 * "KFC" chỉ xuất hiện trong câu miễn trừ và câu ghi nguồn thực đơn (C-BR).
 */
export const metadata: Metadata = {
  title: "Chính sách quyền riêng tư · Force Agent Demo",
  description: "Force Agent Demo thu thập dữ liệu gì, dùng để làm gì, lưu bao lâu và cách bạn xóa dữ liệu của mình.",
};

const UPDATED = "25/12/2026";

export default function PrivacyPage() {
  return (
    <main className="policy-page">
      <header>
        <p className="eyebrow">Force Agent Demo</p>
        <h1>Chính sách quyền riêng tư</h1>
        <p className="policy-meta">Cập nhật ngày {UPDATED}</p>
      </header>

      <section aria-labelledby="about">
        <h2 id="about">Force Agent Demo là gì</h2>
        <p>
          Force Agent Demo là trợ lý đặt món thử nghiệm qua WhatsApp, Telegram và website demo của một dự án khóa luận
          tốt nghiệp. Đây không phải kênh chính thức của KFC Việt Nam. Thực đơn và giá chỉ để tham khảo, lấy từ website
          công khai của KFC Việt Nam. Dịch vụ không thu tiền và không giao hàng thật.
        </p>
        <p>
          Trên WhatsApp và Telegram, chỉ những người từ 18 tuổi trở lên, đã đồng ý tham gia thử nghiệm bằng văn bản, mới
          nhắn tin được với Force Agent Demo. Tin nhắn từ người khác không được lưu và không được trả lời.
        </p>
      </section>

      <section aria-labelledby="collect">
        <h2 id="collect">Dữ liệu chúng tôi thu thập</h2>
        <div className="policy-table" role="region" aria-labelledby="collect" tabIndex={0}>
          <table>
            <thead>
              <tr><th scope="col">Dữ liệu</th><th scope="col">Dùng để</th></tr>
            </thead>
            <tbody>
              <tr><td>Nếu bạn dùng WhatsApp: số WhatsApp và tên hiển thị WhatsApp</td><td>Trả lời bạn và báo trạng thái đơn thử nghiệm</td></tr>
              <tr><td>Nếu bạn dùng Telegram: tên hiển thị và mã cuộc trò chuyện Telegram (chat ID). Bot không tự biết số điện thoại của bạn; bot chỉ nhận số khi bạn nhắn số hoặc bấm nút chia sẻ số lúc chốt đơn</td><td>Trả lời bạn và báo trạng thái đơn thử nghiệm</td></tr>
              <tr><td>Nội dung tin nhắn và các nút bạn bấm</td><td>Hiểu bạn muốn đặt món gì, đề xuất giỏ hàng để bạn xác nhận</td></tr>
              <tr><td>Giỏ hàng và đơn thử nghiệm: món, số lượng, tổng tiền tham khảo, quán demo bạn chọn</td><td>Đưa đơn lên bảng bếp của bản demo</td></tr>
              <tr><td>Tên người nhận, số điện thoại, địa chỉ (chỉ khi bạn chọn giao hàng), ghi chú đơn</td><td>Hoàn tất bước chốt đơn thử nghiệm</td></tr>
              <tr><td>Trên Telegram, chỉ khi bạn bấm &ldquo;Lưu cho lần sau&rdquo;: tên người nhận, số điện thoại, địa chỉ và quán của đơn vừa đặt</td><td>Điền sẵn khi bạn chốt đơn lần sau</td></tr>
              <tr><td>Trên Telegram, chỉ khi bạn tự gửi vị trí ở bước chọn quán, bằng nút &ldquo;Gửi vị trí của tôi&rdquo; hoặc từ menu của Telegram: vị trí bạn gửi. Đây là dữ liệu cá nhân nhạy cảm; không muốn gửi thì bạn chọn quán theo khu vực. Vị trí gửi lúc khác không được dùng và không được lưu</td><td>Tìm các quán demo gần bạn: chỉ dùng một lần để tính khoảng cách rồi bỏ, không lưu và không gửi cho mô hình AI. Hệ thống chỉ ghi lại rằng bạn đã gửi và gửi lúc nào</td></tr>
              <tr><td>Nhật ký kỹ thuật, trong đó số điện thoại (ví dụ +84******123) và mã Telegram đã được che</td><td>Phát hiện lỗi và kiểm tra hệ thống tuân thủ quy định; nhật ký không ghi nội dung tin nhắn</td></tr>
              <tr><td>Trên website demo: một cookie phiên</td><td>Giữ giỏ hàng và cuộc trò chuyện của bạn; không có cookie quảng cáo hay theo dõi</td></tr>
            </tbody>
          </table>
        </div>
        <p>
          Chúng tôi <strong>không</strong> hỏi và không lưu số thẻ, số tài khoản ngân hàng, số CCCD, mật khẩu hay mã OTP.
          Nếu bạn lỡ gửi, hệ thống che phần đó trước khi lưu và trước khi chuyển cho mô hình AI. Chúng tôi cũng không thu
          email hay ngày sinh của bạn.
        </p>
      </section>

      <section aria-labelledby="use">
        <h2 id="use">Chúng tôi dùng dữ liệu thế nào</h2>
        <ul>
          <li>Trả lời tin nhắn và xử lý đơn thử nghiệm của bạn.</li>
          <li>Để thành viên nhóm (đóng vai nhân viên cửa hàng) trả lời khi bạn gõ &ldquo;gặp nhân viên&rdquo;, và xem lại cuộc trò chuyện khi cần hỗ trợ hoặc kiểm tra chất lượng thử nghiệm.</li>
          <li>Đánh giá hệ thống trong báo cáo khóa luận. Báo cáo chỉ dùng số liệu tổng hợp và đoạn trích đã bỏ tên, số điện thoại và địa chỉ.</li>
        </ul>
        <p>
          Chúng tôi không bán dữ liệu, không dùng cho quảng cáo và không chia sẻ cho bên nào ngoài các bên xử lý nêu ở mục
          dưới đây.
        </p>
      </section>

      <section aria-labelledby="processors">
        <h2 id="processors">Bên xử lý dữ liệu</h2>
        <ul>
          <li>
            <strong>Meta (WhatsApp Business Platform)</strong> chuyển tin nhắn giữa bạn và Force Agent Demo. Meta có thể
            lưu tin nhắn tại trung tâm dữ liệu ngoài Việt Nam theo điều khoản của Meta; nhóm không kiểm soát việc lưu trữ
            phía Meta.
          </li>
          <li>
            <strong>Telegram</strong> chuyển tin nhắn nếu bạn dùng bot Telegram. Cuộc trò chuyện với bot được lưu trên
            máy chủ của Telegram, không mã hóa đầu cuối, theo chính sách của Telegram; nhóm không kiểm soát việc lưu trữ
            phía Telegram. Tin vị trí bạn gửi cũng nằm trong cuộc trò chuyện này tới khi bạn tự xóa tin vị trí đó.
          </li>
          <li>
            <strong>Amazon Web Services (AWS)</strong> chạy máy chủ cho WhatsApp, bot Telegram và website demo tại vùng
            Singapore; dữ liệu nằm trên ổ đĩa được mã hóa. Dịch vụ Amazon Bedrock chạy mô hình AI Claude (của Anthropic) để đọc tin nhắn đã được che dữ
            liệu nhạy cảm và soạn câu trả lời. Yêu cầu gửi tới mô hình có thể được xử lý ở vùng AWS khác ngoài Singapore.
          </li>
        </ul>
        <p>
          Mô hình AI chỉ đề xuất; giá và tổng tiền do máy chủ tính, và giỏ hàng chỉ thay đổi khi bạn bấm nút xác nhận.
        </p>
      </section>

      <section aria-labelledby="retention">
        <h2 id="retention">Chúng tôi lưu dữ liệu bao lâu</h2>
        <ul>
          <li>{`Tin nhắn và ngữ cảnh trò chuyện trên WhatsApp và Telegram: tối đa ${RETENTION_DAYS} ngày kể từ tin nhắn cuối cùng của bạn.`}</li>
          <li>Thông tin nhận hàng bạn đã bấm &ldquo;Lưu cho lần sau&rdquo; trên Telegram: xóa cùng lúc với tin nhắn, hoặc sớm hơn khi bạn bấm &ldquo;Xóa thông tin đã lưu&rdquo; ở bước chốt đơn.</li>
          <li>Trên website demo chưa có lệnh xóa hay lịch xóa tự động: cuộc trò chuyện được giữ tới khi dự án kết thúc.</li>
          <li>Đơn thử nghiệm: tới khi dự án kết thúc; trên WhatsApp và Telegram, bạn xóa thông tin cá nhân trong đơn sớm hơn bằng lệnh bên dưới.</li>
          <li>
            Khi dự án kết thúc, nhóm gỡ số WhatsApp và bot Telegram thử nghiệm, rồi xóa dữ liệu của người tham gia trên máy
            chủ.
          </li>
        </ul>
      </section>

      <section aria-labelledby="rights">
        <h2 id="rights">Quyền của bạn</h2>
        <p>Bạn gõ các lệnh sau ngay trong cuộc trò chuyện WhatsApp hoặc Telegram:</p>
        <ul>
          <li>
            <strong>&ldquo;xóa dữ liệu&rdquo;</strong>: sau khi bạn bấm xác nhận, hệ thống xóa lịch sử trò chuyện,
            thông tin nhận hàng, giỏ hàng và gợi ý từ đơn cũ. Đơn đã đặt chỉ còn món và tổng tiền, không còn tên, số điện
            thoại, địa chỉ hay ghi chú. Việc xóa không hoàn tác được. Nếu bạn còn đơn đang được chuẩn bị, hệ thống báo
            bạn và chỉ xóa khi đơn đã xong.
          </li>
          <li><strong>&ldquo;dừng&rdquo;</strong>: ngừng nhận tin nhắn; gõ &ldquo;bắt đầu&rdquo; nếu muốn dùng lại.</li>
          <li><strong>&ldquo;gặp nhân viên&rdquo;</strong>: nói chuyện với người thật trong nhóm.</li>
        </ul>
        <p>
          Lệnh xóa áp dụng cho dữ liệu nhóm đang giữ, trên đúng kênh bạn gõ lệnh; nếu dùng cả hai kênh, bạn gõ trên từng
          kênh. Bản lưu trong ứng dụng WhatsApp hoặc Telegram thì bạn tự xóa trong ứng dụng.
        </p>
        <p>
          Bạn có thể rút lại sự đồng ý tham gia bất cứ lúc nào: gõ &ldquo;dừng&rdquo; và &ldquo;xóa dữ liệu&rdquo;,
          hoặc báo cho thành viên nhóm đã mời bạn. Bạn cũng có thể hỏi nhóm bạn đang có những dữ liệu gì.
        </p>
      </section>

      <section aria-labelledby="security">
        <h2 id="security">Bảo vệ dữ liệu</h2>
        <ul>
          <li>
            Trình duyệt, Meta và Telegram kết nối tới bản demo qua HTTPS (Amazon CloudFront). Máy chủ kiểm chữ ký của mọi tin
            nhắn Meta gửi tới, và chỉ xử lý tin Telegram có mã bí mật đi kèm.
          </li>
          <li>
            Khóa truy cập WhatsApp, khóa của bot Telegram và mật khẩu quản trị nằm trong AWS Secrets Manager. Không khóa nào
            nằm trong mã nguồn.
          </li>
          <li>Chỉ thành viên nhóm có mật khẩu quản trị mới xem được đơn và cuộc trò chuyện.</li>
          <li>Mỗi người dùng WhatsApp hoặc Telegram bị giới hạn số lượt hỏi mô hình AI trong một khoảng thời gian.</li>
        </ul>
      </section>

      <section aria-labelledby="changes">
        <h2 id="changes">Thay đổi và liên hệ</h2>
        <p>
          Khi chính sách thay đổi, chúng tôi cập nhật trang này và ngày cập nhật ở đầu trang. Nếu có câu hỏi, bạn gõ
          &ldquo;gặp nhân viên&rdquo; trong WhatsApp hoặc Telegram, hoặc liên hệ thành viên nhóm đã mời bạn tham gia.
        </p>
      </section>

      <section aria-labelledby="english" lang="en">
        <h2 id="english">Summary in English</h2>
        <p>
          Force Agent Demo is a test food-ordering assistant on WhatsApp, Telegram and a demo website, built for a graduation
          thesis. It is not an official KFC Vietnam channel; there is no real payment or delivery. On WhatsApp and Telegram,
          only adults (18+) who gave written consent can use it. We collect your WhatsApp number and display name, or your
          Telegram display name and chat ID, your messages (card numbers, bank accounts, ID numbers, passwords and one-time
          codes are masked before storage) and, for test orders, the recipient name, phone number and, for delivery only, an
          address. On Telegram we keep those delivery details for your next order only if you tap &ldquo;Lưu cho lần sau&rdquo;. If you send a location while choosing a store on Telegram, with the &ldquo;Gửi vị trí của tôi&rdquo; button or from Telegram&rsquo;s own menu, we use it once to work out distances and do not store it or send it to the AI model; a location sent at any other time is not used or stored. Location messages stay in your Telegram chat until you delete them. Data is processed by Meta (WhatsApp) or Telegram, and by Amazon Web Services (servers in Singapore; Amazon
          Bedrock runs the Claude AI model, possibly in other AWS regions). We do not sell data or use it for
          advertising. {`WhatsApp and Telegram chat history is kept for at most ${RETENTION_DAYS} days after your last message;`} website
          chats have no automatic deletion yet and are kept until the project ends, when participant data is deleted. On
          WhatsApp or Telegram, send &ldquo;xóa dữ liệu&rdquo; to delete your data, &ldquo;dừng&rdquo; to stop messages, or
          &ldquo;gặp nhân viên&rdquo; to reach a person.
        </p>
      </section>
    </main>
  );
}
