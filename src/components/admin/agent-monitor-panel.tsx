"use client";
import { useEffect, useState } from "react";
import { api, RequestError } from "@/lib/storefront-types";
import type { AgentTurn, AgentTurnFeed } from "@/lib/agent/turn-log";
import { RULE_LABELS, STEP_LABELS, TOOL_LABELS, type AgentTurnStep } from "@/lib/agent/turn-steps";

const actors = { ai: "AI", server: "Máy chủ", customer: "Khách" };
const channels = { web: "Web", whatsapp: "WhatsApp", telegram: "Telegram" };
const time = (value: string) => new Date(value).toLocaleTimeString("vi-VN");
const seconds = (ms: number) => (ms / 1000).toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " giây";
const label = (step: AgentTurnStep) => (step.tool && TOOL_LABELS[step.tool]) || STEP_LABELS[step.kind];
const cartText = (turn: AgentTurn) =>
  turn.cart === "unknown" ? "Không xác định được" : turn.cart === "changed" ? (turn.confirm ? "Đã đổi sau khi khách bấm xác nhận" : "Đã đổi trong lượt này") : "Không đổi trong lượt này";

function TurnCard({ turn }: { turn: AgentTurn }) {
  const stopped = turn.steps.filter((step) => !step.ok && step.kind !== "model_error" && step.kind !== "tool_failed").length;
  return <li className="panel monitor-turn">
    <div className="monitor-head">
      <strong>Phiên {turn.session}</strong>
      <span className="small muted">{channels[turn.channel]} · <time dateTime={turn.at}>{time(turn.at)}</time> · {seconds(turn.latencyMs)}</span>
      {stopped > 0 && <span className="monitor-stopped">Máy chủ chặn {stopped} lần</span>}
    </div>
    <ol className="monitor-steps">
      {turn.steps.map((step, index) => <li key={index} className={step.ok ? undefined : "stopped"}>
        <span className="monitor-actor">{actors[step.actor]}</span>
        <span>{step.actor === "server" && <b aria-hidden="true">{step.ok ? "✓ " : "✗ "}</b>}{label(step)}
          {step.rules?.map((rule) => <span key={rule} className="monitor-rule">{RULE_LABELS[rule] ?? "Luật"} <code>{rule}</code></span>)}</span>
      </li>)}
      <li className={"cart-" + turn.cart}><span className="monitor-actor">Giỏ hàng</span><strong>{cartText(turn)}</strong></li>
    </ol>
    {turn.tech && <details><summary className="small">Chi tiết kỹ thuật</summary>
      <p className="small muted">{turn.tech.calls} lượt gọi model · {turn.tech.inputTokens.toLocaleString("vi-VN")} token vào, {turn.tech.outputTokens.toLocaleString("vi-VN")} token ra · model {turn.tech.modelId ?? "không rõ"} · prompt {turn.tech.promptSha256} · từ vựng {turn.tech.semanticVersion} · thực đơn {turn.tech.catalogVersion}</p></details>}
  </li>;
}

/**
 * Giám sát AI: từng bước của các lượt gần nhất, để người xem thấy AI chỉ đề xuất, máy chủ kiểm tra và giỏ chỉ đổi khi
 * khách bấm xác nhận. Chỉ đọc; tải lại mỗi 2 giây khi tab trình duyệt đang hiện.
 */
export function AgentMonitorPanel({ onExpired }: { onExpired: () => void }) {
  const [feed, setFeed] = useState<AgentTurnFeed | null>(null);
  const [error, setError] = useState("");
  const [channel, setChannel] = useState("");
  const [session, setSession] = useState<number | null>(null);
  useEffect(() => {
    let active = true, fetching = false;
    const controller = new AbortController();
    const load = async () => {
      if (fetching || document.hidden) return;
      fetching = true;
      try {
        const next = await api<AgentTurnFeed>("/api/admin/agent-turns", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
        if (active) { setFeed(next); setError(""); }
      } catch (err) {
        if (!active) return;
        if (err instanceof RequestError && err.status === 401) onExpired();
        else setError("Chưa cập nhật được, đang thử lại. Danh sách bên dưới có thể đã cũ.");
      } finally { fetching = false; }
    };
    void load();
    const timer = window.setInterval(() => void load(), 2000);
    return () => { active = false; controller.abort(); window.clearInterval(timer); };
  }, [onExpired]);

  const turns = feed?.turns ?? [];
  const channelTurns = channel ? turns.filter((turn) => turn.channel === channel) : turns;
  const sessions = [...new Set(channelTurns.map((turn) => turn.session))];
  const visibleTurns = session === null ? channelTurns : channelTurns.filter((turn) => turn.session === session);
  const filtered = channel !== "" || session !== null;

  return <section className="monitor-panel" aria-labelledby="monitor-title">
    <div className="section-heading"><h2 id="monitor-title">Giám sát AI</h2><span className="small muted">Tự cập nhật mỗi 2 giây</span></div>
    <p className="small muted">AI chỉ đề xuất. Máy chủ kiểm tra. Đề xuất của AI chỉ vào giỏ khi khách bấm xác nhận. Màn hình giữ 50 lượt gần nhất, không hiện tin nhắn hay thông tin của khách, và trống lại khi máy chủ khởi động lại.</p>
    {error && <p role="alert" className="error-box">{error}</p>}
    {feed?.active && (turns.length > 0 || filtered) && <>
      <div className="order-filter-grid" role="group" aria-label="Lọc lượt giám sát">
        <label>
          Kênh
          <select value={channel} onChange={(event) => {
            setChannel(event.target.value);
            setSession(null);
          }}>
            <option value="">Tất cả kênh</option>
            {Object.entries(channels).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
        <label>
          Phiên
          <select value={session ?? ""} onChange={(event) => {
            const value = event.target.value;
            setSession(value === "" ? null : Number(value));
          }}>
            <option value="">Tất cả phiên</option>
            {session !== null && !sessions.includes(session) &&
              <option value={session}>Phiên {session} (đã rời danh sách)</option>}
            {sessions.map((id) => <option key={id} value={id}>Phiên {id}</option>)}
          </select>
        </label>
        <button type="button" className="text-button" disabled={!filtered} onClick={() => {
          setChannel("");
          setSession(null);
        }}>Bỏ lọc</button>
      </div>
      <p className="small muted">Hiển thị {visibleTurns.length}/{turns.length} lượt gần nhất.</p>
    </>}
    {!feed ? !error && <p role="status">Đang tải…</p>
      : !feed.active ? <p className="notice-box">Máy chủ đang chạy AI giả lập hoặc chế độ không dùng công cụ, nên không có dữ liệu ở đây. Cần <code>AI_PROVIDER=bedrock</code> hoặc <code>local</code>, kèm <code>KFC_AGENT_MODE=tools</code>.</p>
      : !visibleTurns.length ? <p className="notice-box">{filtered
        ? "Không có lượt khớp bộ lọc trong danh sách gần nhất."
        : "Chưa có lượt nào. Hãy nhắn thử ở trang chat."}</p>
      : <ol className="monitor-list" aria-label="Các lượt gần nhất, mới nhất trước">{visibleTurns.map((turn) => <TurnCard key={turn.id} turn={turn} />)}</ol>}
  </section>;
}
