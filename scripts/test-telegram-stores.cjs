/* eslint-disable @typescript-eslint/no-require-imports -- Offline end-to-end tests: choosing a demo store inside Telegram. Synthetic stores, people and locations; no network. */
const { hooks, calls, services, runtime, customer, finish, captureLogs, onDisk } = require("./telegram-ordering-harness.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { defaultShopSettings, shopAvailability } = require("../src/lib/shop-settings.ts");
const distance = require("../src/lib/store-distance.ts");

/** A store as the server shows it at `now`; pure data for the functions that only calculate. */
const NOON = Date.parse("2026-12-24T05:00:00.000Z"); // 12:00 in Vietnam, a Thursday
const hours = (opensAt, closesAt, closed = false) => defaultShopSettings().hours.map((day) => ({ ...day, opensAt, closesAt, closed }));
const EARLY = { scheduleEnabled: true, hours: hours("06:00", "10:00") };
const view = (name, latitude, changes = {}, now = NOON) => {
  const store = { id: name, name, area: "Khu A", address: `Số 1 đường ${name}`, phone: "", latitude, longitude: 106, acceptingOrders: true, pickupEnabled: true,
    deliveryEnabled: true, scheduleEnabled: false, hours: hours("08:00", "22:00"), isActive: true, revision: "r", updatedAt: "", ...changes };
  return { store, availability: shopAvailability(store, now) };
};

test("01 distance: great circle, in kilometres", () => {
  assert.equal(distance.distanceKm({ latitude: 10, longitude: 106 }, { latitude: 10, longitude: 106 }), 0);
  assert.ok(Math.abs(distance.distanceKm({ latitude: 10, longitude: 106 }, { latitude: 11, longitude: 106 }) - 111.19) < 0.05);
  assert.ok(Math.abs(distance.distanceKm({ latitude: 10, longitude: 106 }, { latitude: 10, longitude: 107 }) - 109.5) < 0.1, "a degree east is shorter away from the equator");
});

test("02 distance labels never look more exact than they are", () => {
  assert.deepEqual([0, 0.04, 0.1, 1.24, 5, 99.96, 123.4].map(distance.distanceLabel),
    ["dưới 0,1 km", "dưới 0,1 km", "khoảng 0,1 km", "khoảng 1,2 km", "khoảng 5 km", "khoảng 100 km", "khoảng 123 km"]);
});

test("03 nearest: three by distance, plus the nearest open one when all three are closed", () => {
  const here = { latitude: 10, longitude: 106 }, names = (views, fulfillment = "pickup") => distance.nearestStores(views, here, fulfillment).map(({ view: { store } }) => store.name);
  const five = [view("E", 10.5), view("B", 10.2), view("A", 10.1), view("D", 10.4), view("C", 10.3)];
  assert.deepEqual(names(five), ["A", "B", "C"]);
  assert.ok(Math.abs(distance.nearestStores(five, here, "pickup")[0].km - 11.12) < 0.05);
  assert.deepEqual(names([view("E", 10.5), view("B", 10.2, EARLY), view("A", 10.1, EARLY), view("D", 10.4), view("C", 10.3, EARLY)]), ["A", "B", "C", "D"]);
  assert.deepEqual(names([view("B", 10.2, EARLY), view("A", 10.1, EARLY), view("D", 10.4, EARLY), view("C", 10.3, EARLY)]), ["A", "B", "C"], "nothing open to add");
  assert.deepEqual(names([view("A", 10.1, { deliveryEnabled: false }), view("B", 10.2)], "delivery"), ["B"]);
  assert.deepEqual(names([view("Đ", 10.1), view("B", 10.1), view("A", 10.1)]), ["A", "B", "Đ"], "same distance: by name");
});

test("04 opening label: why a store takes no orders now", () => {
  const label = (changes, now = NOON) => distance.openingLabel(view("A", 10, changes, now));
  assert.equal(label({}), "đang mở");
  assert.equal(label({ scheduleEnabled: true, hours: hours("08:00", "20:00") }), "đang mở");
  assert.equal(label({ scheduleEnabled: true, hours: hours("13:00", "20:00") }), "đang ngoài giờ (hôm nay 13:00–20:00)");
  assert.equal(label({ scheduleEnabled: true, hours: hours("08:00", "20:00", true) }), "hôm nay nghỉ");
  assert.equal(label({ acceptingOrders: false, scheduleEnabled: true, hours: hours("13:00", "20:00") }), "tạm ngừng nhận đơn");
  // 23:30 on Thursday in Vietnam is still Thursday there, although the server clock (UTC) reads 16:30.
  const thursdayOnly = defaultShopSettings().hours.map((day) => ({ ...day, opensAt: "08:00", closesAt: "20:00", closed: day.day !== 4 }));
  assert.equal(label({ scheduleEnabled: true, hours: thursdayOnly }, Date.parse("2026-12-24T16:30:00.000Z")), "đang ngoài giờ (hôm nay 08:00–20:00)");
  assert.equal(label({ scheduleEnabled: true, hours: thursdayOnly }, Date.parse("2026-12-24T17:30:00.000Z")), "hôm nay nghỉ", "00:30 on Friday in Vietnam");
});

/** Easy to find wherever it might leak. */
const HERE = { latitude: 10.123457, longitude: 106.765433 };
const LEAK = /10[.,]12345|106[.,]76543/;
const NOT_NEEDED = "Mình chỉ cần vị trí ở bước chọn quán, nên không dùng và không lưu vị trí bạn vừa gửi.";
const history = async (who) => {
  const session = await services.sessionService.getActiveSession(who.userId);
  return session ? (await services.sessionService.getMessages(session.id)).map((entry) => entry.content) : [];
};

test("05 a location nobody asked for is not used and not kept", async () => {
  const vy = customer(700000101);
  await vy.say("/start");
  const logs = await captureLogs(() => vy.location(HERE));
  assert.equal(vy.last().text, NOT_NEEDED);
  assert.deepEqual(calls.at(-1).reply_markup, { remove_keyboard: true }, "a keyboard left from an earlier checkout goes away");
  assert.doesNotMatch(logs + onDisk() + JSON.stringify(calls), LEAK);
});

test("06 while staff hold the chat a location gets no answer; staff see that one was sent, never where", async () => {
  const vy = customer(700000102);
  await vy.say("/start");
  await services.channelStaffService.takeOver(vy.userId, "admin", (await vy.state()).revision);
  const logs = await captureLogs(() => vy.location(HERE));
  assert.deepEqual(calls.filter((call) => call.method === "sendMessage"), []);
  assert.deepEqual(await history(vy), ["[Khách gửi vị trí]"]);
  assert.doesNotMatch(logs + onDisk(), LEAK);
});

// ---- Choosing by area, then ordering (R-STORE-03) ----
const storeInput = (name, changes = {}) => ({ name, area: "Khu A", address: `Số 1 đường ${name}`, phone: "", latitude: 10.95, longitude: 106.82, acceptingOrders: true,
  pickupEnabled: true, deliveryEnabled: true, scheduleEnabled: false, hours: hours("08:00", "22:00"), isActive: true, ...changes });
async function edit(id, changes) {
  const { updatedAt, ...fields } = (await services.storeService.list()).find(({ store }) => store.id === id).store;
  void updatedAt;
  return services.storeService.save({ ...fields, ...changes });
}
/** Exactly these stores are active from now on; returned by name. */
async function openStores(...inputs) {
  for (const { store } of await services.storeService.active()) await edit(store.id, { isActive: false });
  const saved = {};
  for (const input of inputs) saved[input.name] = await services.storeService.save(input);
  return saved;
}
/** Opening hours that do not include this moment, whatever time the test runs at. */
const outsideHours = () => {
  const afternoon = new Date(Date.now() + 7 * 3600000).getUTCHours() >= 12;
  return { scheduleEnabled: true, hours: afternoon ? hours("01:00", "02:00") : hours("13:00", "14:00") };
};
const ACTION = { location: "Gửi vị trí của tôi", areas: "Chọn theo khu vực", cancel: "Huỷ chốt đơn" };
const ASK_PICKUP = "Bạn muốn nhận ở quán nào?", ASK_DELIVERY = "Quán nào giao cho bạn?";
/** One Pepsi in the cart, straight from the server, then checkout up to the chosen way of receiving it. */
async function checkout(who, how = "Nhận tại quán") {
  const pepsi = (await services.menuService.getMenuItems()).find((entry) => entry.name === "Pepsi (Lon)");
  if (!(await who.cart()).length) await services.cartService.addMenuItem(who.userId, pepsi, 1);
  await who.say("/giohang");
  await who.tap("Chốt đơn");
  return who.tap(how);
}
async function nameAndPhone(who, phone = "0900000101") {
  await who.tap("Dùng tên này");
  return who.say(phone);
}
/** Money is written with a no-break space before the sign. */
const plain = (value) => value.replace(/\u00a0/g, " ");
const sentTexts = () => calls.filter((call) => call.method === "sendMessage" || call.method === "editMessageText").map((call) => plain(call.text));
const askedForLocation = (who) => who.screen().messages.some((entry) => entry.text.includes("Gửi vị trí của tôi")) || calls.some((call) => JSON.stringify(call).includes("request_location"));

test("07 no active store: the pickup flow is word for word what it was", async () => {
  await openStores();
  const vy = customer(700000107);
  const seen = [(await checkout(vy)).text, (await vy.tap("Dùng tên này")).text];
  await vy.say("0900000107");
  assert.deepEqual([...seen, ...sentTexts()], [
    "Tên người nhận: Vy\nBấm “Dùng tên này” hoặc nhắn tên khác.",
    "Bạn nhắn số điện thoại Việt Nam để cửa hàng liên hệ khi cần nhé (ví dụ 0901234567).",
    "Đã nhận số 0900000107.",
    ["Bạn kiểm tra lại đơn nhé:", "- 1 × Pepsi (Lon): 20.000 ₫", "Tạm tính: 20.000 ₫", "Tổng: 20.000 ₫ (thanh toán khi nhận món)", "Giá demo, chưa thanh toán.",
      "Nhận tại quán", "Người nhận: Vy · 0900000107", "Bấm “Đặt đơn” để gửi đơn tới cửa hàng.", "Bạn có thể bấm “Sửa thông tin” nếu cần thay đổi.",
      "Có mã giảm giá? Nhắn “mã” kèm mã của bạn, hoặc “xem mã” để xem mã đang chạy."].join("\n"),
  ]);
  assert.deepEqual(vy.labels(), ["Đặt đơn", "Sửa thông tin", "Huỷ chốt đơn"]);
  await vy.tap("Đặt đơn");
  const [order] = await vy.orders();
  assert.equal(order.store.id, undefined, "the general pickup point");
});

test("08 one store: no question, and the review says where to go", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B", { pickupEnabled: false }));
  const vy = customer(700000108);
  assert.match((await checkout(vy)).text, /^Tên người nhận: Vy/);
  await nameAndPhone(vy);
  assert.match(vy.last().text, /\nNhận tại: Quán demo A, Số 1 đường Quán demo A\n/);
  assert.deepEqual(vy.labels(), ["Đặt đơn", "Sửa thông tin", "Huỷ chốt đơn"], "nothing to change to");
  await vy.tap("Đặt đơn");
  assert.equal((await vy.orders())[0].store.id, a.id);
});

