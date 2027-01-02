"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/storefront-types";
import type { AgentRunStatus } from "@/lib/agent/run-status";

const activeLabels: Partial<Record<AgentRunStatus["phase"], string>> = {
  interpreting: "Đang phân tích yêu cầu của bạn",
  reading: "Đang tra thực đơn và dữ liệu giỏ",
  planning: "Đang đối chiếu kết quả và chọn phương án",
  applying: "Đang cập nhật giỏ đã được duyệt",
};
export function AgentProgress() {
  const [run, setRun] = useState<AgentRunStatus | null>(null);
  useEffect(() => {
    let active = true;
    let nextPoll: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    const poll = async () => {
      if (!document.hidden) {
        const controller = new AbortController();
        request = controller;
        const deadline = setTimeout(() => controller.abort(), 2_500);
        try {
          const { run: status } = await api<{ run: AgentRunStatus | null }>(
            "/api/agent/status",
            { signal: controller.signal },
          );
          if (active) setRun(status && activeLabels[status.phase] ? status : null);
        } catch {
          // The chat request still determines the result.
          if (active) setRun(null);
        } finally {
          clearTimeout(deadline);
          request = undefined;
        }
      }
      if (active) nextPoll = setTimeout(poll, 750);
    };
    void poll();
    return () => {
      active = false;
      request?.abort();
      clearTimeout(nextPoll);
    };
  }, []);
  return (
    <div className="agent-progress" role="status">
      <span className="agent-progress-mark" aria-hidden="true">
        ✦
      </span>
      <div>
        <strong>
          {(run && activeLabels[run.phase]) || "Đang xử lý yêu cầu của bạn"}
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
