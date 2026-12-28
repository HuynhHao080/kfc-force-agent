import type { AssistantUsage as Usage } from "@/lib/types/assistant-status";
import { webChatBudget } from "@/lib/web-chat-budget";

export function AssistantUsage({ usage }: { usage: Usage }) {
  const budget = webChatBudget(usage);
  const state = usage.state === "budget_available" && budget?.blocked
    ? "web_limit_reached"
    : usage.state;
  const titles = {
    budget_available: `AI còn ${usage.remaining}/${usage.limit} lượt hôm nay`,
    web_limit_reached: "Chat web đã hết lượt AI",
    limit_reached: "Đã dùng hết lượt AI hôm nay",
    disabled: "AI đang tắt theo hạn mức",
    unavailable: "Chưa đọc được hạn mức AI",
    mock: "Chế độ kiểm thử offline",
  };
  return (
    <details className={`assistant-usage usage-${state}`}>
      <summary>{titles[state]}</summary>
      {usage.provider === "mock" ? (
        <p>Phản hồi dùng bộ phân tích kiểm thử.</p>
      ) : (
        <>
          {state === "budget_available" && budget && (
            <>
              <p>Web, Telegram và WhatsApp dùng chung hạn mức. Web ngừng nhận tin nhắn mới khi còn {budget.reserved} lượt trở xuống.</p>
              <p>Một tin nhắn có thể cần nhiều lần gọi AI. Lần gọi gặp lỗi vẫn có thể bị tính lượt.</p>
            </>
          )}
          {state === "web_limit_reached" && (
            <p>{usage.remaining}/{usage.limit} lượt còn lại dành cho Telegram và WhatsApp.</p>
          )}
          {budget && usage.resetsAt && (
            <p>
              Đặt lại lúc{" "}
              {new Date(usage.resetsAt).toLocaleString("vi-VN", {
                timeZone: "Asia/Ho_Chi_Minh",
                hour: "2-digit",
                minute: "2-digit",
                day: "2-digit",
                month: "2-digit",
              })}{" "}
              (giờ Việt Nam).
            </p>
          )}
          {state !== "budget_available" && (
            <p>Bạn vẫn có thể chọn món từ thực đơn, xác nhận đề xuất và chốt đơn bằng nút.</p>
          )}
        </>
      )}
    </details>
  );
}
