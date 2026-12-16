/* eslint-disable @typescript-eslint/no-require-imports -- Optional browser regression runner. */
// Run after npm run build with Playwright and a Chromium browser available.
// KFC_CHECKOUT_PLAYWRIGHT_MODULE can point to a Playwright install outside this repo.
// KFC_CHECKOUT_BROWSER_CHANNEL can select an installed browser such as msedge.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");

const { chromium, request } = require(process.env.KFC_CHECKOUT_PLAYWRIGHT_MODULE || "playwright");
const base = "http://127.0.0.1:3125";
const password = "Synthetic-" + crypto.randomUUID();
const server = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "--port", "3125", "--hostname", "127.0.0.1"], {
  cwd: path.resolve(__dirname, ".."),
  stdio: "inherit",
  windowsHide: true,
  env: {
    ...process.env, AI_PROVIDER: "mock", PERSISTENCE_DRIVER: "local", BEDROCK_DAILY_REQUEST_LIMIT: "0",
    LOCAL_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), "kfc-issue27-browser-")),
    KFC_PURCHASE_ASSISTANT: "0", KFC_CATALOG: "demo", KFC_CATALOG_FILE: "",
    KFC_CATALOG_AUTO_REFRESH: "0", KFC_CATALOG_REFRESH: "0", ADMIN_PASSWORD: password,
    WHATSAPP_ACCESS_TOKEN: "", NEXT_TELEMETRY_DISABLED: "1",
  },
});

async function setShop(admin, acceptingOrders) {
  const view = await (await admin.get("/api/admin/shop")).json();
  const settings = { ...view.settings };
  delete settings.updatedAt;
  const response = await admin.patch("/api/admin/shop", { data: {
    ...settings, acceptingOrders, pickupEnabled: true, deliveryEnabled: true, scheduleEnabled: false, minimumSubtotal: 0,
  } });
  assert.equal(response.ok(), true, "update shop settings");
}

async function newCustomer(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: "reduce" });
  page.setDefaultTimeout(10000);
  await page.route(/^https?:\/\//, (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  await page.clock.install();
  await page.goto(base + "/chat");
  const chat = page.locator(".conversation-view");
  await chat.getByRole("textbox", { name: "Tin nhắn cho trợ lý" }).waitFor();
  return page;
}

async function openChat(page) {
  await page.reload();
  await page.locator(".conversation-view").getByRole("textbox", { name: "Tin nhắn cho trợ lý" }).waitFor();
}

async function send(page, message) {
  const chat = page.locator(".conversation-view");
  await chat.getByRole("textbox", { name: "Tin nhắn cho trợ lý" }).fill(message);
  const received = page.waitForResponse((res) => res.url() === base + "/api/chat" && res.request().method() === "POST");
  await chat.getByRole("button", { name: "Gửi tin nhắn", exact: true }).click();
  const response = await received;
  assert.equal(response.ok(), true);
  return response.json();
}

async function snapshot(page) {
  return (await page.request.get(base + "/api/storefront")).json();
}