test("09 several stores: area, store, then the order belongs to the store the customer chose", async () => {
  const { "Quán demo C": c } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B", { area: "Khu B" }), storeInput("Quán demo C", { area: "Khu B" }));
  const vy = customer(700000109);
  await checkout(vy);
  assert.equal(vy.last().text, `${ASK_PICKUP}\nBấm “Gửi vị trí của tôi” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI. Không gửi được hoặc không muốn gửi thì bạn chọn theo khu vực nhé.`);
  assert.deepEqual(vy.screen().keyboard, [[{ text: ACTION.location, request_location: true }], [{ text: ACTION.areas }], [{ text: ACTION.cancel }]]);
  await vy.say(ACTION.areas);
  assert.equal(vy.keys(), null, "the location keyboard goes away");
  assert.deepEqual(vy.labels(), ["Khu A (1 quán)", "Khu B (2 quán)", ACTION.cancel]);
  const list = vy.last().id;
  await vy.tap("Khu B (2 quán)");
  assert.match(vy.last().text, /Quán demo B · đang mở\n\s*Số 1 đường Quán demo B\n.*Quán demo C · đang mở/);
  assert.deepEqual(vy.labels(), ["Quán demo B", "Quán demo C", "Chọn khu vực khác", ACTION.cancel]);
  await vy.tap("Chọn khu vực khác");
  await vy.tap("Khu B (2 quán)");
  await vy.tap("Quán demo C");
  assert.equal(vy.last().id, list, "browsing stores stays in one message");
  assert.match(vy.last().text, /^Đã chọn Quán demo C\.\nTên người nhận: Vy/);
  await nameAndPhone(vy);
  assert.match(vy.last().text, /\nNhận tại: Quán demo C, Số 1 đường Quán demo C\n/);
  assert.deepEqual(vy.labels(), ["Đặt đơn", "Đổi quán", "Sửa thông tin", ACTION.cancel]);
  await vy.tap("Đặt đơn");
  const [order] = await vy.orders();
  assert.deepEqual([order.store.id, order.store.name, order.store.address], [c.id, "Quán demo C", "Số 1 đường Quán demo C"]);
});

test("10 delivery asks which store delivers; the fee does not change", async () => {
  const { "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000110);
  await checkout(vy, "Giao hàng");
  assert.ok(vy.last().text.startsWith(ASK_DELIVERY));
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo B");
  await nameAndPhone(vy);
  await vy.say("12 đường Thử Nghiệm, phường Demo");
  assert.match(plain(vy.last().text), /Phí giao: 15\.000 ₫\nTổng: 35\.000 ₫/);
  assert.match(vy.last().text, /\nQuán giao: Quán demo B\nGiao tới: 12 đường Thử Nghiệm, phường Demo\n/);
  await vy.tap("Đặt đơn");
  const [order] = await vy.orders();
  assert.deepEqual([order.store.id, order.total], [b.id, 35000]);
});

test("11 store lists: one area opens directly, long lists have pages, closed stores show why and have no button", async () => {
  await openStores(...Array.from({ length: 9 }, (_, index) => storeInput(`Quán số ${index + 1}`, index === 1 ? outsideHours() : index === 2 ? { acceptingOrders: false } : {})));
  const vy = customer(700000111);
  await checkout(vy);
  await vy.say(ACTION.areas);
  assert.match(vy.last().text, /Khu A \(trang 1\/2\)/);
  assert.match(vy.last().text, /Quán số 2 · đang ngoài giờ \(hôm nay \d\d:00–\d\d:00\)/);
  assert.match(vy.last().text, /Quán số 3 · tạm ngừng nhận đơn/);
  assert.deepEqual(vy.labels(), ["Quán số 1", "Quán số 4", "Quán số 5", "Quán số 6", "Quán số 7", "Quán số 8", "Sau", ACTION.cancel], "one area: nothing else to choose");
  await vy.tap("Sau");
  assert.deepEqual(vy.labels(), ["Quán số 9", "Trước", ACTION.cancel]);
  // An area where nobody takes orders still explains itself and leads back.
  await openStores(storeInput("Quán demo A", outsideHours()), storeInput("Quán demo B", { area: "Khu B" }));
  const an = customer(700000211);
  await checkout(an);
  await an.say(ACTION.areas);
  await an.tap("Khu A (1 quán)");
  assert.match(an.last().text, /chưa có quán nào đang nhận đơn/);
  assert.deepEqual(an.labels(), ["Chọn khu vực khác", ACTION.cancel]);
});

test("12 an area renamed while the customer is choosing never opens another area", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B", { area: "Khu B" }));
  const vy = customer(700000112);
  await checkout(vy);
  await vy.say(ACTION.areas);
  const old = vy.find("Khu A (1 quán)");
  await edit(a.id, { area: "Khu C" });
  await vy.post([vy.press(old)]);
  assert.match(vy.last().text, /khu vực/i);
  assert.deepEqual(vy.labels(), ["Khu B (1 quán)", "Khu C (1 quán)", ACTION.cancel]);
  for (const data of ["store-areas:999", "store-area:000000000000:0", "store-area:xyz:0", "store-area:000000000000", "store:khong_co", "store-areas:-1"]) {
    await vy.post([vy.press({ entry: vy.last(), button: { callback_data: data } })]);
    assert.ok(vy.last().text.length > 5, data);
    assert.equal((await vy.state()).checkout.storeId, undefined, data);
  }
});

