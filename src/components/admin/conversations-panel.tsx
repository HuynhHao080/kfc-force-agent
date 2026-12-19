"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeVietnamese } from "@/lib/menu-search";
import { api, RequestError } from "@/lib/storefront-types";
import type { ConversationDetail, ConversationSummary } from "@/lib/channels/staff-service";

const time = (value?: string) => (value ? new Date(value).toLocaleString("vi-VN") : "—");
const author = (entry: ConversationDetail["messages"][number]) =>
  entry.role === "user" ? "Khách" : entry.sender === "staff" ? "Nhân viên" : "AI";
const isWaiting = (item: ConversationSummary) => item.mode === "AI" && item.humanRequested && !item.optedOut;
const inboxFilters = [
  { value: "all", label: "Tất cả", matches: () => true },
  { value: "waiting", label: "Chờ hỗ trợ", matches: isWaiting },
  { value: "staff", label: "Đang tiếp quản", matches: (item: ConversationSummary) => item.mode === "HUMAN" },
] as const;

/**
 * Hội thoại WhatsApp (issue #16, giai đoạn 6): nhân viên xem lịch sử, tiếp quản (AI ngừng trả lời), nhắn khách
 * trong cửa sổ 24 giờ và trả lại AI. Đồng bộ 10 giây; mọi thao tác gửi kèm revision đang thấy, nên khi người khác
 * vừa thao tác, server từ chối và màn hình tải lại.
 */
