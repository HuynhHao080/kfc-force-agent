/* eslint-disable @typescript-eslint/no-require-imports -- Measures the JSON store behind a real production server. Local only, mock AI, synthetic customers. */
// Usage (needs `npm run build` first; results: docs/graduation/store-measurements.md):
//   node scripts/measure-local-store.cjs load  [--orders 0,500,2000] [--customers 1,5,10,20,50] [--out result.json]
//   node scripts/measure-local-store.cjs crash [--rounds 30] [--orders 500] [--customers 10] [--out result.json]
//   node scripts/measure-local-store.cjs restore [--rounds 3] [--orders 500,2000,10000] [--customers 10] [--out result.json]
// load:  every customer reads the menu, changes the cart, places an order and sends the same order again.
// crash: the server process is killed at a random moment while customers are ordering, then started again.
// restore: back up, take more orders, damage the data file, restore into a new directory, then use the shop again.
// Each run uses its own temporary data directory, so no real data is read or changed.
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PORT = 3196, BASE = `http://localhost:${PORT}`;
const STEPS = { menu: "Xem thực đơn", add: "Thêm món", update: "Đổi số lượng", cart: "Xem giỏ", order: "Đặt đơn", again: "Gửi lại cùng đơn" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Nearest-rank percentile; null when there is no sample. */
function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p / 100 * sorted.length) - 1)];
}

const table = (store, repository, field) => store[repository]?.[field] ?? [];
const ordersOf = (store) => table(store, "orderRepository", "orders").map(([, order]) => order);

/**
 * Compares the stored file with what customers were told.
 * accepted: [{id, cartId, total}] orders the server confirmed; seeded: orders that were there before.
 * unanswered: carts whose order request got no answer, so one extra order each is allowed.
 */
function auditOrders(store, { accepted, seeded = 0, unanswered = [] }) {
  const orders = ordersOf(store), byId = new Map(orders.map((o) => [o.id, o]));
  const items = new Map(table(store, "orderRepository", "orderItems"));
  const unique = new Map(accepted.map((a) => [a.id, a]));
  const lost = [...unique.values()].filter((a) => !byId.has(a.id));
  const wrongTotal = [...unique.values()].filter((a) => byId.has(a.id) && byId.get(a.id).total !== a.total);
  const wrongLines = [...unique.keys()].filter((id) => byId.has(id)
    && (items.get(id) ?? []).reduce((sum, line) => sum + line.unitPrice * line.quantity, 0) !== byId.get(id).subtotal);
  const perCart = new Map();
  for (const order of orders) perCart.set(order.cartId, (perCart.get(order.cartId) ?? 0) + 1);
  const duplicated = [...perCart.values()].filter((count) => count > 1).length;
  const extra = orders.length - seeded - unique.size - unanswered.filter((cartId) => perCart.has(cartId) && ![...unique.values()].some((a) => a.cartId === cartId)).length;
  return { stored: orders.length, accepted: unique.size, lost: lost.length, wrongTotal: wrongTotal.length, wrongLines: wrongLines.length,
    duplicated, unexpected: Math.max(0, extra) };
}
/** A crash round counts only when at least one order had been confirmed before the kill. */
const roundOk = ({ placed, readable, audit, after, refused }) => placed > 0 && readable && auditOk(audit) && auditOk(after) && !refused;
const auditOk = (a) => !a.lost && !a.wrongTotal && !a.wrongLines && !a.duplicated && !a.unexpected;

/** A restore drill passes when everything from before the backup is back and usable, and only later orders are gone. */
const restoreOk = (r) => !r.backupError && r.placedBefore === r.customers && r.placedSince > 0 && r.lostSince === r.placedSince && r.sameBytes
  && auditOk(r.audit) && r.sees === r.customers && r.sameOnRetry === r.customers && r.placedAfter === r.customers && auditOk(r.final);

/** Copies one completed order until the store holds `count` orders, to measure a store that has been used for a while. */
function growStore(store, count) {
  const next = structuredClone(store), orders = next.orderRepository, carts = next.cartRepository;
  const [[sampleId, sample]] = orders.orders;
  const lines = new Map(orders.orderItems).get(sampleId), events = new Map(orders.orderEvents).get(sampleId);
  const cart = new Map(carts.carts).get(sample.cartId), cartLines = new Map(carts.cartItems).get(sample.cartId) ?? [];
  orders.orders = []; orders.orderItems = []; orders.orderEvents = [];
  for (let i = 0; i < count; i++) {
    const id = `seed-order-${i}`, cartId = `seed-cart-${i}`, userId = `seed-user-${i}`;
    const createdAt = new Date(Date.parse(sample.createdAt) - (i + 1) * 60_000).toISOString();
    orders.orders.push([id, { ...sample, id, cartId, userId, status: "COMPLETED", createdAt, updatedAt: createdAt }]);
    orders.orderItems.push([id, lines.map((line, n) => ({ ...line, id: `${id}-${n}`, orderId: id }))]);
    orders.orderEvents.push([id, events.map((event, n) => ({ ...event, id: `${id}-e${n}`, orderId: id }))]);
    carts.carts.push([cartId, { ...cart, id: cartId, userId }]);
    carts.cartItems.push([cartId, cartLines.map((line, n) => ({ ...line, id: `${cartId}-${n}`, cartId }))]);
  }
  return next;
}