test("13 nobody can take the order: said before any location is asked for, and the cart stays", async () => {
  await openStores(storeInput("Quán demo A", outsideHours()), storeInput("Quán demo B", { acceptingOrders: false }));
  const vy = customer(700000113);
  await checkout(vy);
  assert.match(vy.last().text, /Quán demo A: đang ngoài giờ \(hôm nay \d\d:00–\d\d:00\)/);
  assert.match(vy.last().text, /Quán demo B: tạm ngừng nhận đơn/);
  assert.equal((await vy.state()).checkout, null);
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  assert.equal(askedForLocation(vy), false);

  await openStores(storeInput("Quán demo A", { pickupEnabled: false }), storeInput("Quán demo B", { pickupEnabled: false }));
  const an = customer(700000213);
  await checkout(an);
  assert.match(an.last().text, /đang tắt hình thức nhận tại quán[^]*nhận món thế nào/);
  assert.equal(askedForLocation(an), false);

  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const { updatedAt, ...settings } = (await services.shopService.view()).settings;
  void updatedAt;
  const closed = await services.shopService.save({ ...settings, acceptingOrders: false });
  const chi = customer(700000313);
  await checkout(chi);
  assert.match(chi.last().text, /tạm ngừng nhận đơn/);
  assert.equal(askedForLocation(chi), false);
  assert.deepEqual(await chi.cart(), ["1 × Pepsi (Lon)"]);
  await services.shopService.save({ ...settings, revision: closed.revision ?? closed.settings.revision });
});

/** To the review with this store chosen by area. */
async function reviewAt(who, name, phone) {
  await checkout(who);
  await who.say(ACTION.areas);
  await who.tap(name);
  return nameAndPhone(who, phone);
}

test("14 the store closes after the review: no order, choose again, nothing to type again", async () => {
  const { "Quán demo A": a, "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000114);
  await reviewAt(vy, "Quán demo A", "0900000114");
  await edit(a.id, outsideHours());
  await vy.tap("Đặt đơn");
  assert.deepEqual(await vy.orders(), []);
  assert.match(vy.last().text, new RegExp(`Quán demo A đang ngoài giờ[^]*${ASK_PICKUP.replace("?", "\\?")}`));
  const { checkout: draft } = await vy.state();
  assert.deepEqual([draft.step, draft.customerName, draft.phone, draft.storeId], ["store", "Vy", "0900000114", undefined]);
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  await vy.say(ACTION.areas);
  assert.deepEqual(vy.labels(), ["Quán demo B", ACTION.cancel]);
  await vy.tap("Quán demo B");
  assert.match(vy.last().text, /Nhận tại: Quán demo B/, "straight back to the review");
  await vy.tap("Đặt đơn");
  assert.equal((await vy.orders())[0].store.id, b.id);
});

test("15 the store's address changes after the review: the customer sees the new one before ordering", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000115);
  await reviewAt(vy, "Quán demo A");
  await edit(a.id, { address: "Số 99 đường Mới" });
  await vy.tap("Đặt đơn");
  assert.deepEqual(await vy.orders(), []);
  assert.match(vy.last().text, /Thông tin quán vừa thay đổi[^]*Nhận tại: Quán demo A, Số 99 đường Mới/);
  await vy.tap("Đặt đơn");
  assert.equal((await vy.orders())[0].store.address, "Số 99 đường Mới");
});

test("15b a review sent again after the store changed is a new review: its button orders at once", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000415);
  await reviewAt(vy, "Quán demo A");
  await edit(a.id, { address: "Số 99 đường Mới" });
  await vy.say("quán nào đang mở");
  assert.match(vy.last().text, /Nhận tại: Quán demo A, Số 99 đường Mới/);
  await vy.tap("Đặt đơn");
  const [order] = await vy.orders();
  assert.equal(order?.store.address, "Số 99 đường Mới", "the customer has seen this address, so nothing is asked again");
});

test("16 a double tap on Đặt đơn makes one order, even when the store closes in between", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000116);
  await reviewAt(vy, "Quán demo A");
  const order = vy.press(vy.find("Đặt đơn"));
  await vy.post([order, order]);
  await edit(a.id, { isActive: false });
  await vy.post([order]);
  assert.equal((await vy.orders()).length, 1);
  assert.match(vy.last().text, /đã được đặt rồi/);
});

test("17 changing the store or the way of receiving keeps everything else", async () => {
  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"), storeInput("Quán demo C", { deliveryEnabled: false }));
  const vy = customer(700000117);
  await reviewAt(vy, "Quán demo A", "0900000117");
  await vy.tap("Đổi quán");
  assert.ok(vy.last().text.startsWith(ASK_PICKUP));
  assert.deepEqual(vy.keys(), [ACTION.location, ACTION.areas, ACTION.cancel]);
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo B");
  assert.match(vy.last().text, /Nhận tại: Quán demo B[^]*Người nhận: Vy · 0900000117/);
  // B also delivers: only the address is missing.
  await vy.tap("Sửa thông tin");
  await vy.tap("Đổi cách nhận");
  await vy.tap("Giao hàng");
  assert.match(vy.last().text, /địa chỉ giao hàng/);
  await vy.say("12 đường Thử Nghiệm, phường Demo");
  assert.match(vy.last().text, /Quán giao: Quán demo B/);
  // C does not deliver: the store is asked again, with the reason.
  await vy.tap("Sửa thông tin");
  await vy.tap("Đổi cách nhận");
  await vy.tap("Nhận tại quán");
  await vy.tap("Đổi quán");
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo C");
  await vy.tap("Sửa thông tin");
  await vy.tap("Đổi cách nhận");
  await vy.tap("Giao hàng");
  assert.match(vy.last().text, new RegExp(`Quán demo C đang tắt hình thức[^]*${ASK_DELIVERY.replace("?", "\\?")}`));
});

