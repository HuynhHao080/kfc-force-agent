"use client";
import { useEffect, useRef, useState } from "react";
import { api, RequestError } from "@/lib/storefront-types";
import { normalizeVietnamese } from "@/lib/menu-search";
import type { AdminCatalog, CatalogMenuItem } from "@/lib/admin-types";

/**
 * Bếp báo "Hết món" / "Có lại" bằng một lần bấm. Chỉ đổi cờ còn món của đúng món đó (PATCH /api/admin/menu/availability);
 * agent đọc menu ở mỗi lượt nên từ tin nhắn kế tiếp không còn đề xuất món đang hết, và đơn đã chốt cũng bị chặn.
 */
export function SoldOutPanel({ locked, onExpired, onChanged }: {
  locked: boolean;
  onExpired: () => void;
  onChanged?: () => void;
}) {
  const [items, setItems] = useState<CatalogMenuItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ item: CatalogMenuItem; isAvailable: boolean } | null>(null);
  const [reload, setReload] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const catalog = await api<AdminCatalog>("/api/admin/menu");
        if (active) setItems(catalog.items.filter((item) => item.isActive));
      } catch (failure) {
        if (!active) return;
        if (failure instanceof RequestError && failure.status === 401) onExpired();
        else setError(failure instanceof Error ? failure.message : "Chưa tải được danh sách món.");
      }
    };
    void load();
    const wake = () => { if (!document.hidden) void load(); };
    window.addEventListener("focus", wake);
    return () => { active = false; window.removeEventListener("focus", wake); };
  }, [onExpired, reload]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const toggle = async (item: CatalogMenuItem, isAvailable: boolean) => {
    if (busy || locked) return;
    setBusy(true);
    setError("");
    setDone(null);
    try {
      await api("/api/admin/menu/availability", { method: "PATCH", body: JSON.stringify({ itemId: item.id, isAvailable }) });
      if (!alive.current) return;
      setDone({ item, isAvailable });
      if (!isAvailable) setQuery("");
      onChanged?.();
    } catch (failure) {
      if (!alive.current) return;
      if (failure instanceof RequestError && failure.status === 401) { onExpired(); return; }
      setError(failure instanceof Error ? failure.message : "Chưa cập nhật được món.");
    } finally {
      if (alive.current) { setBusy(false); setReload((value) => value + 1); }
    }
  };
  const soldOut = (items ?? []).filter((item) => !item.isAvailable).sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const words = normalizeVietnamese(query).split(/\s+/).filter(Boolean);
  const matches = words.length && query.trim().length >= 2
    ? (items ?? []).filter((item) => item.isAvailable && words.every((word) => normalizeVietnamese(item.name).includes(word))).slice(0, 6)
    : [];
  return (
    <section className="kitchen-sold-out panel" aria-labelledby="sold-out-title">
      <div className="section-heading"><h3 id="sold-out-title">Món tạm hết</h3><span className="eyebrow">AGENT KHÔNG BÁN MÓN ĐANG HẾT</span></div>
      {done && <p role="status" className="notice-box">
        {done.isAvailable ? `Đã mở bán lại "${done.item.name}".` : `Đã báo hết "${done.item.name}". Từ tin nhắn kế tiếp, agent không bán món này và đơn có món này không chốt được.`}
        {" "}<button className="text-button" disabled={busy || locked} onClick={() => void toggle(done.item, !done.isAvailable)}>Hoàn tác</button>
      </p>}
      {error && <p role="alert" className="error-box">{error}</p>}
      {!items ? <p role="status" className="small muted">Đang tải danh sách món…</p> : !soldOut.length
        ? <p className="small muted">Chưa có món nào đang báo hết.</p>
        : <ul aria-label="Món đang báo hết">{soldOut.map((item) =>
          <li key={item.id}><strong>{item.name}</strong>
            <button className="button secondary" disabled={busy || locked} onClick={() => void toggle(item, true)}>Có lại</button></li>)}</ul>}
      <label className="kitchen-sold-out-search">Báo hết món
        <input type="search" value={query} maxLength={60} disabled={busy || locked || !items} placeholder="Gõ tên món, ví dụ: gà cay"
          onChange={(event) => { setDone(null); setQuery(event.target.value); }} />
      </label>
      {words.length > 0 && query.trim().length >= 2 && (!matches.length
        ? <p className="small muted">Không có món đang bán khớp tên này.</p>
        : <ul aria-label="Món khớp tên">{matches.map((item) =>
          <li key={item.id}><span>{item.name}</span>
            <button className="button primary" disabled={busy || locked} onClick={() => void toggle(item, false)}>Hết món</button></li>)}</ul>)}
    </section>
  );
}
