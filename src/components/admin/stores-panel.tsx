"use client";
import { useEffect, useRef, useState } from "react";
import { api, RequestError } from "@/lib/storefront-types";
import { defaultShopSettings } from "@/lib/shop-settings";
import { parseCoordinates } from "@/lib/store-coordinates";
import type { Store, StoreView } from "@/lib/types/store";
import type { SaveStore } from "@/lib/validation/store";
import { readShopHours, ShopHoursFields } from "./shop-hours-fields";

const COORDINATE_ERROR = "Toạ độ chưa đúng. Hãy dán hai số từ Google Maps, ví dụ 10.95, 106.82.";
/** Phần của quán được gửi lên máy chủ; ngày cập nhật do máy chủ ghi. */
function savedFields(store: Store): SaveStore {
  const { updatedAt, ...fields } = store;
  void updatedAt;
  return fields;
}

export function StoresPanel({ onExpired, onChanged }: { onExpired: () => void; onChanged: () => void }) {
  const [stores, setStores] = useState<StoreView[] | null>(null);
  const [editing, setEditing] = useState<Store | "new" | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [coordinateError, setCoordinateError] = useState("");
  const working = useRef(false);
  const formOpen = useRef(false);
  const alive = useRef(false);
  const alert = useRef<HTMLParagraphElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (error) alert.current?.focus(); }, [error]);
  // Mở form thì vào ô đầu tiên; đóng form thì quay về nút Thêm quán, để người dùng bàn phím không bị lạc.
  useEffect(() => {
    if (editing) nameInput.current?.focus();
    else if (formOpen.current) addButton.current?.focus();
    formOpen.current = !!editing;
  }, [editing]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    api<{ stores: StoreView[] }>("/api/admin/stores", { signal: controller.signal }).then(value => {
      if (active) setStores(value.stores);
    }).catch(err => {
      if (!active) return;
      if (err instanceof RequestError && err.status === 401) onExpired();
      else setError(err instanceof Error ? err.message : "Chưa tải được danh sách quán.");
    }).finally(() => window.clearTimeout(timeout));
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [reload, onExpired]);
  const open = (target: Store | "new" | null) => { setEditing(target); setError(""); setNotice(""); setCoordinateError(""); };
  const send = async (store: SaveStore, done: string) => {
    if (working.current) return;
    working.current = true; setBusy(true); setError(""); setNotice("");
    try {
      await api<Store>("/api/admin/stores", { method: store.id ? "PATCH" : "POST", body: JSON.stringify(store) });
      if (!alive.current) return;
      setEditing(null); setNotice(done); setReload(value => value + 1);
      onChanged();
    } catch (err) {
      if (!alive.current) return;
      if (err instanceof RequestError && err.status === 401) onExpired();
      else setError(err instanceof Error ? err.message : "Chưa lưu được quán.");
    } finally { working.current = false; if (alive.current) setBusy(false); }
  };
  const submit = (form: HTMLFormElement) => {
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? "");
    const point = parseCoordinates(text("coordinates"));
    if (!point) {
      setCoordinateError(COORDINATE_ERROR);
      form.querySelector<HTMLInputElement>("input[name=coordinates]")?.focus();
      return;
    }
    const existing = editing && editing !== "new" ? editing : null;
    void send({
      ...(existing ? { id: existing.id, revision: existing.revision } : {}),
      name: text("name"), area: text("area"), address: text("address"), phone: text("phone"), ...point,
      acceptingOrders: data.has("acceptingOrders"), pickupEnabled: data.has("pickupEnabled"), deliveryEnabled: data.has("deliveryEnabled"),
      scheduleEnabled: data.has("scheduleEnabled"), hours: readShopHours(data), isActive: existing?.isActive ?? true,
    }, existing ? "Đã lưu quán. Đơn đã đặt giữ nguyên thông tin cũ." : "Đã thêm quán.");
  };
  const areas = [...new Set(stores?.map(({ store }) => store.area))];
  const draft = editing === "new" ? null : editing;
  return <section className="shop-settings-panel stores-panel panel" aria-labelledby="stores-title">
    <div className="section-heading"><div><span className="eyebrow">NHIỀU ĐIỂM NHẬN MÓN · DỮ LIỆU DEMO</span><h2 id="stores-title">Các quán</h2></div>
      <button className="text-button" disabled={busy} onClick={() => { open(null); setReload(value => value + 1); }}>
        {editing ? "Tải lại · bỏ thay đổi chưa lưu" : "Tải lại danh sách"}
      </button></div>
    <p className="small muted">Chỉ nhập quán demo do nhóm đặt, không dùng tên hay địa chỉ quán KFC thật. Phí giao, tiền món tối thiểu và giờ nhận đơn chung ở trên vẫn áp dụng cho mọi quán. Ẩn quán không huỷ các đơn đang xử lý.</p>
    {error && <p ref={alert} tabIndex={-1} role="alert" className="error-box">{error}</p>}
    {notice && <p role="status" className="notice-box">{notice}</p>}
    {!stores ? !error && <p role="status">Đang tải danh sách quán…</p> : <>
      {!stores.length && <p className="notice-box">Chưa có quán nào. Mọi đơn vào điểm nhận món chung ở trên.</p>}
      {areas.map(area => <section key={area} className="store-area" aria-label={area}>
        <h3>{area}</h3>
        <ul>{stores.filter(({ store }) => store.area === area).map(({ store, availability }) => <li key={store.id}>
          <div><strong>{store.name}</strong>{!store.isActive && <span className="store-hidden">Đang ẩn</span>}
            <p>{store.address}</p>
            <p className="small muted">{store.isActive ? "Tại lần tải: " + availability.message : "Khách không đặt được ở quán đang ẩn."}</p></div>
          <div className="store-actions">
            <button className="button secondary" disabled={busy || !!editing} aria-label={"Sửa " + store.name} onClick={() => open(store)}>Sửa</button>
            <button className="button secondary" disabled={busy || !!editing} aria-label={(store.isActive ? "Ẩn " : "Hiện ") + store.name}
              onClick={() => void send({ ...savedFields(store), isActive: !store.isActive }, store.isActive ? "Đã ẩn quán." : "Đã hiện lại quán.")}>{store.isActive ? "Ẩn" : "Hiện"}</button>
          </div>
        </li>)}</ul>
      </section>)}
      <button ref={addButton} className="button primary" disabled={busy || !!editing} onClick={() => open("new")}>Thêm quán</button>
      {editing && <form key={draft?.revision ?? "new"} className="store-form" aria-label={draft ? "Sửa " + draft.name : "Thêm quán"}
        onSubmit={event => { event.preventDefault(); submit(event.currentTarget); }}>
        <h3>{draft ? "Sửa " + draft.name : "Thêm quán"}</h3>
        <fieldset className="checkout-fields" disabled={busy}>
          <legend className="sr-only">Thông tin quán</legend>
          <div className="shop-fields-grid">
            <label>Tên quán<input ref={nameInput} name="name" defaultValue={draft?.name} minLength={2} maxLength={60} placeholder="Quán demo A" required /></label>
            <label>Khu vực<input name="area" defaultValue={draft?.area} minLength={2} maxLength={60} list="store-areas" required /></label>
          </div>
          <datalist id="store-areas">{areas.map(area => <option key={area} value={area} />)}</datalist>
          <label>Địa chỉ<input name="address" defaultValue={draft?.address} minLength={5} maxLength={300} required /></label>
          <div className="shop-fields-grid">
            <label>Toạ độ (dán từ Google Maps)<input name="coordinates" defaultValue={draft ? draft.latitude + ", " + draft.longitude : ""} placeholder="10.95, 106.82"
              aria-invalid={!!coordinateError} aria-describedby={coordinateError ? "store-coordinates-error" : undefined} required
              onBlur={event => setCoordinateError(event.target.value.trim() && !parseCoordinates(event.target.value) ? COORDINATE_ERROR : "")} />
              {coordinateError && <span id="store-coordinates-error" role="alert" className="field-error">{coordinateError}</span>}</label>
            <label>Điện thoại<input name="phone" defaultValue={draft?.phone} maxLength={15} placeholder="Để trống nếu không công bố" /></label>
          </div>
          <div className="shop-toggles">
            <label className="checkbox-label"><input name="acceptingOrders" type="checkbox" defaultChecked={draft?.acceptingOrders ?? true} /> Nhận đơn mới</label>
            <label className="checkbox-label"><input name="pickupEnabled" type="checkbox" defaultChecked={draft?.pickupEnabled ?? true} /> Cho phép nhận tại quán</label>
            <label className="checkbox-label"><input name="deliveryEnabled" type="checkbox" defaultChecked={draft?.deliveryEnabled ?? true} /> Cho phép giao hàng demo</label>
          </div>
          <label className="checkbox-label"><input name="scheduleEnabled" type="checkbox" defaultChecked={draft?.scheduleEnabled ?? false} /> Giới hạn nhận đơn theo lịch bên dưới</label>
          <ShopHoursFields hours={draft?.hours ?? defaultShopSettings().hours} />
        </fieldset>
        <div className="store-actions">
          <button className="button primary" type="submit" disabled={busy}>{busy ? "Đang lưu…" : "Lưu quán"}</button>
          <button className="button secondary" type="button" disabled={busy} onClick={() => open(null)}>Bỏ thay đổi</button>
        </div>
      </form>}
    </>}
  </section>;
}