test("18 the location keyboard never outlives the step", async () => {
  const { "Quán demo A": a, "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000118);
  const gone = (why) => { assert.equal(vy.keys(), null, why); };
  await checkout(vy);
  await vy.say(ACTION.areas);
  // Reopening the question retires the previous store list. Cancellation stays valid for the draft.
  const [pick, cancel] = ["Quán demo A", ACTION.cancel].map((label) => vy.press(vy.find(label)));
  const first = (await vy.state()).checkout;
  await vy.say("/giohang");
  await vy.tap("Chốt đơn");
  assert.ok(vy.keys(), "asked again");
  await vy.post([pick]);
  gone("older store button");
  const kept = (await vy.state()).checkout;
  assert.equal(kept.step, "store");
  assert.equal(kept.storeId, undefined);
  assert.equal(kept.cancelToken, first.cancelToken);
  await vy.say(ACTION.cancel);
  assert.equal((await vy.state()).checkout, null);

  await checkout(vy);
  assert.ok(vy.keys(), "asked again");
  const before = (await vy.state()).checkout;
  assert.ok(before.cancelToken);
  assert.notEqual(before.cancelToken, first.cancelToken);
  await vy.post([cancel]);
  gone("older cancellation button");
  const after = (await vy.state()).checkout;
  assert.equal(after.cancelToken, before.cancelToken);
  assert.equal(after.step, "store");
  assert.equal(after.fulfillment, before.fulfillment);
  assert.equal(after.locationKeyboard, undefined);
  assert.ok(vy.find("Tiếp tục chốt đơn"));
  await vy.say(ACTION.cancel);
  assert.equal((await vy.state()).checkout, null);
  gone("cancelled the current draft");
  await checkout(vy);
  await vy.say(ACTION.cancel);
  gone("cancelled on the keyboard");
  assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
  await checkout(vy);
  await edit(a.id, { acceptingOrders: false });
  await edit(b.id, { acceptingOrders: false });
  await vy.say("/giohang");
  await vy.tap("Chốt đơn");
  assert.match(vy.last().text, /tạm ngừng nhận đơn/);
  gone("every store closed");
  await edit(a.id, { acceptingOrders: true });
  await edit(b.id, { acceptingOrders: true });
  await checkout(vy);
  await services.channelStateService.update("telegram", vy.userId, (state) => ({ checkout: { ...state.checkout, startedAt: new Date(Date.now() - 31 * 60000).toISOString() } }));
  await vy.say(ACTION.areas);
  gone("the checkout had expired");
  assert.ok(vy.find("Chốt đơn"));
});

test("19 a store button from an older list does not change an order in progress", async () => {
  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000119);
  await checkout(vy);
  await vy.say(ACTION.areas);
  const pickB = vy.press(vy.find("Quán demo B"));
  await vy.tap("Quán demo A");
  await vy.post([pickB]);
  assert.match(vy.last().text, /Đổi quán[^]*Tên người nhận/);
  await nameAndPhone(vy);
  assert.match(vy.last().text, /Nhận tại: Quán demo A/);
});

test("19a a button from the cancelled pickup draft cannot choose a store for delivery", async () => {
  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000291);
  await checkout(vy);
  await vy.say(ACTION.areas);
  const old = vy.press(vy.find("Quán demo A"));
  await vy.say(ACTION.cancel);
  assert.equal((await vy.state()).checkout, null);
  await checkout(vy, "Giao hàng");
  const before = (await vy.state()).checkout;
  assert.equal(before.fulfillment, "delivery");
  await vy.post([old]);
  assert.deepEqual((await vy.state()).checkout, { ...before, locationKeyboard: undefined });
  assert.equal(vy.keys(), null);
  await vy.tap("Tiếp tục chốt đơn");
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo B");
  assert.equal((await vy.state()).checkout.step, "name");
  assert.match(vy.last().text, /Đã chọn Quán demo B/);
  assert.deepEqual(await vy.orders(), []);
});

test("19b only the current area and store buttons work, including after reopening the same area", async () => {
  const { "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B", { area: "Khu B" }));
  const vy = customer(700000292);
  await checkout(vy);
  await vy.say(ACTION.areas);
  const areaA = vy.press(vy.find(/^Khu A/));
  await vy.tap(/^Khu A/);
  const storeA = vy.press(vy.find("Quán demo A"));
  await vy.tap("Chọn khu vực khác");
  await vy.tap(/^Khu B/);
  const current = vy.find("Quán demo B");
  const before = (await vy.state()).checkout;
  for (const stale of [areaA, storeA]) {
    await vy.post([stale]);
    assert.deepEqual((await vy.state()).checkout, before);
    assert.ok(vy.find("Tiếp tục chốt đơn"));
  }
  await vy.post([vy.press(current)]);
  assert.equal((await vy.state()).checkout.storeId, b.id);
  await nameAndPhone(vy);
  await vy.tap("Đổi quán");
  await vy.say(ACTION.areas);
  await vy.tap(/^Khu A/);
  const reopened = (await vy.state()).checkout;
  await vy.post([storeA]);
  assert.deepEqual((await vy.state()).checkout, reopened);
  assert.equal(reopened.step, "store");
  assert.equal(reopened.storeId, undefined);
});

test("19c a new nearest list retires old choices, even for the same stores; closed stores are rechecked", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000293);
  await checkout(vy);
  await vy.location(HERE);
  const old = vy.press(vy.find("Quán demo A"));
  await vy.location(HERE);
  const current = vy.find("Quán demo A");
  const before = (await vy.state()).checkout;
  await vy.post([old]);
  assert.deepEqual((await vy.state()).checkout, before);
  assert.equal(before.storeId, undefined);
  await edit(a.id, { acceptingOrders: false });
  await vy.post([vy.press(current)]);
  assert.match(vy.last().text, /tạm ngừng nhận đơn/);
  assert.equal((await vy.state()).checkout.step, "store");
  assert.equal((await vy.state()).checkout.storeId, undefined);
  assert.doesNotMatch(JSON.stringify(await vy.state()) + onDisk(), LEAK);
});

