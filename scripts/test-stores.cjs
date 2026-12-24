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
const { MenuService } = require("../src/lib/services/menu-service.ts");
const { CartService } = require("../src/lib/services/cart-service.ts");
const { CheckoutService } = require("../src/lib/services/checkout-service.ts");
const { ShopService } = require("../src/lib/services/shop-service.ts");
const { createOrderSchema } = require("../src/lib/validation/order.ts");
const { AdminService } = require("../src/lib/services/admin-service.ts");
const { createMemoryRepositories } = require("../src/lib/db/repositories/implementations/mock-repository.ts");
/** Toàn bộ dịch vụ trên một bộ dữ liệu. */
function world(repositories) {
  const menu = new MenuService(repositories.menuRepository), carts = new CartService(repositories.cartRepository, menu);
  const shop = new ShopService(repositories.menuRepository), stores = new StoreService(repositories.menuRepository);
  const checkoutWith = ({ promotions, storeService } = {}) => new CheckoutService(repositories.orderRepository, carts, menu, promotions, shop, storeService);
  /** Khách mới có một món trong giỏ và nội dung đơn nhận tại quán; `store` là quán khách đã xem. */
  async function buyer(store, changes = {}) {
    const owner = "store-buyer-" + crypto.randomUUID(), item = (await menu.getAvailableMenuItems())[0];
    const basket = await carts.addMenuItem(owner, item, 2);
    return { owner, input: { cartId: basket.cart.id, cartSignature: basket.signature, customerName: "Khách Thử", phone: "0900000001",
      fulfillment: "pickup", address: "", note: "", expectedTotal: basket.cart.subtotal, idempotencyKey: crypto.randomUUID(), confirm: true,
      ...(store ? { storeId: store.id, storeRevision: store.revision } : {}), ...changes } };
  }
  return { repositories, carts, shop, stores, checkoutWith, buyer, checkout: checkoutWith({ storeService: stores }),
    admin: new AdminService(repositories.orderRepository, repositories.menuRepository) };
}
const { repositories, carts, shop, stores, checkoutWith, buyer, checkout } = world(localRepositories());
/** Bản sửa của một quán đã lưu: mọi trường nhập được, kèm mã và phiên bản đang có. */
const editOf = ({ updatedAt, ...fields }, changes = {}) => { void updatedAt; return { ...fields, ...changes }; };
const noOrder = async (owner, reason) => {
  assert.equal((await repositories.orderRepository.getUserOrders(owner)).length, 0, reason);
  assert.equal((await carts.getCartView(owner)).items[0].quantity, 2, reason);
};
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
  for (const [changes, reason] of [[{ isActive: false }, /không còn nhận đơn/], [{ acceptingOrders: false }, /ngoài giờ hoặc tạm ngừng/],
    [closedAllWeek, /ngoài giờ hoặc tạm ngừng/], [{ pickupEnabled: false }, /tắt hình thức nhận món này/]]) {
    current = await stores.save(editOf(store, { revision: current.revision, ...changes }));
    await assert.rejects(() => stores.orderTerms(store.id, "pickup", store.revision), (error) => unavailable(error) && reason.test(error.message), String(reason));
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

test("07 an order keeps a copy of its store, also after the store is edited or hidden", async () => {
  const store = await stores.save(storeInput({ name: "Quán demo G", phone: "0900000007" }));
  const { owner, input } = await buyer(store);
  const order = await checkout.checkout(owner, input);
  const copy = { id: store.id, name: store.name, address: store.address, phone: store.phone, revision: store.revision };
  assert.deepEqual(order.store, copy);
  const moved = await stores.save(editOf(store, { address: "Số 9 đường Mới", name: "Quán đổi tên" }));
  await stores.save(editOf(moved, { isActive: false }));
  assert.deepEqual((await checkout.detail(owner, order.id)).store, copy);
});

test("08 a store that closed, was hidden or changed creates no order and keeps the cart", async () => {
  const store = await stores.save(storeInput({ name: "Quán demo H" }));
  const closedAllWeek = { scheduleEnabled: true, hours: store.hours.map((day) => ({ ...day, closed: true })) };
  let current = store;
  for (const [changes, code] of [[{ isActive: false }, "STORE_UNAVAILABLE"], [closedAllWeek, "STORE_UNAVAILABLE"], [{ pickupEnabled: false }, "STORE_UNAVAILABLE"], [{ address: "Số 5 đường Mới" }, "STORE_CHANGED"]]) {
    const { owner, input } = await buyer(store);
    current = await stores.save(editOf(store, { revision: current.revision, ...changes }));
    await assert.rejects(() => checkout.checkout(owner, input), (error) => error.code === code && error.status === 409, code);
    await noOrder(owner, JSON.stringify(Object.keys(changes)));
  }
});

test("08b a store that reaches closing time while the order is being made creates no order", async (t) => {
  const store = await stores.save(storeInput({ name: "Quán demo đóng sớm", scheduleEnabled: true, hours: defaultShopSettings().hours.map((day) => ({ ...day, closesAt: "20:00" })) }));
  const closing = Date.parse("2026-12-24T20:00:00+07:00");
  t.mock.timers.enable({ apis: ["Date"], now: closing - 1000 });
  const promotions = { evaluate: async (code) => { t.mock.timers.setTime(closing); return { code, revision, discount: 0 }; } }, revision = crypto.randomUUID();
  const { owner, input } = await buyer(store, { promotionCode: "SYNTHETIC", promotionRevision: revision });
  await assert.rejects(() => checkoutWith({ promotions, storeService: stores }).checkout(owner, input), (error) => error.code === "STORE_UNAVAILABLE");
  await noOrder(owner, "closed in between");
});

test("09 a made-up store id is refused, also when no StoreService is wired", async () => {
  const unavailable = (error) => error.code === "STORE_UNAVAILABLE" && error.status === 409;
  const store = await stores.save(storeInput({ name: "Quán demo I" }));
  const unknown = await buyer({ id: crypto.randomUUID(), revision: crypto.randomUUID() });
  await assert.rejects(() => checkout.checkout(unknown.owner, unknown.input), unavailable);
  await noOrder(unknown.owner, "unknown store");
  const unwired = await buyer(store);
  await assert.rejects(() => checkoutWith().checkout(unwired.owner, unwired.input), unavailable);
  await noOrder(unwired.owner, "no StoreService");
  const noRevision = await buyer(store, { storeRevision: undefined });
  await assert.rejects(() => checkout.checkout(noRevision.owner, noRevision.input), (error) => error.code === "STORE_CHANGED");
  await noOrder(noRevision.owner, "a store without the revision the customer saw");
});

test("10 same key: the first order comes back after the store closed; another store is a conflict", async () => {
  const store = await stores.save(storeInput({ name: "Quán demo K" })), other = await stores.save(storeInput({ name: "Quán demo L" }));
  const { owner, input } = await buyer(store);
  const first = await checkout.checkout(owner, input);
  await stores.save(editOf(store, { isActive: false }));
  assert.deepEqual(await checkout.checkout(owner, input), first);
  const conflict = (error) => error.code === "IDEMPOTENCY_CONFLICT";
  await assert.rejects(() => checkout.checkout(owner, { ...input, storeId: other.id, storeRevision: other.revision }), conflict);
  await assert.rejects(() => checkout.checkout(owner, { ...input, storeId: undefined, storeRevision: undefined }), conflict);
  assert.equal((await repositories.orderRepository.getUserOrders(owner)).length, 1);
});

test("11 without a store the order is exactly as before", async () => {
  const { owner, input } = await buyer(null);
  const order = await checkout.checkout(owner, input), { settings } = await shop.view();
  assert.deepEqual(order.store, { name: settings.name, address: settings.address, phone: settings.phone, revision: settings.revision });
  const ok = (changes) => createOrderSchema.safeParse({ ...input, ...changes }).success;
  assert.equal(ok({}), true);
  assert.equal(ok({ storeId: crypto.randomUUID() }), false, "id without revision");
  assert.equal(ok({ storeRevision: crypto.randomUUID() }), false, "revision without id");
  const both = createOrderSchema.parse({ ...input, storeId: crypto.randomUUID(), storeRevision: crypto.randomUUID() });
  assert.ok(both.storeId && both.storeRevision, "the fields survive parsing");
});

test("12 the kitchen board filters by store and by orders without one", async () => {
  const { stores, buyer, checkout, admin } = world(createMemoryRepositories());
  const place = async (store, changes) => { const { owner, input } = await buyer(store, changes); return checkout.checkout(owner, input); };
  const plain = await place(null), before = await admin.kitchen();
  assert.deepEqual([before.store, before.stores, before.cards.length], ["all", [], 1], "no store yet: the board looks as it did");
  const b = await stores.save(storeInput({ name: "Quán demo B" })), a = await stores.save(storeInput());
  const atA = await place(a), atB = await place(b);
  const all = await admin.kitchen();
  assert.deepEqual(all.stores, [{ id: a.id, name: a.name }, { id: b.id, name: b.name }]);
  assert.equal(all.matchedActiveOrders, 3);
  for (const [filter, order, store] of [[a.id, atA, { id: a.id, name: a.name }], [b.id, atB, { id: b.id, name: b.name }], ["none", plain, undefined]]) {
    const board = await admin.kitchen("all", filter);
    assert.deepEqual(board.cards.map((card) => card.id), [order.id], filter);
    assert.deepEqual([board.store, board.matchedActiveOrders, board.counts.CONFIRMED, board.stores.length], [filter, 1, 1, 2]);
    assert.deepEqual(board.cards[0].store, store);
    assert.equal("store" in board.cards[0], !!store);
  }
  assert.equal((await admin.kitchen("delivery", a.id)).matchedActiveOrders, 0, "both filters apply");
  assert.equal((await admin.kitchen("delivery", a.id)).stores.length, 2, "the list of stores does not depend on the filters");
});

test("13 a hidden store with work in progress stays in the filter until that work is done", async () => {
  const { stores, buyer, checkout, admin } = world(createMemoryRepositories());
  const store = await stores.save(storeInput());
  const { owner, input } = await buyer(store);
  const order = await checkout.checkout(owner, input);
  await stores.save(editOf(store, { name: "Tên mới khi đã ẩn", isActive: false }));
  assert.deepEqual((await admin.kitchen()).stores, [{ id: store.id, name: store.name }], "the name on the ticket");
  assert.equal((await admin.kitchen("delivery", "none")).stores.length, 1, "also while the board shows something else");
  for (const [from, to] of [["CONFIRMED", "PREPARING"], ["PREPARING", "READY"], ["READY", "COMPLETED"]]) await admin.transition(order.id, from, to);
  assert.deepEqual((await admin.kitchen()).stores, []);
});