async function placeOrder(page, admin, fulfillment) {
  const chat = page.locator(".conversation-view");
  const checkout = chat.getByRole("button", { name: "Chốt đơn", exact: true });
  const confirm = chat.getByRole("button", { name: "Xác nhận thao tác", exact: true });
  assert.equal(await checkout.isEnabled(), false);
  await send(page, "Thêm 1 Pepsi");
  await confirm.waitFor();
  await chat.getByRole("button", { name: "Bỏ qua", exact: true }).click();
  await confirm.waitFor({ state: "hidden" });
  assert.equal((await snapshot(page)).basket?.items.length ?? 0, 0);
  await send(page, "Thêm 1 Pepsi");
  await confirm.click();
  await confirm.waitFor({ state: "hidden" });
  assert.equal((await snapshot(page)).basket.items[0].quantity, 1);
  assert.equal(await checkout.isEnabled(), true);

  if (fulfillment === "pickup") {
    await setShop(admin, false);
    await openChat(page);
    assert.equal(await checkout.isEnabled(), false);
    await setShop(admin, true);
    await openChat(page);
  }
  await checkout.click();
  const flow = chat.locator(".conversation-checkout");
  const first = flow.getByRole("heading", { name: "Cách nhận món" });
  await first.waitFor();
  assert.equal(await first.evaluate((heading) => heading === document.activeElement), true);
  assert.equal(await page.getByRole("dialog", { name: "Chốt đơn, lên món!" }).count(), 0);
  const receivingChoice = fulfillment === "pickup" ? "Tự đến lấy" : "Giao tận nơi";
  await flow.getByRole("button", { name: new RegExp(receivingChoice) }).click();
  await flow.getByRole("button", { name: "Tiếp tục", exact: true }).click();
  await flow.getByRole("heading", { name: "Thông tin nhận món" }).waitFor();
  await flow.locator('[name="customerName"]').fill("Người thử nghiệm");
  await flow.locator('[name="phone"]').fill("0900000011");
  const address = "123 Đường Kiểm Thử, Phường Mẫu";
  if (fulfillment === "delivery") await flow.locator('[name="address"]').fill(address);
  await flow.locator('[name="note"]').fill("Ghi chú kiểm thử local");
  await flow.getByRole("button", { name: "Xem lại đơn", exact: true }).click();
  await flow.getByRole("heading", { name: "Xem lại đơn" }).waitFor();
  assert.match(await flow.innerText(), /Ghi chú: Ghi chú kiểm thử local/);
  if (fulfillment === "delivery") assert.ok((await flow.innerText()).includes(address));
  await flow.getByRole("button", { name: "Quay lại", exact: true }).click();
  assert.equal(await flow.locator('[name="phone"]').inputValue(), "0900000011");
  await flow.getByRole("button", { name: "Xem lại đơn", exact: true }).click();
  const final = flow.getByRole("button", { name: /^Xác nhận đặt đơn/ });
  let posted = 0;
  page.on("request", (req) => { if (req.url() === base + "/api/orders" && req.method() === "POST") posted++; });
  await final.click();
  assert.equal(posted, 0, "explicit confirmation is required");
  await flow.getByRole("checkbox").check();
  const created = page.waitForResponse((res) => res.url() === base + "/api/orders" && res.request().method() === "POST");
  await final.click();
  const response = await created;
  assert.equal(response.ok(), true, "browser checkout");
  const order = await response.json();
  assert.equal(order.status, "CONFIRMED");
  assert.equal(order.fulfillment, fulfillment);
  const card = chat.locator(".order-status-card");
  await card.getByText("Đã ghi nhận", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const replay = await page.request.post(base + "/api/orders", {
    headers: { origin: base }, data: response.request().postDataJSON(),
  });
  assert.equal(replay.ok(), true);
  assert.equal((await replay.json()).id, order.id);
  console.log("PASS " + fulfillment + ": three chat steps, explicit confirmation and idempotent replay");
  return { order, card };
}

async function main() {
  let browser;
  let admin;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (server.exitCode !== null) throw new Error("Local Next server exited");
      try { if ((await fetch(base + "/api/health")).ok) { ready = true; break; } } catch {}
      await delay(250);
    }
    assert.equal(ready, true);
    admin = await request.newContext({ baseURL: base, extraHTTPHeaders: { origin: base } });
    assert.equal((await admin.post("/api/admin/auth", { data: { password } })).ok(), true);
    await setShop(admin, true);
    browser = await chromium.launch({ channel: process.env.KFC_CHECKOUT_BROWSER_CHANNEL, headless: true });
    const mobile = await newCustomer(browser, 390);
    const { order, card } = await placeOrder(mobile, admin, "pickup");
    for (const [previous, next, text] of [["CONFIRMED", "PREPARING", "Đang chuẩn bị"], ["PREPARING", "READY", "Sẵn sàng nhận"]]) {
      const response = await admin.patch("/api/admin/orders", { data: { orderId: order.id, expectedStatus: previous, nextStatus: next } });
      assert.equal(response.ok(), true, next);
      await mobile.clock.fastForward(21000);
      await card.getByText(text, { exact: true }).waitFor();
    }
    console.log("PASS Mobile order status updates twice without a reload");
    await placeOrder(await newCustomer(browser, 1440), admin, "delivery");

    const expiry = await newCustomer(browser, 390);
    const old = (await send(expiry, "Thêm 1 Pepsi")).pendingConfirmation;
    const latest = (await send(expiry, "Thêm 2 Pepsi")).pendingConfirmation;
    assert.notEqual(old.id, latest.id);
    assert.notDeepEqual(old.summary, latest.summary);
    assert.equal((await snapshot(expiry)).session.pendingConfirmation.id, latest.id);
    await expiry.locator(".conversation-view .pending-action").getByText(latest.summary[0], { exact: true }).waitFor();
    await expiry.clock.fastForward(Date.parse(latest.expiresAt) - Date.now() + 2000);
    await expiry.locator(".conversation-view .pending-action").waitFor({ state: "hidden" });
    assert.equal((await snapshot(expiry)).basket?.items.length ?? 0, 0);
    console.log("PASS The new proposal replaces the old one and disappears on expiry");

    const menu = await newCustomer(browser, 390);
    const nav = menu.locator(".mobile-customer-nav");
    await nav.getByRole("button", { name: "Thực đơn", exact: true }).click();
    await menu.locator(".menu-card .add-button:enabled").first().click();
    await nav.getByRole("button", { name: /^Giỏ hàng, 1 món/ }).click();
    await menu.locator("#cart-dropdown").getByRole("button", { name: "Tiếp tục đặt món" }).click();
    await menu.getByRole("dialog", { name: "Chốt đơn, lên món!" }).waitFor();
    console.log("PASS Checkout opened from the menu still uses the existing dialog");
  } finally {
    server.kill();
    if (admin) await admin.dispose();
    if (browser) await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
