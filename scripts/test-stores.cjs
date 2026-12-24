/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests: demo stores, the orders that belong to them and the kitchen filter. Synthetic data, no network. */
require("./offline-network-guard.cjs");
const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
Object.assign(process.env, {
  AI_PROVIDER: "mock", PERSISTENCE_DRIVER: "local", KFC_CATALOG: "kfc",
  LOCAL_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "kfc-stores-")),
  SESSION_SECRET: "synthetic-stores-signing-secret-2026-only",
});
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { defaultShopSettings } = require("../src/lib/shop-settings.ts");
const { saveStoreSchema } = require("../src/lib/validation/store.ts");
const { parseCoordinates } = require("../src/lib/store-coordinates.ts");

const storeInput = (changes = {}) => ({ name: "Quán demo A", area: "Khu A", address: "Số 1 đường Thử Nghiệm", phone: "",
  latitude: 10.95, longitude: 106.82, acceptingOrders: true, pickupEnabled: true, deliveryEnabled: true,
  scheduleEnabled: false, hours: defaultShopSettings().hours, isActive: true, ...changes });

test("01 store input: KFC names, swapped coordinates and bad hours are refused", () => {
  const ok = (changes) => saveStoreSchema.safeParse(storeInput(changes)).success;
  assert.equal(ok(), true);
  for (const field of ["name", "area", "address"]) assert.equal(ok({ [field]: "Quán kfc số 1" }), false, field);
  assert.equal(ok({ latitude: 106.82, longitude: 10.95 }), false);
  assert.equal(ok({ hours: defaultShopSettings().hours.map((day) => ({ ...day, opensAt: "22:00", closesAt: "08:00" })) }), false);
  assert.equal(ok({ hours: defaultShopSettings().hours.map((day) => ({ ...day, day: 1 })) }), false, "seven different days");
  assert.equal(ok({ id: crypto.randomUUID() }), false, "id without revision");
  assert.equal(ok({ revision: crypto.randomUUID() }), false, "revision without id");
  assert.equal(ok({ id: crypto.randomUUID(), revision: crypto.randomUUID() }), true);
  assert.equal(ok({ unknown: true }), false);
});

test("02 coordinates pasted from Google Maps", () => {
  assert.deepEqual(parseCoordinates("10.95, 106.82"), { latitude: 10.95, longitude: 106.82 });
  assert.deepEqual(parseCoordinates(" (10.95,106.82) "), { latitude: 10.95, longitude: 106.82 });
  for (const bad of ["", "10.95", "106.82, 10.95", "10,95 106,82", "abc, def", "10.95, 106.82, 3"]) assert.equal(parseCoordinates(bad), null, bad);
});
