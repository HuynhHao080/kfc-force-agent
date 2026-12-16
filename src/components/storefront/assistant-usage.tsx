import type { AssistantUsage as Usage } from "@/lib/types/assistant-status";

export function AssistantUsage({ usage }: { usage: Usage }) {
  const titles = {
    budget_available: `AI còn ${usage.remaining}/${usage.limit} lượt hôm nay`,
    limit_reached: "Đã dùng hết lượt AI hôm nay",
    disabled: "AI đang tắt theo hạn mức",
    unavailable: "Chưa đọc được hạn mức AI",
    mock: "Chế độ kiểm thử offline",
  };
  return (
    <details className={`assistant-usage usage-${usage.state}`}>
      <summary>{titles[usage.state]}</summary>
      {usage.provider === "mock" ? (
        <p>Phản hồi dùng bộ phân tích kiểm thử.</p>
      ) : (
        <>
          <p>Hạn mức chung của ứng dụng, tính theo ngày UTC.</p>
          <p>Một yêu cầu lập phương án có thể dùng tối đa 3 lượt gọi AI.</p>
          {usage.resetsAt && (
            <p>
              Đặt lại lúc{" "}
              {new Date(usage.resetsAt).toLocaleString("vi-VN", {
                timeZone: "Asia/Ho_Chi_Minh",
              })}{" "}
              (giờ Việt Nam).
            </p>
          )}
          <p>
            Lượt gọi gặp lỗi có thể đã được tính. Bạn có thể chọn món trực tiếp
            trên thực đơn hoặc dùng các thẻ món đã có.
          </p>
        </>
      )}
    </details>
  );
}
