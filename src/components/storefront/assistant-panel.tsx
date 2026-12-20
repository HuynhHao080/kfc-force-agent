"use client";

import type { PendingConfirmation } from "@/lib/agent/confirmation";
import type { ChatTurn } from "@/lib/storefront-types";
import { ChatWindow } from "@/components/chat/chat-window";
import { ProposalCard } from "@/components/chat/proposal-card";
import type { AssistantUsage as Usage } from "@/lib/types/assistant-status";
import { AssistantUsage } from "./assistant-usage";
import { money } from "@/lib/storefront-types";
import type { ShoppingTask } from "@/lib/agent/shopping-task";

export function AssistantPanel({
  id,
  messages,
  pending,
  busy,
  disabled,
  onSend,
  onConfirm,
  onDismiss,
  onClose,
  onChooseProduct,
  onViewProduct,
  readOnlyLlm,
  usage,
  task,
}: {
  id: string;
  messages: ChatTurn[];
  pending: PendingConfirmation | null;
  busy: boolean;
  disabled: boolean;
  onSend: (message: string) => void | Promise<boolean>;
  usage?: Usage;
  task?: ShoppingTask | null;
  onConfirm: () => void;
  onDismiss: () => void;
  onClose?: () => void;
  onChooseProduct?: (id: string) => void;
  onViewProduct?: (id: string) => void;
  readOnlyLlm?: boolean;
}) {
  return (
    <section
      id={id}
      className="panel assistant-panel"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
    >
      <div className="assistant-heading">
        <span className="assistant-avatar" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <div>
          <h2 id={`${id}-title`}>Force Agent</h2>
          {busy ? (
            <p>Đang xử lý yêu cầu…</p>
          ) : usage ? (
            <AssistantUsage usage={usage} />
          ) : (
            <p>Hỏi bằng chữ hoặc giọng nói</p>
          )}
        </div>
        {onClose ? (
          <button
            type="button"
            className="icon-button"
            aria-label="Đóng trợ lý"
            onClick={onClose}
          >
            ×
          </button>
        ) : null}
      </div>
      {task && (
        <div className="agent-task-memory">
          <div>
            <span>
              {task.maxCartTotalVnd
                ? "Ngân sách tổng giỏ"
                : "Nhiệm vụ đang theo dõi"}
            </span>
            {task.maxCartTotalVnd && (
              <strong>{money(task.maxCartTotalVnd)}</strong>
            )}
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onSend("Bắt đầu nhiệm vụ mới")}
          >
            Nhiệm vụ mới
          </button>
        </div>
      )}
      <ChatWindow
        inputId={`${id}-message`}
        messages={messages}
        onSendMessage={onSend}
        isLoading={busy}
        disabled={disabled}
        onChooseProduct={onChooseProduct}
        onViewProduct={onViewProduct}
        readOnlyLlm={readOnlyLlm}
      />
      {pending && <ProposalCard pending={pending} disabled={disabled} onConfirm={onConfirm} onDismiss={onDismiss} />}
      <div className="quick-prompts">
        <button
          disabled={disabled}
          onClick={() => onSend("Cho mình xem thực đơn")}
        >
          Xem thực đơn ↗
        </button>
        <button disabled={disabled} onClick={() => onSend("Xem giỏ hàng")}>
          Kiểm tra giỏ ↗
        </button>
      </div>
    </section>
  );
}