function createServer(dataDir) {
  let child = null, output = "";
  return {
    async start(limit = 40_000) {
      output = "";
      const blank = Object.fromEntries(["TELEGRAM_BOT_TOKEN", "TELEGRAM_WEBHOOK_SECRET", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_APP_SECRET", "KFC_CATALOG_FILE"].map((k) => [k, ""]));
      child = spawn(process.execPath, [path.resolve("node_modules/next/dist/bin/next"), "start", "-p", String(PORT)], {
        env: { ...process.env, ...blank, NODE_ENV: "production", AI_PROVIDER: "mock", KFC_CATALOG: "kfc", KFC_PURCHASE_ASSISTANT: "0", KFC_CATALOG_AUTO_REFRESH: "0",
          BEDROCK_DAILY_REQUEST_LIMIT: "0", PERSISTENCE_DRIVER: "local", LOCAL_DATA_DIR: dataDir },
        stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => { output = (output + data).slice(-4000); });
      const began = performance.now();
      while (performance.now() - began < limit) {
        if (child.exitCode !== null) throw new Error("Máy chủ tự thoát: " + output);
        // /api/menu opens the store, so a file that cannot be read shows up here.
        try { if ((await fetch(BASE + "/api/menu", { signal: AbortSignal.timeout(5000) })).ok) return Math.round(performance.now() - began); } catch { /* starting */ }
        await sleep(100);
      }
      throw new Error("Máy chủ không sẵn sàng: " + output);
    },
    /** Ends the process at once, with no chance to finish a write (TerminateProcess on Windows, SIGKILL elsewhere). */
    async kill() {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      try { await fetch(BASE + "/api/health", { signal: AbortSignal.timeout(1000) }); }
      catch { return; }
      throw new Error("Cổng vẫn trả lời sau khi tắt tiến trình.");
    },
  };
}

/** One synthetic customer. record(step, ms, ok) is called once per request. */
function createCustomer(number, record) {
  let cookie = null, menu = null;
  const send = async (step, route, method = "GET", body) => {
    const began = performance.now();
    let response = null, data = null;
    try {
      // A new connection each time: Node closes idle ones after 5 s, and a request sent on one just then is reset (see the results).
      response = await fetch(BASE + route, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), "Content-Type": "application/json", Connection: "close" },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
      data = await response.json();
    } catch (error) { response = null; data = { error: error.cause?.code ?? error.cause?.message ?? error.name }; }
    if (step) record(step, performance.now() - began, !!response?.ok, response?.ok ? null : `${step} ${response?.status ?? "không có trả lời"}: ${data?.error ?? "?"}`);
    return { ok: !!response?.ok, answered: !!response, status: response?.status ?? 0, data, headers: response?.headers };
  };
  const customer = {
    /** The last order request that was sent without an answer yet. */
    pending: null,
    /** The last order request that was accepted. */
    done: null,
    async join() {
      const session = await send(null, "/api/session");
      cookie = session.headers?.get("set-cookie")?.split(";")[0] ?? null;
      if (!cookie) throw new Error("Không mở được phiên khách.");
    },
    /** Places one order. Returns {id, cartId, total, sameOnRetry} or null when a step failed. */
    async order({ retry = true } = {}) {
      const items = await send("menu", "/api/menu");
      menu = items.ok ? items.data.items.filter((i) => i.isAvailable && i.isActive !== false) : menu;
      if (!menu?.length) return null;
      const added = await send("add", "/api/cart", "POST", { menuItemId: menu[number % menu.length].id, quantity: 1 });
      if (!added.ok) return null;
      if (!(await send("update", "/api/cart", "PATCH", { itemId: added.data.items[0].id, quantity: 2 })).ok) return null;
      const { ok, data: view } = await send("cart", "/api/cart");
      if (!ok || !view.cart) return null;
      const request = { cartId: view.cart.id, cartSignature: view.signature, customerName: "Khách thử tải", phone: "0900000" + String(number % 1000).padStart(3, "0"),
        fulfillment: "pickup", idempotencyKey: crypto.randomUUID(), expectedTotal: view.cart.total, confirm: true };
      customer.pending = request;
      const placed = await send("order", "/api/orders", "POST", request);
      if (placed.answered) customer.pending = null;
      if (!placed.ok) return null;
      customer.done = request;
      const result = { id: placed.data.id, cartId: request.cartId, total: request.expectedTotal, sameOnRetry: null };
      if (retry) {
        const again = await send("again", "/api/orders", "POST", request);
        result.sameOnRetry = again.answered ? again.ok && again.data.id === result.id : null;
      }
      return result;
    },
    async sees(id) { return !!(await send(null, "/api/orders")).data?.orders?.some((order) => order.id === id); },
    async repeat(request) { const again = await send(null, "/api/orders", "POST", request); return again.ok ? again.data.id : null; },
    /** After a restart: sends the unanswered order again with the same key. */
    async resend() {
      const request = customer.pending;
      const status = await send(null, "/api/checkout/status", "POST", { idempotencyKey: request.idempotencyKey, cartId: request.cartId });
      const again = await send(null, "/api/orders", "POST", request);
      customer.pending = null;
      return { savedBeforeKill: !!status.data?.order, order: again.ok ? { id: again.data.id, cartId: request.cartId, total: request.expectedTotal } : null, status: again.status };
    },
  };
  return customer;
}

const storeFile = (dir) => path.join(dir, "store.json");
const readStore = (dir) => JSON.parse(fs.readFileSync(storeFile(dir), "utf8"));
const megabytes = (dir) => Math.round(fs.statSync(storeFile(dir)).size / 1e4) / 100;

/** A data directory whose store already holds `count` orders. */
async function prepare(dir, count) {
  if (!count) return;
  const server = createServer(dir);
  try {
    await server.start();
    const customer = createCustomer(0, () => {});
    await customer.join();
    if (!(await customer.order())) throw new Error("Không tạo được đơn mẫu.");
  } finally { await server.kill(); }
  fs.writeFileSync(storeFile(dir), JSON.stringify(growStore(readStore(dir), count)));
}

async function measureLoad({ orders, customers }, temporary) {
  const rows = [];
  for (const count of orders) {
    const dir = temporary();
    await prepare(dir, count);
    const server = createServer(dir);
    try {
      const startMs = await server.start();
      for (const size of customers) {
        const samples = Object.fromEntries(Object.keys(STEPS).map((k) => [k, []]));
        const reasons = {};
        let requests = 0, failed = 0;
        const record = (step, ms, ok, reason) => { requests++; if (ok) samples[step].push(ms); else { failed++; reasons[reason] = (reasons[reason] ?? 0) + 1; } };
        const people = Array.from({ length: size }, (_, i) => createCustomer(i, record));
        await Promise.all(people.map((p) => p.join()));
        const before = fs.existsSync(storeFile(dir)) ? ordersOf(readStore(dir)).length : 0;
        const each = Math.max(1, Math.ceil(40 / size)), accepted = [];
        let notSame = 0, unplaced = 0;
        const began = performance.now();
        await Promise.all(people.map(async (person) => {
          for (let n = 0; n < each; n++) {
            const order = await person.order();
            if (!order) { unplaced++; continue; }
            accepted.push(order);
            if (order.sameOnRetry !== true) notSame++;
          }
        }));
        const seconds = (performance.now() - began) / 1000;
        const audit = auditOrders(readStore(dir), { accepted, seeded: before });
        rows.push({ seededOrders: count, startMs, storeMb: megabytes(dir), customers: size, requests, failed, reasons, unplaced, notSame, audit, ok: auditOk(audit) && !notSame && !unplaced,
          ordersPerSecond: accepted.length / seconds,
          steps: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, { n: v.length, p50: percentile(v, 50), p95: percentile(v, 95), max: percentile(v, 100) }])) });
        const r = rows.at(-1), ms = (v) => v === null ? "—" : Math.round(v) + " ms";
        console.log(`${count} đơn sẵn (${r.storeMb} MB), ${size} khách: đặt đơn p50 ${ms(r.steps.order.p50)}, p95 ${ms(r.steps.order.p95)}; lỗi ${failed}/${requests}; ${accepted.length} đơn; ${r.ok ? "ĐẠT" : "CẦN XEM " + JSON.stringify(reasons)}`);
      }
    } finally { await server.kill(); }
  }
  return rows;
}

