/**
 * Nội dung thông báo cố định của kênh WhatsApp (docs/compliance.md mục 6.6). Chỉ sửa qua PR có người dùng duyệt.
 * Chữ "KFC" chỉ được xuất hiện trong câu miễn trừ của GREETING_NOTICE và TELEGRAM_GREETING_NOTICE (C-BR-7).
 */
import type { ChannelId } from "./types";

/** Gửi một lần cho khách mới, trước phản hồi đầu tiên (C-DP-1, C-BR-3, C-WA-7). */
export const GREETING_NOTICE = [
  "Xin chào! Mình là Force Agent Demo, trợ lý đặt món thử nghiệm của một dự án khóa luận.",
  "• Đây KHÔNG phải kênh chính thức của KFC Việt Nam. Thực đơn và giá tham khảo từ website công khai; không thanh toán và không giao hàng thật.",
  "• Tin nhắn và số điện thoại của bạn đi qua WhatsApp (Meta) và máy chủ AWS, chỉ dùng để xử lý đơn thử nghiệm và nghiên cứu, lưu tối đa 90 ngày.",
  "• Gõ \"gặp nhân viên\" để nói chuyện với người thật, \"dừng\" để ngừng nhận tin, \"xóa dữ liệu\" để xóa thông tin của bạn.",
  "Vui lòng không gửi số thẻ, số tài khoản, CCCD hay mã OTP.",
].join("\n");

/**
 * Thông báo đầu tiên trên Telegram, cùng mục đích với GREETING_NOTICE. Bot Telegram không biết số điện thoại của khách,
 * nên câu về dữ liệu nói tới tên Telegram. Cần người dùng duyệt trong PR.
 */
export const TELEGRAM_GREETING_NOTICE = [
  "Xin chào! Mình là Force Agent Demo, trợ lý đặt món thử nghiệm của một dự án khóa luận.",
  "• Đây KHÔNG phải kênh chính thức của KFC Việt Nam. Thực đơn và giá tham khảo từ website công khai; không thanh toán và không giao hàng thật.",
  "• Tin nhắn và tên Telegram của bạn đi qua Telegram và máy chủ của nhóm, chỉ dùng để xử lý đơn thử nghiệm và nghiên cứu, lưu tối đa 90 ngày.",
  "• Gõ \"gặp nhân viên\" để nói chuyện với người thật, \"dừng\" để ngừng nhận tin, \"xóa dữ liệu\" để xóa thông tin của bạn.",
  "Vui lòng không gửi số thẻ, số tài khoản, CCCD hay mã OTP.",
].join("\n");

/** Thông báo đầu tiên theo kênh của khách. */
export function greetingNotice(channel: ChannelId): string {
  return channel === "telegram" ? TELEGRAM_GREETING_NOTICE : GREETING_NOTICE;
}

/** Tin cuối cùng sau khi khách gõ "dừng" (C-WA-3). */
export const OPT_OUT_CONFIRM = "Bạn sẽ không nhận thêm tin nhắn nào. Gõ \"bắt đầu\" nếu muốn dùng lại.";

/** Từ chối yêu cầu ngoài phạm vi đặt món (C-AI-2). */
export const OFF_TOPIC = "Mình chỉ hỗ trợ đặt món thôi nhé. Bạn muốn xem thực đơn hay gọi món gì?";

/** Khách yêu cầu gặp nhân viên (C-WA-6). */
export const HUMAN_HANDOFF = "Mình đã báo nhân viên. Bạn chờ một chút nhé; nhân viên sẽ trả lời trong cuộc trò chuyện này.";

/** Khách gửi dữ liệu nhạy cảm; nội dung đã được che trước khi lưu và trước khi gửi cho AI (C-DP-4). */
export const SENSITIVE_DATA_WARNING = "Bạn vừa gửi thông tin có vẻ nhạy cảm, mình đã che lại và không lưu. Dịch vụ demo này không cần số thẻ, tài khoản, CCCD hay OTP.";

/**
 * Bổ sung ngoài mục 6.6, cần người dùng duyệt: bot không trả lời được hai lượt liên tiếp thì tự đề nghị gặp nhân viên (C-WA-6b).
 */
export const HUMAN_OFFER = "Mình chưa hiểu ý bạn. Bạn muốn nói chuyện với người thật thì gõ \"gặp nhân viên\" nhé.";

