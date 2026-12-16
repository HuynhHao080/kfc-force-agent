"use client";

import type { PendingConfirmation } from "@/lib/agent/confirmation";

/** A cart change the assistant proposed; nothing changes until the customer presses Xác nhận. */
export function ProposalCard({
  pending,
  disabled,
  onConfirm,
  onDismiss,
  className = "pending-action",
}: {
  pending: PendingConfirmation;
  disabled: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
  className?: string;
}) {
  return (
    <div className={className} role="group" aria-label="Thay đổi giỏ đang chờ xác nhận">
      <p>Thay đổi đang chờ bạn xác nhận</p>
      <ul>
        {pending.summary.map((line, index) => (
          <li key={index}>{line}</li>
        ))}
      </ul>
      <p className="small muted">
        Giá demo, chưa thanh toán. Có hiệu lực đến{" "}
        {new Intl.DateTimeFormat("vi-VN", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Ho_Chi_Minh",
        }).format(new Date(pending.expiresAt))}
      </p>
      <div>
        <button className="button primary" disabled={disabled} onClick={onConfirm}>
          Xác nhận thao tác
        </button>
        <button className="text-button" disabled={disabled} onClick={onDismiss}>
          Bỏ qua
        </button>
      </div>
    </div>
  );
}