async function measureCrash({ rounds, orders, customers }, temporary) {
  const dir = temporary();
  await prepare(dir, orders[0]);
  const seeded = orders[0], accepted = [], rows = [];
  const server = createServer(dir);
  let next = 0;
  try {
    await server.start();
    for (let round = 1; round <= rounds; round++) {
      const people = Array.from({ length: customers[0] }, () => createCustomer(next++, () => {}));
      await Promise.all(people.map((p) => p.join()));
      let stopping = false;
      const count = accepted.length;
      const work = people.map(async (person) => {
        while (!stopping) {
          const order = await person.order({ retry: false });
          if (order) accepted.push(order);
          else if (!stopping) await sleep(20);
        }
      });
      // Count down only once orders are being accepted: a round without an order proves nothing.
      for (const until = performance.now() + 30_000; accepted.length === count && performance.now() < until;) await sleep(5);
      const delay = Math.floor(Math.random() * 1500);
      await sleep(delay);
      stopping = true;
      await server.kill();
      await Promise.all(work);
      const placed = accepted.length - count;
      const halfWritten = fs.existsSync(storeFile(dir) + ".tmp");
      let readable = true, audit = null;
      const unanswered = people.filter((p) => p.pending);
      try { audit = auditOrders(readStore(dir), { accepted, seeded, unanswered: unanswered.map((p) => p.pending.cartId) }); } catch { readable = false; }
      const restartMs = await server.start();
      let savedBeforeKill = 0, refused = 0;
      for (const person of unanswered) {
        const again = await person.resend();
        if (again.savedBeforeKill) savedBeforeKill++;
        if (again.order) accepted.push(again.order); else refused++;
      }
      const after = auditOrders(readStore(dir), { accepted, seeded });
      const row = { round, delay, placed, halfWritten, readable, unanswered: unanswered.length, savedBeforeKill, refused, restartMs, audit, after,
        ok: roundOk({ placed, readable, audit, after, refused }) };
      rows.push(row);
      console.log(`Lần ${round}: tắt ${delay} ms sau đơn đầu, ${row.placed} đơn, ${halfWritten ? "đang ghi dở" : "không ghi dở"}, ${unanswered.length} khách chưa nhận trả lời (${savedBeforeKill} đơn đã lưu), mở lại ${restartMs} ms: ${row.ok ? "ĐẠT" : "KHÔNG ĐẠT " + JSON.stringify({ placed, readable, audit, after, refused })}`);
    }
  } finally { await server.kill(); }
  console.log(`Tổng: ${rows.filter((r) => r.ok).length}/${rows.length} lần đạt, ${rows.filter((r) => r.halfWritten).length} lần tắt đúng lúc đang ghi, ${new Set(accepted.map((a) => a.id)).size} đơn, file ${megabytes(dir)} MB.`);
  return rows;
}

