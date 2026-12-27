/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests: the store measurement must notice lost, repeated and changed orders. */
require("./offline-network-guard.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { percentile, auditOrders, auditOk, roundOk, restoreOk, growStore } = require("./measure-local-store.cjs");

const order = (id, cartId = "cart-" + id, total = 40_000) => ({ id, cartId, userId: "u-" + id, subtotal: total, total, status: "CONFIRMED", createdAt: "2026-12-27T05:00:00.000Z" });
const storeOf = (...orders) => ({
  orderRepository: { orders: orders.map((o) => [o.id, o]), orderItems: orders.map((o) => [o.id, [{ id: "l", orderId: o.id, unitPrice: 20_000, quantity: 2 }]]),
    orderEvents: orders.map((o) => [o.id, [{ id: "e", orderId: o.id, type: "CONFIRMED" }]]) },
  cartRepository: { carts: orders.map((o) => [o.cartId, { id: o.cartId, userId: o.userId }]), cartItems: orders.map((o) => [o.cartId, [{ id: "c", cartId: o.cartId }]]) },
});
const told = (...orders) => orders.map(({ id, cartId, total }) => ({ id, cartId, total }));
const a = order("a"), b = order("b");

test("01 percentile is the nearest rank", () => {
  assert.equal(percentile([], 95), null);
  assert.equal(percentile([5], 95), 5);
  assert.equal(percentile(Array.from({ length: 100 }, (_, i) => 100 - i), 95), 95);
  assert.equal(percentile([3, 1, 2], 50), 2);
});

test("02 a store that matches what customers were told passes", () => {
  const audit = auditOrders(storeOf(a, b), { accepted: told(a, b, a) });
  assert.equal(auditOk(audit), true);
  assert.equal(audit.accepted, 2, "the same order answered twice counts once");
});

test("03 a lost order, a changed total and wrong lines are found", () => {
  assert.equal(auditOrders(storeOf(a), { accepted: told(a, b) }).lost, 1);
  assert.equal(auditOrders(storeOf({ ...a, total: 1 }), { accepted: told(a) }).wrongTotal, 1);
  assert.equal(auditOrders(storeOf({ ...a, subtotal: 60_000 }), { accepted: told(a) }).wrongLines, 1);
});

test("04 two orders for one cart, or an order nobody asked for, are found", () => {
  const twin = order("a2", a.cartId);
  assert.equal(auditOrders(storeOf(a, twin), { accepted: told(a, twin) }).duplicated, 1);
  assert.equal(auditOrders(storeOf(a, b), { accepted: told(a) }).unexpected, 1);
  assert.equal(auditOk(auditOrders(storeOf(a, b), { accepted: told(a), seeded: 1 })), true);
});

test("05 an order saved just before the kill is allowed only for a customer still waiting", () => {
  assert.equal(auditOk(auditOrders(storeOf(a, b), { accepted: told(a), unanswered: [b.cartId] })), true);
  assert.equal(auditOk(auditOrders(storeOf(a), { accepted: told(a), unanswered: [b.cartId] })), true, "it may also not be saved");
  assert.equal(auditOk(auditOrders(storeOf(a, b), { accepted: told(a), unanswered: ["cart-other"] })), false);
});

test("06 the grown store holds the asked number of complete, separate orders", () => {
  const grown = growStore(storeOf(a), 3);
  assert.equal(grown.orderRepository.orders.length, 3);
  assert.equal(new Set(grown.orderRepository.orders.map(([, o]) => o.cartId)).size, 3);
  for (const [id, o] of grown.orderRepository.orders) {
    assert.equal(o.status, "COMPLETED");
    assert.equal(new Map(grown.orderRepository.orderItems).get(id)[0].orderId, id);
    assert.ok(new Map(grown.cartRepository.carts).has(o.cartId));
  }
  assert.equal(auditOk(auditOrders(grown, { accepted: [], seeded: 3 })), true);
});

test("07 a crash round with no confirmed order is not a pass", () => {
  const audit = auditOrders(storeOf(a), { accepted: told(a) });
  const round = { placed: 1, readable: true, audit, after: audit, refused: 0 };
  assert.equal(roundOk(round), true);
  assert.equal(roundOk({ ...round, placed: 0 }), false);
  assert.equal(roundOk({ ...round, readable: false }), false);
  assert.equal(roundOk({ ...round, refused: 1 }), false);
});

test("08 a restore drill passes only when every order from before the backup is back and usable", () => {
  const audit = auditOrders(storeOf(a), { accepted: told(a) });
  const row = { customers: 2, placedBefore: 2, placedSince: 2, lostSince: 2, sameBytes: true, audit, sees: 2, sameOnRetry: 2, placedAfter: 2, final: audit };
  assert.equal(restoreOk(row), true);
  assert.equal(restoreOk({ ...row, backupError: "too large" }), false);
  assert.equal(restoreOk({ ...row, placedBefore: 1 }), false, "a customer without an order proves nothing");
  assert.equal(restoreOk({ ...row, placedSince: 0, lostSince: 0 }), false, "no order after the backup: the loss was not tested");
  assert.equal(restoreOk({ ...row, lostSince: 1 }), false, "an order from after the backup cannot be in it");
  assert.equal(restoreOk({ ...row, sameBytes: false }), false);
  assert.equal(restoreOk({ ...row, audit: auditOrders(storeOf(a), { accepted: told(a, b) }) }), false);
  assert.equal(restoreOk({ ...row, sees: 1 }), false);
  assert.equal(restoreOk({ ...row, sameOnRetry: 1 }), false);
  assert.equal(restoreOk({ ...row, placedAfter: 1 }), false);
});
