import type { Metadata } from "next";
import { RETENTION_DAYS } from "@/lib/privacy/retention";

/**
 * Chính sách quyền riêng tư công khai (Meta cần URL này để publish app WhatsApp). Nội dung phải khớp với
 * những gì hệ thống thật sự làm: docs/compliance.md mục C-DP, notices.ts, erasure-service.ts, retention.ts.
 * "KFC" chỉ xuất hiện trong câu miễn trừ và câu ghi nguồn thực đơn (C-BR).
 */
export const metadata: Metadata = {
  title: "Chính sách quyền riêng tư · Force Agent Demo",
  description: "Force Agent Demo thu thập dữ liệu gì, dùng để làm gì, lưu bao lâu và cách bạn xóa dữ liệu của mình.",
};

const UPDATED = "15/12/2026";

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
          Force Agent Demo là trợ lý đặt món thử nghiệm qua WhatsApp của một dự án khóa luận tốt nghiệp. Đây không phải
          kênh chính thức của KFC Việt Nam. Thực đơn và giá chỉ để tham khảo, lấy từ website công khai của KFC Việt Nam.
          Dịch vụ không thu tiền và không giao hàng thật.
        </p>
        <p>
          Chỉ những người từ 18 tuổi trở lên, đã đồng ý tham gia thử nghiệm bằng văn bản, mới nhắn tin được với Force
          Agent Demo. Tin nhắn từ các số khác không được lưu và không được trả lời.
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
              <tr><td>Số WhatsApp và tên hiển thị WhatsApp của bạn</td><td>Trả lời bạn và báo trạng thái đơn thử nghiệm</td></tr>
              <tr><td>Nội dung tin nhắn và các nút bạn bấm</td><td>Hiểu bạn muốn đặt món gì, đề xuất giỏ hàng để bạn xác nhận</td></tr>
              <tr><td>Giỏ hàng và đơn thử nghiệm: món, số lượng, tổng tiền tham khảo</td><td>Đưa đơn lên bảng bếp của bản demo</td></tr>
              <tr><td>Tên người nhận, số điện thoại, địa chỉ (chỉ khi bạn chọn giao hàng), ghi chú đơn</td><td>Hoàn tất bước chốt đơn thử nghiệm</td></tr>
              <tr><td>Nhật ký kỹ thuật, trong đó số điện thoại đã được che (ví dụ +84******123)</td><td>Phát hiện lỗi và kiểm tra hệ thống tuân thủ quy định; nhật ký không ghi nội dung tin nhắn</td></tr>
              <tr><td>Trên website demo: một cookie phiên</td><td>Giữ giỏ hàng và cuộc trò chuyện của bạn; không có cookie quảng cáo hay theo dõi</td></tr>
            </tbody>
          </table>
        </div>
        <p>
          Chúng tôi <strong>không</strong> hỏi và không lưu số thẻ, số tài khoản ngân hàng, số CCCD, mật khẩu hay mã OTP.
          Nếu bạn lỡ gửi, hệ thống che phần đó trước khi lưu và trước khi chuyển cho mô hình AI. Chúng tôi cũng không thu
          email, ngày sinh hay vị trí của bạn.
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
            <strong>Amazon Web Services (AWS)</strong> chạy máy chủ của bản demo tại vùng Singapore; dữ liệu nằm trên ổ
            đĩa được mã hóa. Dịch vụ Amazon Bedrock chạy mô hình AI Claude (của Anthropic) để đọc tin nhắn đã được che dữ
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
          <li>{`Tin nhắn và ngữ cảnh trò chuyện: tối đa ${RETENTION_DAYS} ngày kể từ tin nhắn cuối cùng của bạn.`}</li>
          <li>Đơn thử nghiệm: trong thời gian thử nghiệm của dự án, hoặc tới khi bạn yêu cầu xóa.</li>
          <li>Khi dự án kết thúc, nhóm gỡ số WhatsApp thử nghiệm và xóa dữ liệu của người tham gia trên máy chủ.</li>
        </ul>
      </section>

      <section aria-labelledby="rights">
        <h2 id="rights">Quyền của bạn</h2>
        <p>Bạn gõ các lệnh sau ngay trong cuộc trò chuyện WhatsApp:</p>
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
          Bạn có thể rút lại sự đồng ý tham gia bất cứ lúc nào: gõ &ldquo;dừng&rdquo; và &ldquo;xóa dữ liệu&rdquo;,
          hoặc báo cho thành viên nhóm đã mời bạn. Bạn cũng có thể hỏi nhóm bạn đang có những dữ liệu gì.
        </p>
      </section>

      <section aria-labelledby="security">
        <h2 id="security">Bảo vệ dữ liệu</h2>
        <ul>
          <li>Trình duyệt và Meta kết nối tới bản demo qua HTTPS (Amazon CloudFront); máy chủ kiểm chữ ký của mọi tin nhắn Meta gửi tới.</li>
          <li>Khóa truy cập WhatsApp và mật khẩu quản trị nằm trong AWS Secrets Manager, không nằm trong mã nguồn.</li>
          <li>Chỉ thành viên nhóm có mật khẩu quản trị mới xem được đơn và cuộc trò chuyện.</li>
          <li>Mỗi số điện thoại bị giới hạn số lượt hỏi mô hình AI trong một khoảng thời gian.</li>
        </ul>
      </section>

      <section aria-labelledby="changes">
        <h2 id="changes">Thay đổi và liên hệ</h2>
        <p>
          Khi chính sách thay đổi, chúng tôi cập nhật trang này và ngày cập nhật ở đầu trang. Nếu có câu hỏi, bạn gõ
          &ldquo;gặp nhân viên&rdquo; trong WhatsApp hoặc liên hệ thành viên nhóm đã mời bạn tham gia.
        </p>
      </section>

      <section aria-labelledby="english" lang="en">
        <h2 id="english">Summary in English</h2>
        <p>
          Force Agent Demo is a test food-ordering assistant on WhatsApp built for a graduation thesis. It is not an
          official KFC Vietnam channel; there is no real payment or delivery. Only adults (18+) who gave written consent
          can use it. We collect your WhatsApp number and display name, your messages (card numbers, bank accounts, ID
          numbers, passwords and one-time codes are masked before storage) and, for test orders, the recipient name,
          phone number and, for delivery only, an address. Data is processed by Meta (WhatsApp) and by Amazon Web
          Services (servers in Singapore; Amazon Bedrock runs the Claude AI model, possibly in other AWS regions). We do
          not sell data or use it for advertising. {`Chat history is kept for at most ${RETENTION_DAYS} days after your last message,`} and participant data
          is deleted when the project ends. Send &ldquo;xóa dữ liệu&rdquo; to delete your
          data, &ldquo;dừng&rdquo; to stop messages, or &ldquo;gặp nhân viên&rdquo; to reach a person.
        </p>
      </section>
    </main>
  );
}