/** Runs the real backup tool the way docs/local-backup.md describes: a separate process, password on stdin. */
function dataTool(password, ...args) {
  const began = performance.now();
  const run = spawnSync(process.execPath, [path.join(__dirname, "local-data.cjs"), ...args, "--password-stdin"],
    { input: password, encoding: "utf8", windowsHide: true, env: { ...process.env, SESSION_SECRET: "", ADMIN_PASSWORD: "" } });
  return { ms: Math.round(performance.now() - began), error: run.status === 0 ? null : (run.stderr || run.stdout).trim().split("\n")[0] };
}
const fileHash = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

async function measureRestore({ rounds, orders, customers }, temporary) {
  const rows = [], size = customers[0];
  for (const count of orders) for (let round = 1; round <= rounds; round++) {
    const base = temporary(), dir = path.join(base, "data"), restored = path.join(base, "restored"), archive = path.join(base, "drill.kfcbackup");
    const password = crypto.randomBytes(18).toString("hex");
    fs.mkdirSync(dir);
    await prepare(dir, count);
    const people = Array.from({ length: size }, (_, i) => createCustomer(i, () => {}));
    const orderAll = async () => (await Promise.all(people.map((p) => p.order({ retry: false })))).filter(Boolean);
    const row = { seededOrders: count, round, customers: size };
    rows.push(row);
    let server = createServer(dir);
    try {
      await server.start();
      await Promise.all(people.map((p) => p.join()));
      const before = await orderAll(), requests = people.map((p) => p.done);
      row.placedBefore = before.length;
      // Planned backup: the server is stopped, as the guide asks.
      const stopped = performance.now();
      await server.kill();
      const saved = dataTool(password, "backup", "--from", dir, "--out", archive);
      Object.assign(row, { storeMb: megabytes(dir), backupMs: saved.ms, backupError: saved.error });
      if (!saved.error) {
        const expected = fileHash(storeFile(dir));
        row.archiveMb = Math.round(fs.statSync(archive).size / 1e4) / 100;
        await server.start();
        row.backupDowntimeMs = Math.round(performance.now() - stopped);
        const since = await orderAll();
        row.placedSince = since.length;
        // The accident: half of the data file is gone.
        await server.kill();
        fs.truncateSync(storeFile(dir), Math.floor(fs.statSync(storeFile(dir)).size / 2));
        if (round === 1) {
          const damaged = fileHash(storeFile(dir));
          row.damagedStarts = await server.start(8000).then(() => true, () => false);
          await server.kill();
          row.damagedFileKept = fileHash(storeFile(dir)) === damaged;
        }
        const recovering = performance.now();
        const back = dataTool(password, "restore", "--file", archive, "--to", restored);
        row.restoreMs = back.ms;
        if (back.error) throw new Error("Khôi phục lỗi: " + back.error);
        row.sameBytes = fileHash(storeFile(restored)) === expected;
        server = createServer(restored);
        await server.start();
        row.recoveryMs = Math.round(performance.now() - recovering);
        const store = readStore(restored), stored = new Set(ordersOf(store).map((o) => o.id));
        row.audit = auditOrders(store, { accepted: before, seeded: count });
        row.lostSince = since.filter((o) => !stored.has(o.id)).length;
        const mine = people.map((p, i) => ({ p, request: requests[i], order: before.find((o) => o.cartId === requests[i]?.cartId) })).filter((m) => m.order);
        row.sees = (await Promise.all(mine.map((m) => m.p.sees(m.order.id)))).filter(Boolean).length;
        row.sameOnRetry = (await Promise.all(mine.map(async (m) => (await m.p.repeat(m.request)) === m.order.id))).filter(Boolean).length;
        const later = await orderAll();
        row.placedAfter = later.length;
        row.final = auditOrders(readStore(restored), { accepted: [...before, ...later], seeded: count });
      }
    } finally { await server.kill(); }
    row.ok = restoreOk(row);
    console.log(row.backupError ? `${count} đơn (${row.storeMb} MB): KHÔNG sao lưu được: ${row.backupError}`
      : `${count} đơn (${row.storeMb} MB), lần ${round}: sao lưu ${row.backupMs} ms, ngừng ${row.backupDowntimeMs} ms; khôi phục ${row.restoreMs} ms, chạy lại sau ${row.recoveryMs} ms; mất ${row.lostSince}/${row.placedSince} đơn sau sao lưu${round === 1 ? `; file hỏng: ${row.damagedStarts ? "VẪN chạy" : "không chạy"}, ${row.damagedFileKept ? "giữ nguyên" : "BỊ GHI ĐÈ"}` : ""} — ${row.ok ? "đạt" : "KHÔNG ĐẠT"}`);
  }
  return rows;
}

