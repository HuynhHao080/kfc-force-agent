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
const { DomainError } = require("../src/lib/domain-error.ts");
const { StoreService } = require("../src/lib/services/store-service.ts");
const { localRepositories } = require("../src/lib/db/repositories/implementations/local-repository.ts");
const repositories = localRepositories();
const stores = new StoreService(repositories.menuRepository);
/** Bản sửa của một quán đã lưu: mọi trường nhập được, kèm mã và phiên bản đang có. */
const editOf = ({ updatedAt, ...fields }, changes = {}) => { void updatedAt; return { ...fields, ...changes }; };
const stored = async (id) => (await stores.list()).find(({ store }) => store.id === id)?.store;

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

test("03 two people edit one store: one save wins", async () => {
  const created = await stores.save(storeInput());
  assert.match(created.id, /^[0-9a-f-]{36}$/);
  const edit = editOf(created, { address: "Số 2 đường Thử Nghiệm" });
  const results = await Promise.allSettled([stores.save(edit), stores.save(edit)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  const refused = results.find((result) => result.status === "rejected").reason;
  assert.equal(refused.code, "STORE_CHANGED");
  assert.equal(refused.status, 409);
  const saved = await stored(created.id);
  assert.equal(saved.address, "Số 2 đường Thử Nghiệm");
  assert.notEqual(saved.revision, created.revision);
  await assert.rejects(() => stores.save(storeInput({ name: "Quán lạ", id: crypto.randomUUID(), revision: crypto.randomUUID() })),
    (error) => error.code === "STORE_CHANGED", "an edit never creates a store");
});

test("04 a second active store cannot take the same name; a hidden one can, until it is shown", async () => {
  const taken = (error) => error.code === "STORE_NAME_TAKEN" && error.status === 409;
  await assert.rejects(() => stores.save(storeInput({ name: "quan  demo a" })), taken);
  const hidden = await stores.save(storeInput({ isActive: false }));
  await assert.rejects(() => stores.save(editOf(hidden, { isActive: true })), taken);
  const first = (await stores.active())[0].store;
  await stores.save(editOf(first, { phone: "0900000001" })); // giữ tên của chính mình
  assert.deepEqual((await stores.active()).map(({ store }) => store.id), [first.id]);
  assert.equal((await stores.list()).length, 2);
});

test("05 orderTerms: missing, hidden, paused, closed now, method off, changed", async () => {
  const unavailable = (error) => error.code === "STORE_UNAVAILABLE" && error.status === 409;
  const store = await stores.save(storeInput({ name: "Quán demo E" }));
  assert.equal((await stores.orderTerms(store.id, "pickup", store.revision)).id, store.id);
  assert.equal((await stores.orderTerms(store.id, "delivery")).id, store.id, "the revision is optional");
  await assert.rejects(() => stores.orderTerms(crypto.randomUUID(), "pickup"), unavailable);
  await assert.rejects(() => stores.orderTerms(store.id, "pickup", crypto.randomUUID()), (error) => error.code === "STORE_CHANGED" && error.status === 409);
  const closedAllWeek = { scheduleEnabled: true, hours: store.hours.map((day) => ({ ...day, closed: true })) };
  let current = store;
  for (const changes of [{ isActive: false }, { acceptingOrders: false }, closedAllWeek, { pickupEnabled: false }]) {
    current = await stores.save(editOf(store, { revision: current.revision, ...changes }));
    await assert.rejects(() => stores.orderTerms(store.id, "pickup", store.revision), unavailable, JSON.stringify(Object.keys(changes)));
  }
  assert.equal((await stores.orderTerms(store.id, "delivery", current.revision)).id, store.id, "only pickup is off");
});

test("06 a stopped admin session cannot save", async () => {
  await assert.rejects(() => stores.save(storeInput({ name: "Quán demo Z" }), async () => { throw new DomainError("EXPIRED", "expired", 401); }),
    (error) => error.status === 401);
  assert.equal((await stores.list()).some(({ store }) => store.name === "Quán demo Z"), false);
});

test("06b the DynamoDB adapter refuses the same stale writes (fake client, no AWS)", async (t) => {
  const { DynamoDBDocumentClient } = require("@aws-sdk/lib-dynamodb");
  const { DynamoDBMenuRepository } = require("../src/lib/db/repositories/implementations/dynamodb-repository.ts");
  const table = new Map(), original = DynamoDBDocumentClient.prototype.send;
  t.after(() => { DynamoDBDocumentClient.prototype.send = original; });
  DynamoDBDocumentClient.prototype.send = async ({ constructor, input }) => {
    if (constructor.name === "QueryCommand") return { Items: [...table.values()].filter((item) => item.PK === input.ExpressionAttributeValues[":pk"]) };
    assert.equal(constructor.name, "PutCommand");
    const key = `${input.Item.PK}|${input.Item.SK}`, previous = table.get(key);
    const allowed = input.ConditionExpression === "attribute_not_exists(PK)" ? !previous
      : input.ConditionExpression === "#revision = :expected" && !!previous
        && previous[input.ExpressionAttributeNames["#revision"]] === input.ExpressionAttributeValues[":expected"];
    if (!allowed) throw Object.assign(new Error("conditional"), { name: "ConditionalCheckFailedException" });
    table.set(key, input.Item);
    return {};
  };
  const remote = new StoreService(new DynamoDBMenuRepository());
  const created = await remote.save(storeInput());
  assert.deepEqual((await remote.list()).map(({ store }) => store), [created], "no table keys in the result");
  const edit = editOf(created, { address: "Số 3 đường Thử Nghiệm" });
  await remote.save(edit);
  await assert.rejects(() => remote.save(edit), (error) => error.code === "STORE_CHANGED" && error.status === 409);
  await assert.rejects(() => new DynamoDBMenuRepository().saveStore(created), (error) => error.code === "STORE_CHANGED", "creating twice");
  assert.deepEqual([...table.keys()], [`STORES|${created.id}`]);
});
