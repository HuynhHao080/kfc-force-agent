"use client";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChatInput } from "./chat-input";
import { ChatMessage } from "./chat-message";
import type { ChatTurn } from "@/lib/storefront-types";
import { AgentProgress } from "./agent-progress";
interface ChatWindowProps {
  inputId?: string;
  messages: ChatTurn[];
  onChooseProduct?: (id: string) => void;
  onViewProduct?: (id: string) => void;
  onSendMessage: (message: string) => void | Promise<boolean>;
  isLoading: boolean;
  disabled?: boolean;
  readOnlyLlm?: boolean;
  /** Cards shown at the end of the conversation (pending proposal, order status). */
  children?: ReactNode;
  /** Shown between the conversation and the message box (cart summary). */
  beforeInput?: ReactNode;
}
export function ChatWindow({
  inputId,
  messages,
  onSendMessage,
  isLoading,
  disabled = false,
  onChooseProduct,
  onViewProduct,
  readOnlyLlm = false,
  children,
  beforeInput,
}: ChatWindowProps) {
  const [input, setInput] = useState("");
  const [taskVersion, setTaskVersion] = useState(0);
  const [followingLatest, setFollowingLatest] = useState(true);
  const fillTask = (message: string) => {
    // Picking even the same suggestion replaces the draft and its voice session.
    setTaskVersion(previous => previous + 1);
    setInput(message);
    requestAnimationFrame(() => document.getElementById(inputId ?? "assistant-message")?.focus());
  };
  const log = useRef<HTMLDivElement>(null);
  const wasLoading = useRef(false);
  useLayoutEffect(() => {
    const startedRequest = isLoading && !wasLoading.current;
    wasLoading.current = isLoading;
    if (log.current && (followingLatest || startedRequest)) {
      log.current.scrollTop = log.current.scrollHeight;
    }
  }, [messages, isLoading, children, followingLatest]);
  return (
    <div className="chat-window">
      <div
        ref={log}
        className="chat-log"
        role="log"
        aria-label="Hội thoại với trợ lý"
        aria-live="polite"
        aria-busy={isLoading}
        tabIndex={0}
        onScroll={({ currentTarget }) => {
          const { scrollHeight, scrollTop, clientHeight } = currentTarget;
          setFollowingLatest(scrollHeight - scrollTop - clientHeight <= 24);
        }}
      >
        {messages.length === 1 && messages[0].role === "assistant" && !messages[0].products?.length && !messages[0].steps?.length ? (
          <div className="agent-welcome">
            <span className="agent-welcome-symbol" aria-hidden="true"><i/><i/><i/></span>
            <h3>Bữa này bạn muốn ăn gì?</h3>
            <p>Cho mình biết ngân sách và món bạn thích. Mình sẽ tìm, đối chiếu rồi chuẩn bị phương án.</p>
            <div className="agent-task-examples">
              <button disabled={disabled} onClick={() => fillTask(readOnlyLlm
                ? "Tìm 3 combo gà dưới 150000đ và so sánh giá để mình chọn."
                : "Tìm 3 combo gà dưới 150000đ, chọn combo rẻ nhất và đề xuất thêm 1 phần vào giỏ.")}>Chọn combo theo ngân sách <span aria-hidden="true">↗</span></button>
              <button disabled={disabled} onClick={() => fillTask("Tìm các món burger đang có và so sánh giá để mình chọn.")}>So sánh các món burger <span aria-hidden="true">↗</span></button>
            </div>
          </div>
        ) : messages.map((message, index) => (
          <ChatMessage
            key={index}
            {...message}
            disabled={disabled || isLoading}
            onChooseProduct={onChooseProduct}
            onViewProduct={onViewProduct}
          />
        ))}
        {children}
        {isLoading && <AgentProgress/>}
      </div>
      {!followingLatest && (
        <button
          type="button"
          className="text-button"
          onClick={() => {
            const conversation = log.current;
            if (!conversation) return;
            conversation.scrollTop = conversation.scrollHeight;
            conversation.focus({ preventScroll: true });
            setFollowingLatest(true);
          }}
        >
          Về tin mới nhất
        </button>
      )}
      {beforeInput}
      <ChatInput
        key={taskVersion}
        id={inputId}
        value={input}
        onChange={setInput}
        disabled={disabled || isLoading}
        onSend={async () => {
          if (input.trim() && !isLoading) {
            const draft = input.trim();
            setFollowingLatest(true);
            setInput("");
            try {
              const accepted = await onSendMessage(draft);
              if (accepted === false) setInput((current) => current || draft);
            } catch {
              setInput((current) => current || draft);
            }
          }
        }}
      />
      <details className="chat-help">
        <summary>Cách nói với trợ lý</summary>
        {readOnlyLlm ? (
          <p>
            Bạn có thể hỏi menu, xem giỏ hoặc nhờ gợi ý món theo ngân sách và số
            người bằng cách nói tự nhiên. Chat hiện chỉ tư vấn; dùng nút trên giao
            diện để thay đổi giỏ và xác nhận đặt hàng.
          </p>
        ) : (<>
        <p>
          Nên gửi một món và một thao tác mỗi lần, dùng chữ số hoặc số viết bằng
          chữ rõ ràng.
        </p>
        <ul>
          <li>Thêm hai Pepsi — thêm 2 phần.</li>
          <li>Đổi Pepsi thành ba — đặt số lượng cuối là 3.</li>
          <li>Xoá Pepsi trong giỏ — xoá cả dòng Pepsi.</li>
          <li>Xoá toàn bộ giỏ hàng — xoá mọi món.</li>
          <li>Sau khi xem thẻ món, nói “Thêm 2 phần món thứ hai”.</li>
          <li>“Thôi bỏ qua” để bỏ đề xuất đang chờ.</li>
        </ul>
        <p>
          Đọc lại món, số lượng và giá rồi bấm xác nhận. Câu tăng/giảm tương đối
          hoặc chưa rõ sẽ cần làm rõ; chữ “ok” không thực thi thay nút xác nhận.
        </p>
        </>)}
      </details>
    </div>
  );
}
