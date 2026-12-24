/* eslint-disable @typescript-eslint/no-require-imports -- Offline end-to-end tests: choosing a demo store inside Telegram. Synthetic stores, people and locations; no network. */
const { calls, services, customer, captureLogs, onDisk } = require("./telegram-ordering-harness.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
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
  const label = (changes, now = NOON) => distance.openingLabel(view("A", 10, changes, now), now);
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
