"use client";
import { useEffect, useRef, useState } from "react";
import { api, RequestError } from "@/lib/storefront-types";
import { nextOrderStatuses } from "@/lib/order-workflow";
import { kitchenStatuses, type KitchenBoard, type KitchenCard, type KitchenStatus } from "@/lib/types/kitchen";
import { SoldOutPanel } from "./sold-out-panel";

const labels: Record<KitchenStatus, string> = {
  CONFIRMED: "Chờ chuẩn bị", PREPARING: "Đang chuẩn bị", READY: "Sẵn sàng nhận", DELIVERING: "Đang giao demo",
};
const actions: Record<KitchenStatus, string> = {
  CONFIRMED: "Bắt đầu chuẩn bị", PREPARING: "Món đã chuẩn bị xong", READY: "Đã giao món cho khách", DELIVERING: "Hoàn tất giao demo",
};
const shortOrderCode = (id: string) => id.slice(-8).toUpperCase();

export function KitchenBoardPanel({ onExpired, onOpenOrder, onMenuChanged, locked }: {
  locked: boolean;
  onExpired: () => void;
  onOpenOrder: (id: string) => void;
  /** Bếp vừa báo hết hoặc mở bán lại một món. */
  onMenuChanged?: () => void;
}) {
  const [fulfillment, setFulfillment] = useState<KitchenBoard["fulfillment"]>("all");
  // Giữ cả tên: quán đã ẩn và hết đơn không còn trong danh sách, nhưng ô chọn vẫn phải ghi đúng bộ lọc đang dùng.
  const [store, setStore] = useState<KitchenBoard["stores"][number]>({ id: "all", name: "" });
  const [stores, setStores] = useState<KitchenBoard["stores"]>([]);
  const [orderSearch, setOrderSearch] = useState("");
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{
    key: string;
    filter: string;
    board?: KitchenBoard;
    error?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [clock, setClock] = useState(0);
  const alive = useRef(false);
  const acting = useRef(false);
  const generation = useRef(0);
  const readController = useRef<AbortController | null>(null);
  const filter = fulfillment + ":" + store.id;
  const key = filter + ":" + reload;
  useEffect(() => {
    alive.current = true;
    const timer = window.setInterval(() => { if (!document.hidden) setClock(Date.now()); }, 60000);
    return () => { alive.current = false; window.clearInterval(timer); };
  }, []);
  useEffect(() => {
    let active = true, fetching = false;
    let refreshRequested = false;
    let controller: AbortController | undefined;
    const load = async () => {
      if (fetching || acting.current || document.hidden) return;
      fetching = true;
      const version = ++generation.current;
      const request = new AbortController();
      controller = request;
      readController.current = request;
      const timeout = window.setTimeout(() => request.abort(), 20000);
      try {
        const board = await api<KitchenBoard>("/api/admin/kitchen?fulfillment=" + fulfillment + "&store=" + encodeURIComponent(store.id), { signal: request.signal });
        if (active && version === generation.current) {
          setState({ key, filter, board });
          setStores(board.stores);
          setClock(Date.now());
        }
      } catch (error) {
        if (!active || version !== generation.current) return;
        if (error instanceof RequestError && error.status === 401) {
          refreshRequested = false;
          onExpired();
        } else {
          setState(current => ({
            key,
            filter,
            board: current?.filter === filter ? current.board : undefined,
            error: error instanceof Error ? error.message : "Chưa tải được bảng bếp.",
          }));
        }
      } finally {
        fetching = false;
        window.clearTimeout(timeout);
        if (readController.current === request) readController.current = null;
        if (active && refreshRequested) {
          refreshRequested = false;
          void load();
        }
      }
    };
    const wake = () => { if (!document.hidden) void load(); };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("kfc-storefront-state") : null;
    if (channel) channel.onmessage = (event) => {
      if (event.data !== "changed" || document.hidden) return;
      // A read already in flight may have sampled the board before this change.
      if (fetching) refreshRequested = true;
      else void load();
    };
    void load();
    const timer = window.setInterval(wake, 15000);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      active = false;
      controller?.abort();
      channel?.close();
      window.clearInterval(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [fulfillment, store.id, filter, key, onExpired]);
  const board = state?.filter === filter ? state.board : undefined;
  const error = state?.key === key ? state.error : undefined;
  const refreshing = state?.key !== key;
  const stale = !!board && (refreshing || !!error);
  const storeOptions = ["all", "none"].includes(store.id) || stores.some(entry => entry.id === store.id) ? stores : [...stores, store];
  const orderQuery = orderSearch.trim().replace(/^#\s*/, "").toUpperCase();
  const visibleCards = (board?.cards ?? []).filter(card => shortOrderCode(card.id).includes(orderQuery));
  const advance = async (card: KitchenCard) => {
    if (acting.current || locked || stale) return;
    const nextStatus = nextOrderStatuses(card).find(status => status !== "CANCELLED");
    if (!nextStatus) return;
    acting.current = true;
    setBusy(true);
    setActionError("");
    setNotice("");
    generation.current++;
    readController.current?.abort();
    try {
      await api("/api/admin/orders", { method: "PATCH", body: JSON.stringify({
        orderId: card.id, expectedStatus: card.status, nextStatus,
      }) });
      if (!alive.current) return;
      setNotice("Đã cập nhật trạng thái đơn.");
      if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel("kfc-storefront-state");
        channel.postMessage("changed");
        channel.close();
      }
    } catch (error) {
      if (!alive.current) return;
      if (error instanceof RequestError && error.status === 401) { onExpired(); return; }
      setActionError((error instanceof Error ? error.message : "Chưa cập nhật được đơn.") + " Bảng sẽ tải lại trạng thái; hãy kiểm tra trước khi thao tác tiếp.");
    } finally {
      acting.current = false;
      if (alive.current) { setBusy(false); setReload(value => value + 1); }
    }
  };
  return (
    <section className="kitchen-panel" aria-labelledby="kitchen-title">
      <div className="section-heading">
        <div><span className="eyebrow">MỖI THẺ MỘT ĐƠN · MỖI BƯỚC MỘT LẦN</span><h2 id="kitchen-title">Điều phối bếp</h2></div>
        <button className="button secondary" disabled={busy || locked} onClick={() => { setActionError(""); setReload(value => value + 1); }}>Làm mới bảng bếp</button>
      </div>
      <p className="small muted">Đơn đang xử lý trong 200 đơn gần nhất. Bảng cập nhật khi tab cùng trình duyệt báo thay đổi và tự tải lại mỗi 15 giây khi hiển thị.</p>
      <div className="kitchen-filters">
        <label className="kitchen-filter">Hình thức trên bảng bếp
          <select value={fulfillment} disabled={busy || locked} onChange={event => {
            setActionError("");
            setNotice("");
            setFulfillment(event.target.value as KitchenBoard["fulfillment"]);
            setReload(value => value + 1);
          }}>
            <option value="all">Tất cả hình thức</option><option value="pickup">Nhận tại cửa hàng</option><option value="delivery">Giao hàng</option>
          </select>
        </label>
        {(storeOptions.length > 0 || store.id !== "all") && <label className="kitchen-filter">Quán trên bảng bếp
          <select value={store.id} disabled={busy || locked} onChange={event => {
            const id = event.target.value;
            setActionError("");
            setNotice("");
            setStore(storeOptions.find(entry => entry.id === id) ?? { id, name: "" });
            setReload(value => value + 1);
          }}>
            <option value="all">Tất cả các quán</option>
            {storeOptions.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            <option value="none">Điểm nhận món chung</option>
          </select>
        </label>}
        <label className="kitchen-filter">Tìm mã đơn
          <input type="search" value={orderSearch} placeholder="Ví dụ #284A0868"
            onChange={event => setOrderSearch(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" && orderSearch) {
                event.preventDefault();
                setOrderSearch("");
              }
            }} />
        </label>
      </div>
      <SoldOutPanel locked={locked} onExpired={onExpired} onChanged={onMenuChanged} />
      {notice && <p role="status" className="notice-box">{notice}</p>}
      {actionError && <p role="alert" className="error-box">{actionError}</p>}
      {error && <p role="alert" className="error-box">{error}{board && " Đang hiển thị dữ liệu lần tải gần nhất. Tạm dừng chuyển trạng thái đơn đến khi đồng bộ lại."}</p>}
      {refreshing && <p role="status">Đang tải bảng bếp…</p>}
      {board && <>
        <p className="small muted">Nguồn: {board.sampledOrders}/{board.sampleLimit} đơn gần nhất · {board.cards.length} đơn trên bảng · cập nhật {new Date(board.generatedAt).toLocaleTimeString("vi-VN")}</p>
        {board.excludedActiveOrders > 0 && <p role="alert" className="error-box">Có {board.excludedActiveOrders} đơn đang xử lý thiếu dữ liệu hợp lệ, chưa đưa lên bảng. Hãy kiểm tra ở danh sách đơn.</p>}
        <section className="kitchen-preparation panel" aria-labelledby="prep-title">
          <div className="section-heading"><h3 id="prep-title">Cần chuẩn bị</h3><span className="eyebrow">CHỜ + ĐANG LÀM</span></div>
          {!board.preparation.length ? <p className="small muted">Không còn món chờ hoặc đang chuẩn bị trong bộ lọc này.</p> :
            <ul>{board.preparation.map(item => <li key={item.menuItemId}><strong>{item.name}</strong><span><b>{item.total}</b> phần · chờ {item.waiting} / đang làm {item.preparing}</span></li>)}</ul>}
        </section>
        {orderQuery && <p role="status" className="small muted">
          {visibleCards.length ? `${visibleCards.length}/${board.cards.length} đơn khớp mã tìm kiếm.` : "Không tìm thấy mã đơn đang xử lý."}
        </p>}
        {(!orderQuery || visibleCards.length > 0) && <div className="kitchen-columns">
          {kitchenStatuses.map(status => {
            const cards = visibleCards.filter(card => card.status === status);
            if (orderQuery && !cards.length) return null;
            return <section key={status} className={"kitchen-column kitchen-" + status.toLowerCase()} aria-label={labels[status]}>
              <header><h3>{labels[status]}</h3><span>{cards.length}</span></header>
              {!cards.length && <p className="kitchen-empty">Chưa có đơn ở bước này.</p>}
              {cards.map(card => <article className="kitchen-ticket" key={card.id} aria-label={"Đơn #" + shortOrderCode(card.id)}>
                <div className="section-heading"><strong>#{shortOrderCode(card.id)}</strong><span className="small">{card.fulfillment === "delivery" ? "Giao hàng" : "Đến lấy"}</span></div>
                {storeOptions.length > 0 && <p className="kitchen-store">{card.store?.name ?? "Điểm nhận món chung"}</p>}
                <time dateTime={card.createdAt}>Từ lúc đặt: {clock ? Math.max(0, Math.floor((clock - Date.parse(card.createdAt)) / 60000)) : 0} phút</time>
                <ul>{card.items.map(item => <li key={item.menuItemId}><b>{item.quantity}×</b><span>{item.name}</span></li>)}</ul>
                {card.note && <p className="kitchen-note">Ghi chú: {card.note}</p>}
                <button className="button primary full-width" disabled={busy || locked || stale} onClick={() => void advance(card)}>{actions[status]}</button>
                <button className="text-button" disabled={busy || locked} onClick={() => onOpenOrder(card.id)}>Mở chi tiết đơn</button>
              </article>)}
            </section>;
          })}
        </div>}
      </>}
    </section>
  );
}
