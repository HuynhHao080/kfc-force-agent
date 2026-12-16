"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/storefront-types";
import type { AgentRunStatus } from "@/lib/agent/run-status";

const labels: Record<AgentRunStatus["phase"], string> = {
  interpreting: "Đang phân tích yêu cầu của bạn",
  reading: "Đang tra thực đơn và dữ liệu giỏ",
  planning: "Đang đối chiếu kết quả và chọn phương án",
  applying: "Đang cập nhật giỏ đã được duyệt",
  awaiting_confirmation: "Phương án đã sẵn sàng để duyệt",
  completed: "Đã xử lý xong",
  failed: "Lượt xử lý đã dừng",
};
export function AgentProgress() {
  const [run, setRun] = useState<AgentRunStatus | null>(null);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await api<{ run: AgentRunStatus | null }>(
          "/api/agent/status",
          { signal: controller.signal },
        );
        if (
          active &&
          response.run &&
          ["interpreting", "reading", "planning", "applying"].includes(
            response.run.phase,
          )
        )
          setRun(response.run);
      } catch {
        /* The chat request remains authoritative if progress is unavailable. */
      }
      if (active) timer = setTimeout(poll, 750);
    };
    void poll();
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  return (
    <div className="agent-progress" role="status">
      <span className="agent-progress-mark" aria-hidden="true">
        ✦
      </span>
      <div>
        <strong>
          {run ? labels[run.phase] : "Đang gửi yêu cầu tới agent"}
        </strong>
        {run && run.steps.length > 0 && (
          <p>
            Đã hoàn thành{" "}
            {run.steps.filter((step) => step.status === "completed").length}{" "}
            bước công cụ
          </p>
        )}
      </div>
    </div>
  );
}