export function ConversationsPanel({ onExpired, onChanged }: { onExpired: () => void; onChanged: (message: string) => void }) {
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<(typeof inboxFilters)[number]["value"]>("all");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const working = useRef(false);

  const updateDraft = useCallback((customerId: string, text: string) => {
    setDrafts((previous) => {
      const next = { ...previous };
      if (text) next[customerId] = text;
      else delete next[customerId];
      return next;
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const options = () => ({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) });
    let loading = false;
    const load = async () => {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const data = await api<{ conversations: ConversationSummary[] }>("/api/admin/conversations", options());
        if (controller.signal.aborted) return;
        setList(data.conversations);
        if (selected) {
          const url = "/api/admin/conversations?" + new URLSearchParams({ customerId: selected });
          const next = await api<ConversationDetail>(url, options());
          if (controller.signal.aborted) return;
          setDetail(next);
        }
        setLoadError("");
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof RequestError && err.status === 401) {
          onExpired();
          return;
        }
        if (selected && err instanceof RequestError && err.status === 404) {
          setDetail(null);
          updateDraft(selected, "");
        }
        setLoadError(err instanceof Error ? err.message : "Chưa tải được hội thoại.");
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    const resume = () => void load();
    document.addEventListener("visibilitychange", resume);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [selected, reload, onExpired, updateDraft]);

  const act = async (operation: () => Promise<unknown>, done: string) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setActionError("");
    try {
      await operation();
      onChanged(done);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) onExpired();
      else setActionError(err instanceof Error ? err.message : "Chưa thực hiện được thao tác.");
    } finally {
      working.current = false;
      setBusy(false);
      setReload((value) => value + 1);
    }
  };

  const current = detail?.conversation.customerId === selected ? detail : null;
  const conversation = current?.conversation;
  const draft = selected ? drafts[selected] ?? "" : "";
  const canSend = conversation?.mode === "HUMAN" && conversation.withinWindow && !conversation.optedOut;
  const handoff = (action: "takeover" | "release") => conversation && act(() => api("/api/admin/conversations", {
    method: "PATCH", body: JSON.stringify({ customerId: conversation.customerId, action, expectedRevision: conversation.revision }),
  }), action === "takeover" ? "Đã tiếp quản hội thoại; AI ngừng trả lời khách này." : "Đã trả lại hội thoại cho AI.");
  const send = async () => {
    if (!conversation || !canSend || !draft.trim()) return;
    await act(async () => {
      await api("/api/admin/conversations", { method: "POST", body: JSON.stringify({ customerId: conversation.customerId, message: draft }) });
      updateDraft(conversation.customerId, "");
    }, "Đã gửi tin cho khách.");
  };

  const customerRows = list ?? [];
  const views = inboxFilters.map((option) => ({ ...option, rows: customerRows.filter(option.matches) }));
  const query = normalizeVietnamese(search);
  const visible = (views.find((view) => view.value === filter)?.rows ?? []).filter((item) =>
    !query || normalizeVietnamese(`${item.profileName ?? ""} ${item.contact}`).includes(query),
  );

  return <section className="conversations-panel" aria-labelledby="conversations-title">
    <div className="section-heading"><div><span className="eyebrow">WHATSAPP · NHÂN VIÊN TIẾP QUẢN</span><h2 id="conversations-title">Hội thoại</h2></div>
      <button type="button" className="button secondary" disabled={busy} onClick={() => setReload((value) => value + 1)}>Làm mới</button></div>
    <p className="small muted">50 hội thoại gần nhất, đồng bộ mỗi 10 giây. Khi tiếp quản, AI ngừng trả lời và đề xuất giỏ đang chờ bị huỷ.</p>
    {loadError && <p role="alert" className="error-box">{loadError}</p>}
    {!list ? !loadError && <p role="status">Đang tải hội thoại…</p> : !list.length ? <p className="notice-box">Chưa có hội thoại WhatsApp nào.</p> :
      <div className="conversations-layout">
        <div className="conversation-inbox">
          <label className="conversation-search">Tìm hội thoại
            <input type="search" placeholder="Tên hoặc số đã che" maxLength={80} value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <div role="group" aria-label="Lọc hội thoại" className="conversation-filters">
            {views.map((view) => <button key={view.value} type="button" aria-pressed={filter === view.value} onClick={() => setFilter(view.value)}>
              {view.label} <span>{view.rows.length}</span>
            </button>)}
          </div>
          {visible.length ? <ul className="conversation-list" aria-label="Danh sách hội thoại">{visible.map((item) => <li key={item.customerId}>
            <button type="button" disabled={busy} aria-current={item.customerId === selected ? "true" : undefined} onClick={() => {
              if (item.customerId === selected) return;
              setSelected(item.customerId);
              setDetail(null);
              setLoadError("");
              setActionError("");
            }}>
              <strong>{item.profileName ?? "Khách WhatsApp"}</strong><span className="small muted">{item.contact}</span>
              {isWaiting(item)
                ? <span className="conversation-mode requested">Khách gọi nhân viên</span>
                : <span className={item.mode === "HUMAN" ? "conversation-mode human" : "conversation-mode"}>{item.mode === "HUMAN" ? "Nhân viên" : "AI"}</span>}
              {item.optedOut && <span className="conversation-mode">Đã dừng nhận tin</span>}
              <time dateTime={item.lastInboundAt} className="small muted">{time(item.lastInboundAt)}{item.withinWindow ? "" : " · quá 24 giờ"}</time>
            </button></li>)}</ul> : <p className="muted small" role="status">{query ? "Không tìm thấy hội thoại phù hợp." : "Chưa có hội thoại trong nhóm này."}</p>}
        </div>
        <div className="panel conversation-detail">
          {!selected ? <p className="muted">Chọn một hội thoại để xem.</p> : !current || !conversation
            ? <p role="status">{loadError ? "Chưa tải được chi tiết hội thoại." : "Đang tải…"}</p> : <>
            <div className="section-heading"><div><strong>{conversation.profileName ?? "Khách WhatsApp"}</strong> <span className="small muted">{conversation.contact}</span></div>
              {conversation.mode === "HUMAN"
                ? <button type="button" className="button secondary" disabled={busy} onClick={() => void handoff("release")}>Trả lại AI</button>
                : <button type="button" className="button primary" disabled={busy || conversation.optedOut} onClick={() => void handoff("takeover")}>Tiếp quản</button>}</div>
            {(conversation.mode === "HUMAN" || !conversation.optedOut) && <p className="small muted">
              {conversation.mode === "HUMAN" ? `Đang do ${conversation.takenOverBy} tiếp quản từ ${time(conversation.takenOverAt)}.`
                : isWaiting(conversation) ? "Khách đã yêu cầu gặp nhân viên. Bấm Tiếp quản để hỗ trợ." : "AI đang trả lời khách."}
            </p>}
            {conversation.optedOut && <p className="notice-box">Khách đã dừng nhận tin. Chờ khách nhắn &quot;bắt đầu&quot; để tiếp tục.</p>}
            {actionError && <p role="alert" className="error-box">{actionError}</p>}
            <ol className="conversation-messages" aria-label="Lịch sử tin nhắn">{current.messages.map((entry, index) => <li key={index} className={"from-" + (entry.role === "user" ? "customer" : entry.sender ?? "ai")}>
              <span className="small muted">{author(entry)} · {time(entry.createdAt)}</span><p>{entry.content}</p></li>)}</ol>
            {conversation.mode === "HUMAN" && !conversation.optedOut && !conversation.withinWindow &&
              <p className="notice-box">Đã quá 24 giờ từ tin gần nhất của khách. Chờ khách nhắn lại để tiếp tục.</p>}
            {canSend && <form onSubmit={(event) => { event.preventDefault(); void send(); }}>
              <label>Tin nhắn cho khách<textarea value={draft} onChange={(event) => updateDraft(conversation.customerId, event.target.value)} maxLength={1000} disabled={busy} required /></label>
              <button type="submit" className="button primary" disabled={busy || !draft.trim()}>{busy ? "Đang gửi…" : "Gửi cho khách"}</button>
            </form>}
            {!!current.events.length && <details><summary className="small">Nhật ký tiếp quản</summary><ul className="small">{current.events.map((event, index) =>
              <li key={index}>{event.type === "TAKEOVER" ? "Tiếp quản" : "Trả lại AI"} · {event.by} · {time(event.at)}</li>)}</ul></details>}
          </>}
        </div>
      </div>}
  </section>;
}