async function main(argv) {
  const [mode, ...rest] = argv;
  if (!["load", "crash", "restore"].includes(mode)) { console.error("Cách dùng: node scripts/measure-local-store.cjs load|crash|restore [--orders …] [--customers …] [--rounds …] [--out …]"); return 2; }
  const options = mode === "load" ? { orders: [0, 500, 2000], customers: [1, 5, 10, 20, 50] }
    : mode === "crash" ? { orders: [500], customers: [10], rounds: 30 } : { orders: [500, 2000, 10_000], customers: [10], rounds: 3 };
  const measure = { load: measureLoad, crash: measureCrash, restore: measureRestore }[mode];
  let out = null;
  for (let i = 0; i < rest.length; i += 2) {
    const value = rest[i + 1] ?? "", numbers = value.split(",").map(Number);
    if (rest[i] === "--out" && value) out = path.resolve(value);
    else if (["--orders", "--customers", "--rounds"].includes(rest[i]) && numbers.every((n) => Number.isInteger(n) && n >= 0 && n <= 20_000))
      options[rest[i].slice(2)] = rest[i] === "--rounds" ? numbers[0] : numbers;
    else { console.error("Tham số không hợp lệ: " + rest[i]); return 2; }
  }
  const made = [];
  const temporary = () => { made.push(fs.mkdtempSync(path.join(os.tmpdir(), "kfc-store-"))); return made.at(-1); };
  try {
    const rows = await measure(options, temporary);
    if (out) fs.writeFileSync(out, JSON.stringify({ mode, at: new Date().toISOString(), node: process.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model.trim(), options, rows }, null, 1));
    return rows.every((r) => r.ok) ? 0 : 1;
  } finally { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); }
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error); process.exitCode = 1; });
module.exports = { percentile, auditOrders, auditOk, roundOk, restoreOk, growStore };