/**
 * Bổ sung ngoài mục 6.6, cần người dùng duyệt trong PR: khách đã yêu cầu nhân viên nhưng chưa ai tiếp quản
 * mà vẫn nhắn tiếp. Không có câu này thì khách bị im lặng và không biết cách quay lại với bot (C-WA-6).
 */
/**
 * Bổ sung ngoài mục 6.6, cần người dùng duyệt: khách gửi quá nhiều lượt cho bot (C-SEC-8, `rate-limit.ts`).
 * Gửi một lần cho mỗi lần bị chặn; sau đó bot im lặng tới khi hết hạn chặn. "gặp nhân viên" vẫn dùng được.
 */
export const RATE_LIMITED_NOTICE = "Bạn nhắn khá nhiều trong thời gian ngắn nên mình tạm dừng trả lời tự động ít phút. Cần gấp thì gõ \"gặp nhân viên\" nhé.";
export const RATE_LIMITED_DAY_NOTICE = "Hôm nay bạn đã dùng hết lượt hỗ trợ tự động của bản demo. Mai bạn nhắn lại nhé, hoặc gõ \"gặp nhân viên\" để nói chuyện với người thật.";

export const HUMAN_WAITING ="Bạn đang chờ nhân viên trả lời. Nếu muốn mình tiếp tục hỗ trợ đặt món, gõ \"tiếp tục với bot\".";

/** Nhân viên giữ hội thoại nhưng im lặng quá lâu (C-WA-6c): báo khách một lần, kèm nút để khách tự quay lại với bot. */
export const STAFF_SILENT = "Nhân viên chưa trả lời được lúc này; tin của bạn đã được lưu để nhân viên đọc. Bạn chờ thêm, hoặc bấm “Tiếp tục với bot” để mình hỗ trợ đặt món nhé.";
export const STAFF_SILENT_BUTTON = "Tiếp tục với bot";

/*
 * Khách nói bằng câu thường (không phải từ khoá) mà agent hiểu là muốn ngừng nhận tin hoặc gặp nhân viên: hỏi lại bằng
 * nút, không làm ngay, vì agent có thể nhầm hai việc này với nhau (held-out HO-37). Ngoài mục 6.6; người dùng đã duyệt
 * câu chữ và tên nút ngày 2026-12-11.
 */
export const CHANNEL_CHOICE = "Để chắc mình hiểu đúng ý bạn, bạn muốn:";
/** Tiêu đề nút WhatsApp: tối đa 20 ký tự. */
export const CHANNEL_CHOICE_BUTTONS = { stop: "Ngừng nhận tin", human: "Gặp nhân viên", continue: "Tiếp tục đặt món" } as const;
export const CHANNEL_CONTINUE = "Ok, mình tiếp tục hỗ trợ bạn đặt món nhé. Bạn muốn gọi gì?";

/** Khách chỉ nhắn "Dung" khi bot đang hỏi tên: có thể là tên, có thể là "dừng" gõ không dấu (C-WA-3c). Câu và nút mới, cần nhóm duyệt. */
export const NAME_OR_STOP = "“Dung” là tên người nhận hay bạn muốn ngừng nhận tin? Bạn bấm chọn giúp mình nhé.";
export const NAME_IS_DUNG = "Tên là Dung";

/*
 * Quyền xoá dữ liệu (C-DP-3). Bổ sung ngoài mục 6.6 (mục này chỉ nêu từ khoá và cách xử lý), cần người dùng duyệt.
 */
export const ERASURE_CONFIRM = "Bạn muốn xóa dữ liệu của mình? Lịch sử chat, thông tin nhận hàng và gợi ý từ đơn cũ sẽ bị xóa; đơn đã đặt chỉ còn món và tổng tiền, không còn tên hay số điện thoại. Việc này không hoàn tác được.";
export const ERASURE_DONE = "Đã xóa dữ liệu của bạn. Nếu nhắn tiếp, bạn sẽ được xem như khách mới.";
export const ERASURE_KEPT = "Đã giữ nguyên dữ liệu của bạn.";
export const ERASURE_EXPIRED = "Yêu cầu xóa này đã hết hạn. Gõ \"xóa dữ liệu\" nếu bạn vẫn muốn xóa.";
/** Bếp còn cần tên, số điện thoại, địa chỉ để giao hoặc nhận món: không xoá khi còn đơn đang xử lý. */
export const ERASURE_BLOCKED_ACTIVE = "Bạn còn đơn đang xử lý nên mình chưa xóa được (quán cần thông tin để giao hoặc nhận món). Khi đơn hoàn tất, bạn gõ \"xóa dữ liệu\" lần nữa nhé.";