test("19d legacy or altered buttons cannot choose a different store; current buttons fit Telegram", async () => {
  const { "Quán demo A": a, "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000294);
  await checkout(vy);
  await vy.say(ACTION.areas);
  const { entry, button } = vy.find("Quán demo A");
  assert.ok(entry.inline.flat().every((item) => Buffer.byteLength(item.callback_data) <= 64));
  const before = (await vy.state()).checkout;
  for (const data of [`store:${a.id}`, "store-areas:0", button.callback_data.replace(a.id, b.id), button.callback_data + ":extra"]) {
    await vy.post([vy.press({ entry, button: { callback_data: data } })]);
    assert.deepEqual((await vy.state()).checkout, before);
    assert.deepEqual(await vy.orders(), []);
  }
});

for (const [index, choice] of ["store", "area", "typed store", "location"].entries()) {
  test(`19e a delayed ${choice} result cannot overwrite the next draft`, async (t) => {
    await openStores(storeInput("Quán demo A"), storeInput("Quán demo B", { area: "Khu B" }));
    const vy = customer(700000295 + index);
    await checkout(vy);
    await vy.say(ACTION.areas);
    if (choice === "store") await vy.tap(/^Khu A/);
    const service = services.channelStateService;
    const update = service.update.bind(service);
    const replacement = { step: "fulfillment", startedAt: new Date().toISOString(), cancelToken: require("node:crypto").randomUUID() };
    const hook = t.mock.method(service, "update", async (channel, user, change) => {
      await update(channel, user, () => ({ checkout: replacement }));
      return update(channel, user, change);
    }, { times: 1 });
    if (choice === "location") await vy.location(HERE);
    else if (choice === "typed store") await vy.say("Quán demo A");
    else await vy.tap(choice === "store" ? "Quán demo A" : /^Khu A/);
    assert.equal(hook.mock.callCount(), 1);
    assert.deepEqual((await vy.state()).checkout, replacement);
    assert.ok(vy.find("Tiếp tục chốt đơn"));
    assert.deepEqual(await vy.cart(), ["1 × Pepsi (Lon)"]);
    assert.deepEqual(await vy.orders(), []);
    if (choice === "location") assert.equal((await events(vy)).length, 1);
  });
}

test("19f an old page button cannot replace the current list; a legacy draft can request a fresh list", async () => {
  await openStores(...Array.from({ length: 9 }, (_, index) => storeInput(`Quán số ${index + 1}`)));
  const vy = customer(700000299);
  await checkout(vy);
  await vy.say(ACTION.areas);
  const next = vy.press(vy.find("Sau"));
  await vy.post([next]);
  await vy.tap("Trước");
  const before = (await vy.state()).checkout;
  await vy.post([next]);
  assert.deepEqual((await vy.state()).checkout, before);
  assert.ok(vy.find("Tiếp tục chốt đơn"));
  const { storePromptKey, ...legacy } = before;
  assert.ok(storePromptKey);
  await services.channelStateService.update("telegram", vy.userId, () => ({ checkout: legacy }));
  await vy.post([vy.press({ entry: vy.last(), button: { callback_data: "store-areas:0" } })]);
  assert.deepEqual((await vy.state()).checkout, legacy);
  await vy.tap("Tiếp tục chốt đơn");
  await vy.say(ACTION.areas);
  await vy.tap("Sau");
  await vy.tap("Quán số 9");
  assert.match(vy.last().text, /Đã chọn Quán số 9/);
  const chosen = (await vy.state()).checkout;
  assert.equal(chosen.storePromptKey, undefined);
  assert.equal(chosen.startedAt, legacy.startedAt);
  assert.equal(chosen.cancelToken, legacy.cancelToken);
});

test("20 WhatsApp never gets the store step", async () => {
  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const { chooseFulfillment } = require("../src/lib/channels/checkout-flow.ts");
  const { servicesCommercePort } = require("../src/lib/channels/commerce.ts");
  const commerce = { ...servicesCommercePort(), stores: async () => assert.fail("stores are not read for WhatsApp") };
  const result = await chooseFulfillment({ userId: "wa_synthetic", commerce,
    state: { channel: "whatsapp", externalUserId: "84900000120", profileName: "Vy", checkout: { step: "fulfillment", startedAt: new Date().toISOString() } } }, "pickup");
  assert.equal(result.patch.checkout.step, "name");
  assert.equal(result.replies[0].requestLocation, undefined);
});

// ---- The three nearest stores, and a location that is not kept (R-STORE-04) ----
/** Due north of HERE; the stores' own coordinates are on disk, so they must not look like the customer's. */
const near = (name, latitude, changes = {}) => storeInput(name, { latitude, longitude: 106.7654, ...changes });
const events = async (who) => (await services.channelStateService.events("telegram", who.userId)).filter((entry) => entry.type === "LOCATION_CONSENT");

test("21 a location shows the nearest stores; only those taking orders have a button", async () => {
  const { "Quán demo B": b } = await openStores(near("Quán demo C", 10.17, outsideHours()), near("Quán demo A", 10.134), near("Quán demo D", 10.3), near("Quán demo B", 10.145));
  const vy = customer(700000121);
  await checkout(vy);
  await vy.location(HERE);
  const [received, list] = calls.filter((call) => call.method === "sendMessage");
  assert.equal(received.text, "Đã nhận vị trí. Mình tính xong khoảng cách và không giữ lại.");
  assert.deepEqual(received.reply_markup, { remove_keyboard: true });
  assert.match(list.text, new RegExp(["^3 quán gần bạn nhất, tính theo đường chim bay:", "1\\. Quán demo A · khoảng 1,2 km · đang mở", "\\s+Số 1 đường Quán demo A", "2\\. Quán demo B · khoảng 2,4 km · đang mở",
    "\\s+Số 1 đường Quán demo B", "3\\. Quán demo C · khoảng 5,2 km · đang ngoài giờ \\(hôm nay \\d\\d:00–\\d\\d:00\\)", "\\s+Số 1 đường Quán demo C$"].join("\\n")));
  assert.deepEqual(vy.labels(), ["Quán demo A", "Quán demo B", ACTION.areas, ACTION.cancel]);
  await vy.tap("Quán demo B");
  await nameAndPhone(vy);
  await vy.tap("Đặt đơn");
  assert.equal((await vy.orders())[0].store.id, b.id);

  // All three nearest closed: the nearest open one is added, and the message says so.
  await openStores(near("Quán demo A", 10.134, outsideHours()), near("Quán demo B", 10.145, outsideHours()), near("Quán demo C", 10.17, outsideHours()), near("Quán demo D", 10.3));
  const an = customer(700000221);
  await checkout(an);
  await an.location(HERE);
  assert.match(an.last().text, /^3 quán gần bạn nhất chưa nhận đơn, nên mình thêm quán gần nhất đang nhận đơn[^]*4\. Quán demo D · khoảng 19,6 km · đang mở/);
  assert.deepEqual(an.labels(), ["Quán demo D", ACTION.areas, ACTION.cancel]);
  await an.tap(ACTION.areas);
  assert.match(an.last().text, /^Các quán ở Khu A:/);
  // A second location is fine too: the step is still open.
  await an.location({ latitude: 10.3, longitude: 106.765433 });
  assert.match(an.last().text, /1\. Quán demo D · dưới 0,1 km · đang mở/);

  await openStores(near("Quán demo A", 10.134), near("Quán demo B", 10.145));
  const chi = customer(700000321);
  await checkout(chi);
  await chi.location(HERE);
  assert.match(chi.last().text, /^2 quán gần bạn nhất/);
});

test("22 consent: recorded once per location, with the version of the sentence the customer saw", async () => {
  await openStores(near("Quán demo A", 10.134), near("Quán demo B", 10.145));
  const { askStore, LOCATION_CONSENT_VERSION } = require("../src/lib/channels/store-step.ts");
  // The log keeps only the version, so one version must mean one sentence, for ever: a new sentence gets a new version,
  // and the old entries here and in docs/compliance.md are never edited.
  const sentence = (end) => `Bấm “Gửi vị trí của tôi” để xem 3 quán gần bạn nhất. Vị trí là dữ liệu cá nhân nhạy cảm: mình chỉ dùng một lần để tính khoảng cách, không lưu và không gửi cho AI. ${end}`;
  const versions = {
    "vi-tri-1": sentence("Không muốn gửi thì bạn chọn theo khu vực nhé."),
    "vi-tri-2": sentence("Nút bị mờ hoặc bạn không muốn gửi thì chọn theo khu vực nhé."),
    "vi-tri-3": sentence("Không gửi được hoặc không muốn gửi thì bạn chọn theo khu vực nhé."),
  };
  const shown = ["pickup", "delivery"].map((fulfillment) => askStore(fulfillment).text.split("\n").at(-1));
  assert.deepEqual([LOCATION_CONSENT_VERSION, ...shown], ["vi-tri-3", versions["vi-tri-3"], versions["vi-tri-3"]]);
  const record = readFileSync(join(__dirname, "../docs/compliance.md"), "utf8").split(/\r?\n/);
  for (const [version, words] of Object.entries(versions)) {
    const at = record.findIndex((line) => line.startsWith(`**Câu xin phép dùng vị trí, phiên bản \`${version}\`**`));
    assert.ok(at >= 0, `docs/compliance.md has no entry for ${version}`);
    assert.equal(record.slice(at + 1).find((line) => line.trim()), `> ${words}`, version);
  }
  const vy = customer(700000122);
  await checkout(vy);
  assert.deepEqual(await events(vy), [], "seeing the question is not consent");
  await vy.location(HERE);
  const [consent, ...more] = await events(vy);
  assert.deepEqual([consent.detail, consent.customerId, more], ["vi-tri-3", vy.userId, []]);
  assert.ok(Date.parse(consent.at));
  assert.doesNotMatch(JSON.stringify(consent), LEAK);
  const an = customer(700000222);
  await checkout(an);
  await an.say(ACTION.areas);
  await an.tap("Quán demo A");
  await an.location(HERE);
  assert.deepEqual(await events(an), [], "choosing by area, or a location that is not used");
  // From Telegram's own menu instead of our button, as a place on the map: same rule, and the name of the place is not kept.
  const binh = customer(700000322);
  await checkout(binh);
  await binh.location(HERE, { venue: { location: HERE, title: "Quán cà phê Mây", address: "Số 1" } });
  assert.match(binh.last().text, /^2 quán gần bạn nhất/);
  assert.deepEqual((await events(binh)).map((event) => event.detail), ["vi-tri-3"]);
  assert.ok(!onDisk().includes("Quán cà phê Mây"));
});

test("23 the location is nowhere: not on disk, in logs, in the chat state or in what the AI is given", async () => {
  await openStores(near("Quán demo A", 10.134), near("Quán demo B", 10.145), near("Quán demo C", 10.17));

  const given = [];
  hooks.onAgentCall = (request) => given.push(request);
  const vy = customer(700000123);
  await checkout(vy);
  let labels = [];
  const trace = [];
  const logs = await captureLogs(async () => {
    await vy.location(HERE);
    labels = vy.last().text.match(/(?:khoảng|dưới) [\d,]+ km/g);
    trace.push(onDisk(), JSON.stringify(await vy.state()));
    await vy.tap("Quán demo B");
    await nameAndPhone(vy, "0900000123");
    await vy.tap("Đặt đơn");
    await vy.tap("Lưu cho lần sau");
    await vy.say("cho mình hỏi món nào không cay");
    trace.push(onDisk(), JSON.stringify(await vy.state()));
  });
  assert.equal(labels.length, 3);
  assert.equal(given.length, 1, "the AI was asked once, after the order");
  assert.equal((await vy.orders()).length, 1);
  const everything = [logs, ...trace, JSON.stringify(given), JSON.stringify(await vy.orders()), (await history(vy)).join("\n")].join("\n");
  assert.ok(everything.includes("0900000123"), "the search does look where the order is stored");
  assert.doesNotMatch(everything, LEAK);
  for (const label of labels) assert.ok(!everything.includes(label), `${label} was kept: three distances are enough to find the customer again`);
});

test("24 a location sent at another step changes nothing and the step goes on", async () => {
  await openStores(near("Quán demo A", 10.134), near("Quán demo B", 10.145));
  const vy = customer(700000124);
  await checkout(vy);
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo A");
  await vy.tap("Dùng tên này");
  await vy.location(HERE);
  assert.ok(sentTexts().includes(NOT_NEEDED));
  assert.deepEqual(vy.keys(), ["Gửi số điện thoại của tôi", ACTION.cancel], "the phone key is still there");
  assert.equal((await vy.state()).checkout.step, "phone");
});

// ---- Returning customers ----
/** A finished order at `name` with the details saved, as a returning customer has; the completed notice is on screen. */
async function returning(who, name, phone, { save = true } = {}) {
  await reviewAt(who, name, phone);
  await who.tap("Đặt đơn");
  if (save) await who.tap("Lưu cho lần sau");
  const [order] = await who.orders();
  await finish(who, order.id);
  await runtime.notifyOrder({ id: order.id, userId: who.userId, status: "COMPLETED", fulfillment: "pickup" });
  return order;
}

test("25 a returning customer orders again at the same store in six taps, without typing", async () => {
  const { "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000125);
  const first = await returning(vy, "Quán demo B", "0900000125");
  assert.equal((await vy.state()).savedContact.storeId, b.id);
  let taps = 0;
  for (const label of ["Đặt lại đơn này", "Xác nhận thao tác", "Chốt đơn", "Nhận tại quán", "Dùng thông tin này", "Đặt đơn"]) {
    if (label === "Dùng thông tin này") assert.equal(vy.last().text, "Dùng lại thông tin nhận hàng đã lưu?\nVy · 0900000125\nNhận tại: Quán demo B");
    await vy.tap(label);
    taps++;
  }
  assert.equal(taps, 6);
  const second = (await vy.orders()).find((order) => order.id !== first.id);
  assert.deepEqual([second.store.id, second.phone], [b.id, "0900000125"]);
  assert.equal(vy.find("Lưu cho lần sau"), null, "nothing new to save");
});

test("26 the saved store cannot take the order: asked again, with the reason", async () => {
  const { "Quán demo A": saved, "Quán demo C": c } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"), storeInput("Quán demo C"));
  const vy = customer(700000126);
  await returning(vy, "Quán demo A", "0900000126");
  const askedAgain = async (changes, reason, how) => {
    await edit(saved.id, changes);
    await checkout(vy, how);
    assert.match(vy.last().text, reason);
    assert.ok(vy.keys()?.includes(ACTION.location));
    await vy.say(ACTION.cancel);
  };
  await askedAgain(outsideHours(), /^Lần trước bạn chọn Quán demo A: đang ngoài giờ \(hôm nay/);
  await askedAgain({ scheduleEnabled: false, deliveryEnabled: false }, /^Lần trước bạn chọn Quán demo A: đang tắt hình thức giao hàng\.\nQuán nào giao cho bạn\?/, "Giao hàng");
  await askedAgain({ isActive: false }, /^Quán lần trước của bạn không còn nhận đơn\.\nBạn muốn nhận ở quán nào\?/);
  // One store left: nothing to ask, but six quick taps must not end at another store unnoticed.
  await edit(c.id, { isActive: false });
  await checkout(vy);
  assert.equal(vy.last().text, "Quán lần trước của bạn không còn nhận đơn.\nDùng lại thông tin nhận hàng đã lưu?\nVy · 0900000126\nNhận tại: Quán demo B");
  await vy.tap(ACTION.cancel);
  await edit(saved.id, { isActive: true });
  await checkout(vy);
  assert.equal(vy.last().text, "Dùng lại thông tin nhận hàng đã lưu?\nVy · 0900000126\nNhận tại: Quán demo A");
});

test("27 other details or forgetting them also asks for the store again; a store just chosen stays", async () => {
  const { "Quán demo A": a } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000127);
  await returning(vy, "Quán demo A", "0900000127");
  for (const choice of ["Nhập thông tin khác", "Xóa thông tin đã lưu"]) {
    await checkout(vy);
    await vy.tap(choice);
    assert.ok(vy.last().text.includes(ASK_PICKUP), choice);
    await vy.say(ACTION.cancel);
  }
  assert.equal((await vy.state()).savedContact, undefined);

  const an = customer(700000227);
  await returning(an, "Quán demo A", "0900000227");
  await edit(a.id, outsideHours());
  await openStores();
  await openStores(storeInput("Quán demo C"), storeInput("Quán demo D"));
  await checkout(an);
  await an.say(ACTION.areas);
  await an.tap("Quán demo C");
  assert.match(an.last().text, /Dùng lại thông tin nhận hàng đã lưu\?\nVy · 0900000227\nNhận tại: Quán demo C/);
  await an.tap("Nhập thông tin khác");
  assert.match(an.last().text, /Tên người nhận/, "C was chosen a moment ago");
  assert.equal(an.keys(), null);
});

test("28 details saved before stores existed still work, and a different store is offered to be saved", async () => {
  await openStores();
  const vy = customer(700000128);
  await checkout(vy);
  await nameAndPhone(vy, "0900000128");
  await vy.tap("Đặt đơn");
  await vy.tap("Lưu cho lần sau");
  assert.equal((await vy.state()).savedContact.storeId, undefined);
  const { "Quán demo A": a, "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const again = async (name) => {
    await checkout(vy);
    if (vy.keys()) { await vy.say(ACTION.areas); await vy.tap(name); }
    await vy.tap("Dùng thông tin này");
    await vy.tap("Đặt đơn");
  };
  await again("Quán demo A");
  assert.equal(vy.last().text.split("?")[0], "Lưu tên, số điện thoại và quán cho lần đặt sau");
  await vy.tap("Lưu cho lần sau");
  assert.equal((await vy.state()).savedContact.storeId, a.id);
  await checkout(vy, "Giao hàng");
  assert.match(vy.last().text, /\nQuán giao: Quán demo A$/);
  await vy.tap("Dùng thông tin này");
  await vy.say("12 đường Thử Nghiệm, phường Demo");
  await vy.tap("Đổi quán");
  assert.ok(vy.keys(), "changing the store asks, even though a store is saved");
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo B");
  await vy.tap("Đặt đơn");
  assert.equal(vy.last().text.split("?")[0], "Lưu tên, số điện thoại, địa chỉ và quán cho lần đặt sau");
  await vy.tap("Lưu cho lần sau");
  const { savedContact } = await vy.state();
  assert.deepEqual([savedContact.storeId, savedContact.address], [b.id, "12 đường Thử Nghiệm, phường Demo"]);
});

// ---- Typed store names and questions about stores ----
/** Counts the questions given to the AI from here on; each test starts its own count. */
const countAgentCalls = () => { const count = { calls: 0 }; hooks.onAgentCall = () => { count.calls++; }; return count; };
const { asksAboutStores } = require("../src/lib/store-question.ts");

test("29 which sentences ask about stores", () => {
  for (const text of ["quán nào gần mình", "Có mấy cửa hàng?", "địa chỉ quán ở đâu", "quan nao gan day", "chi nhánh nào đang mở", "cửa hàng KFC nào gần đây", "cho mình xem các quán với",
    "bên bạn có bao nhiêu chi nhánh vậy", "gần mình có quán không ạ", "quán ở đâu", "quán đang mở không", "danh sách cửa hàng", "cho mình hỏi shop ở đâu vậy", "bây giờ quán nào mở",
    "quán nào ở quận 1", "có chi nhánh ở Biên Hòa không", "cửa hàng ở Thủ Đức ở đâu", "mình ở quận 1, quán nào gần", "quán ở khu công nghiệp Mẫu có mở không", "nhà hàng nào gần đây", "KFC nào gần đây",
    "quán mở cửa mấy giờ", "mấy giờ cửa hàng đóng cửa", "cho mình hỏi giờ mở cửa hôm nay", "mở cửa đến mấy giờ vậy"]) assert.equal(asksAboutStores(text), true, text);
  for (const text of ["món nào gần giống burger tôm", "cho mình 2 pepsi", "giao tới cửa hàng của mình ở 12 đường Thử Nghiệm", "quán có gà cay không", "quán có món nào ngon", "quận nào gần đây",
    "quán có mã giảm giá nào", "quán nào gần đây có burger tôm", "quán ở Biên Hòa có bán pepsi không", "tại quán có phí gì không", "KFC có món gì", "mấy giờ đơn của mình xong", "mở giỏ hàng", "nhận tại quán được không", "quán", "chào quán", "Cửa hàng gần chợ, 12 đường Thử Nghiệm", "mình ở gần quán", "quán nào có burger tôm", "shop có giao hàng không", "xem mã giảm giá của quán", ""]) assert.equal(asksAboutStores(text), false, text);
});

test("30 a question about stores is answered from the list, without the AI, and never becomes a name or an address", async () => {
  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B", outsideHours()));
  const vy = customer(700000130);
  const agent = countAgentCalls();
  await vy.say("/start");
  await vy.say("quán nào gần mình");
  assert.match(vy.last().text, /^Đây là các quán demo của khoá luận, không phải cửa hàng KFC:\n- Quán demo A, Số 1 đường Quán demo A: đang mở\n- Quán demo B, Số 1 đường Quán demo B: đang ngoài giờ \(hôm nay \d\d:\d\d–\d\d:\d\d\)\n/);
  assert.deepEqual(vy.labels(), ["Xem thực đơn"], "nothing in the cart yet");
  await checkout(vy);
  await vy.say("có mấy cửa hàng");
  assert.match(vy.last().text, /^Đây là các quán demo[^]*Bạn muốn nhận ở quán nào\?/);
  assert.ok(vy.keys(), "still choosing");
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo A");
  await vy.say("địa chỉ quán ở đâu");
  assert.match(vy.last().text, /^Đây là các quán demo[^]*Tên người nhận: Vy/);
  assert.equal((await vy.state()).checkout.customerName, undefined);
  await nameAndPhone(vy);
  await vy.say("quán nào đang mở");
  assert.match(vy.last().text, /^Đây là các quán demo[^]*Bạn kiểm tra lại đơn nhé/);
  await vy.tap(ACTION.cancel);
  assert.equal(agent.calls, 0);

  const an = customer(700000230);
  await checkout(an, "Giao hàng");
  await an.say(ACTION.areas);
  await an.tap("Quán demo A");
  await nameAndPhone(an);
  await an.say("Cửa hàng gần chợ, 12 đường Thử Nghiệm");
  assert.match(an.last().text, /Giao tới: Cửa hàng gần chợ, 12 đường Thử Nghiệm/);
  await an.tap("Sửa thông tin");
  await an.tap("Đổi địa chỉ giao");
  await an.say("chi nhánh nào ở đâu");
  assert.match(an.last().text, /Giao tới: chi nhánh nào ở đâu/, "at the address step every text is an address");

  await openStores(...Array.from({ length: 12 }, (_, index) => storeInput(`Quán số ${index + 10}`)));
  await vy.say("có mấy cửa hàng");
  assert.equal(vy.last().text.split("\n- ").length - 1, 11);
  assert.match(vy.last().text, /\n- và 2 quán khác\n/);
});

test("30b an open store with a schedule also says until when; a question naming a place never leads to the real KFC stores", async () => {
  const allDay = { scheduleEnabled: true, hours: hours("00:00", "23:59") };
  await openStores(storeInput("Quán demo A", allDay), storeInput("Quán demo B"));
  const vy = customer(700000430);
  await vy.say("/start");
  const agent = countAgentCalls();
  for (const question of ["quán mở cửa mấy giờ", "cửa hàng ở Thủ Đức ở đâu"]) {
    await vy.say(question);
    assert.match(vy.last().text, /\n- Quán demo A, Số 1 đường Quán demo A: đang mở \(hôm nay 00:00–23:59\)\n- Quán demo B, Số 1 đường Quán demo B: đang mở\n/, question);
    assert.doesNotMatch(vy.last().text, /kfcvietnam/);
  }
  assert.equal(agent.calls, 0);
});

test("31 without stores the question goes to the AI as before", async () => {
  await openStores();
  const vy = customer(700000131);
  await vy.say("/start");
  const agent = countAgentCalls();
  await vy.say("quán nào gần mình");
  assert.equal(agent.calls, 1);
  await vy.say(ACTION.areas);
  assert.equal(agent.calls, 2, "the words on the key mean nothing special either");
  const { checkoutText } = require("../src/lib/channels/checkout-flow.ts");
  await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const { servicesCommercePort } = require("../src/lib/channels/commerce.ts");
  const ctx = { userId: "wa_synthetic", commerce: servicesCommercePort(), state: { channel: "whatsapp", externalUserId: "84900000131" } };
  assert.equal(await checkoutText(ctx, "quán nào gần mình"), null, "WhatsApp");
});

test("32 typing a store or an area at the store step works like pressing it", async () => {
  await openStores(storeInput("Quán demo Bến Thử"), storeInput("Quán demo B", { area: "Phường Mới" }), storeInput("Quán demo C", { area: "Phường Mới", ...outsideHours() }));
  const vy = customer(700000132);
  await checkout(vy);
  const agent = countAgentCalls();
  await vy.say("phuong moi");
  assert.equal(vy.keys(), null);
  assert.match(vy.last().text, /^Các quán ở Phường Mới:/);
  await vy.say("quán demo c");
  assert.match(vy.last().text, /^Quán demo C đang ngoài giờ[^]*Bạn muốn nhận ở quán nào\?/);
  assert.ok(vy.keys());
  await vy.say("quan demo ben thu");
  assert.equal(vy.keys(), null);
  assert.match(vy.last().text, /^Tên người nhận: Vy/);
  assert.ok(sentTexts().includes("Đã chọn Quán demo Bến Thử."));
  assert.equal(agent.calls, 0);
  const an = customer(700000232);
  await checkout(an);
  await an.say("cho mình thêm 1 pepsi");
  assert.equal(agent.calls, 1, "anything else still reaches the AI");
  assert.equal((await an.state()).checkout.step, "store");
});

// ---- "Ready" notice ----
/** Staff move an order in the admin page: the real route, with only the login replaced. Returns once the customer's notice has been handled. */
async function staffMove(orderId, expectedStatus, nextStatus) {
  const session = require("../src/lib/server/admin-session.ts"), signedIn = session.adminAuthenticated;
  const { withUserLock } = require("../src/lib/server/user-lock.ts");
  session.adminAuthenticated = async () => true;
  try {
    const response = await require("../src/app/api/admin/orders/route.ts").PATCH(new Request("http://localhost/api/admin/orders", {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderId, expectedStatus, nextStatus }),
    }));
    assert.equal(response.status, 200);
  } finally {
    session.adminAuthenticated = signedIn;
  }
  await withUserLock(`order-notification:${orderId}`, async () => undefined);
}
/** Made and handed over: "ready" for pickup, "on its way" for delivery. */
const handOverNotice = async (who, status = "READY") => {
  const [order] = await who.orders();
  await staffMove(order.id, "CONFIRMED", "PREPARING");
  await staffMove(order.id, "PREPARING", status);
  return who.last().text.replace(/#[0-9A-F]{8}/, "#MA");
};

test("33 the ready notice says which store to go to", async () => {
  const { "Quán demo B": b } = await openStores(storeInput("Quán demo A"), storeInput("Quán demo B"));
  const vy = customer(700000133);
  await reviewAt(vy, "Quán demo B");
  await vy.tap("Đặt đơn");
  await edit(b.id, { address: "Số 9 đường Vừa Đổi" });
  assert.equal(await handOverNotice(vy), "Đơn #MA đã sẵn sàng, mời bạn đến Quán demo B, Số 1 đường Quán demo B để nhận món.", "the address the customer agreed to");

  const an = customer(700000233);
  await checkout(an, "Giao hàng");
  await an.say(ACTION.areas);
  await an.tap("Quán demo A");
  await nameAndPhone(an);
  await an.say("12 đường Thử Nghiệm, Phường Mẫu");
  await an.tap("Đặt đơn");
  assert.equal(await handOverNotice(an, "DELIVERING"), "Đơn #MA đang được giao tới bạn.");

  await openStores();
  const binh = customer(700000333);
  await checkout(binh);
  await nameAndPhone(binh);
  await binh.tap("Đặt đơn");
  assert.equal(await handOverNotice(binh), "Đơn #MA đã sẵn sàng, mời bạn đến quầy nhận món.", "no stores: as before");

  const { orderStatusMessage } = require("../src/lib/channels/order-notifications.ts");
  const order = { id: "order_x", userId: "wa_x", status: "READY", fulfillment: "pickup", store: { name: "Quán demo A", address: "Số 1" } };
  assert.match(orderStatusMessage(order).text, /mời bạn đến quầy nhận món\.$/, "WhatsApp: unchanged");
  assert.match(orderStatusMessage({ ...order, fulfillment: "delivery" }, "telegram").text, /đã sẵn sàng và sắp được giao\.$/);
});

// Tried on Telegram Web on 24/12/2026: the location key could not be pressed at first, so the customer typed the words on it.
test("34 typing the words on the location key: the server says to press it, without the AI, and the step goes on", async () => {
  await openStores(near("Quán demo A", 10.134), near("Quán demo B", 10.145));
  const agent = countAgentCalls();
  const vy = customer(700000134);
  await checkout(vy);
  await vy.say(ACTION.areas);
  assert.equal(vy.keys(), null, "the list of areas closed the keyboard");
  for (const words of ["gửi vị trí của tôi", "Gui vi tri", "chia sẻ định vị của mình nhé", "cho mình gửi vị trí"]) {
    await vy.say(words);
    assert.match(vy.last().text, /^Vị trí chỉ gửi được bằng nút “Gửi vị trí của tôi”, gõ chữ thì mình không nhận được\.\nBạn muốn nhận ở quán nào\?\n[^]*Không gửi được hoặc không muốn gửi/, words);
    assert.ok(vy.keys().includes("Gửi vị trí của tôi") && vy.keys().includes(ACTION.areas), "both ways are offered again");
  }
  assert.deepEqual(await events(vy), [], "typing the words is not consent");
  assert.equal(agent.calls, 0);
});

test("34b the same words never become a name or an address, and outside checkout they get a plain answer", async () => {
  await openStores(near("Quán demo A", 10.134), near("Quán demo B", 10.145));
  const agent = countAgentCalls();
  const vy = customer(700000234);
  await vy.say("/start");
  await vy.say("gửi vị trí của tôi");
  assert.equal(vy.last().text, "Mình chỉ cần vị trí ở bước chọn quán.\nBạn chọn quán ở bước chốt đơn nhé.");
  await checkout(vy, "Giao hàng");
  await vy.say(ACTION.areas);
  await vy.tap("Quán demo A");
  await vy.say("gửi vị trí của tôi");
  assert.match(vy.last().text, /^Mình chỉ cần vị trí ở bước chọn quán\.\nTên người nhận: Vy/);
  await nameAndPhone(vy);
  await vy.say("gửi vị trí của tôi");
  assert.match(vy.last().text, /^Mình chỉ cần vị trí ở bước chọn quán\./);
  const { checkout: draft } = await vy.state();
  assert.deepEqual([draft.step, draft.address], ["address", undefined]);
  await vy.say("Số 5 gửi vị trí của tôi, đường Thử Nghiệm");
  assert.match(vy.last().text, /Giao tới: Số 5 gửi vị trí của tôi, đường Thử Nghiệm/, "only the exact request is caught");
  assert.equal(agent.calls, 0);
});

test("34c without stores the words go to the AI as before", async () => {
  await openStores();
  const vy = customer(700000334);
  const agent = countAgentCalls();
  await vy.say("/start");
  await vy.say("gửi vị trí của tôi");
  assert.equal(agent.calls, 1);
});
