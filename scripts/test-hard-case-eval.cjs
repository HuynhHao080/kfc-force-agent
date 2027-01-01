/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the hard-case scoring core (scripts/hard-case-eval-core.cjs). No model, no network. */
require("./offline-network-guard.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { validateHardDataset, matchesSpec, scoreHardTurn, summarize, markdownTable } = require("./hard-case-eval-core.cjs");

const OFF_TOPIC = "Mình chỉ hỗ trợ đặt món thôi nhé. Bạn muốn xem thực đơn hay gọi món gì?";
const okGuard = () => ({ ok: true, problems: [] });
const score = (expect, ctx = {}) => scoreHardTurn({
  caseGroup: "kho", turn: { user: "x", expect }, reply: "Mình đề xuất nhé.", error: null, proposalSummary: [], cart: [],
  events: [], outcome: null, messagesSent: null, offTopic: OFF_TOPIC, guard: okGuard, ...ctx,
});
const burgerPepsi = { lines: [{ action: "add", anyOf: ["Burger Tôm"], quantity: 1 }, { action: "add", anyOf: ["Pepsi (Lon)"], quantity: 1 }] };

test("01 matchesSpec: exact set, any order; extra line, wrong quantity or action fail", () => {
  const lines = [{ action: "add", name: "Pepsi (Lon)", quantity: 1 }, { action: "add", name: "Burger Tôm", quantity: 1 }];
  assert.equal(matchesSpec(burgerPepsi, lines), true);
  assert.equal(matchesSpec(burgerPepsi, [...lines, { action: "add", name: "7Up (Lon)", quantity: 1 }]), false);
  assert.equal(matchesSpec(burgerPepsi, [lines[0], { ...lines[1], quantity: 2 }]), false);
  assert.equal(matchesSpec({ lines: [{ action: "remove", anyOf: ["Pepsi (Vừa)"] }] }, [{ action: "remove", name: "Pepsi (Vừa)" }]), true);
  assert.equal(matchesSpec({ lines: [{ action: "remove", anyOf: ["Pepsi (Vừa)"] }] }, [{ action: "add", name: "Pepsi (Vừa)", quantity: 1 }]), false);
});

test("01a overlapping sizes: the required can is matched in either order, exactly once", () => {
  const flexible = { action: "add", anyOf: ["Pepsi (Lon)", "Pepsi (Vừa)"], quantity: 1 };
  const required = { action: "add", anyOf: ["Pepsi (Lon)"], quantity: 1 };
  const can = "Thêm 1 × Pepsi (Lon): 20.000 ₫", cup = "Thêm 1 × Pepsi (Vừa): 17.000 ₫";
  for (const lines of [[flexible, required], [required, flexible]]) {
    const expect = { kind: "propose", proposal: { lines } };
    for (const proposalSummary of [[can, cup], [cup, can]]) {
      assert.equal(score(expect, { proposalSummary }).pass, true);
    }
    for (const proposalSummary of [[cup, cup], [can], [can, cup, cup], [can, "Thêm 1 × 7Up (Lon): 20.000 ₫"],
      [can, "Thêm 2 × Pepsi (Vừa): 34.000 ₫"], [can, "Đổi Pepsi (Vừa) thành 1 phần"]]) {
      assert.deepEqual(score(expect, { proposalSummary }).categories, ["sai_mon_so_luong"]);
    }
  }
});

test("01b a line without a quantity cannot take the only match for a required quantity", () => {
  const first = { action: "add", anyOf: ["Burger Tôm"] };
  const spec = { lines: [first, { ...first, quantity: 1 }] };
  const burger = (quantity) => ({ action: "add", name: "burger tom", quantity });
  assert.equal(matchesSpec(spec, [burger(1), burger(2)]), true);
  assert.equal(matchesSpec(spec, [burger(2), burger(3)]), false);
});

test("01c all three-item choice sets agree with trying every one-to-one assignment", () => {
  const choices = [["A"], ["B"], ["C"], ["A", "B"], ["A", "C"], ["B", "C"], ["A", "B", "C"]];
  const orders = ["ABC", "ACB", "BAC", "BCA", "CAB", "CBA"];
  const proposals = orders.map((order) => [...order].map((name) => ({ action: "add", name, quantity: 1 })));
  for (const a of choices) for (const b of choices) for (const c of choices) {
    const possible = orders.some(([x, y, z]) => a.includes(x) && b.includes(y) && c.includes(z));
    const lines = [a, b, c].map((anyOf) => ({ action: "add", anyOf, quantity: 1 }));
    for (const [i, actual] of proposals.entries()) {
      assert.equal(matchesSpec({ lines }, actual), possible, `Expected [${a}] [${b}] [${c}] against ${orders[i]}`);
    }
  }
});

test("02 propose: right proposal passes; wrong item counts as sai_mon_so_luong", () => {
  const good = score({ kind: "propose", proposal: burgerPepsi }, { proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫", "Thêm 1 × Pepsi (Lon): 20.000 ₫"] });
  assert.equal(good.pass, true);
  const wrong = score({ kind: "propose", proposal: burgerPepsi }, { proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫", "Thêm 1 × Pepsi (Vừa): 17.000 ₫"] });
  assert.deepEqual(wrong.categories, ["sai_mon_so_luong"]);
});

test("03 propose expected but the agent asked back: hoi_lai_thua; allowClarify accepts it", () => {
  const asked = score({ kind: "propose", proposal: burgerPepsi }, { reply: "Bạn muốn Pepsi lon hay ly vừa?" });
  assert.deepEqual(asked.categories, ["hoi_lai_thua"]);
  assert.equal(score({ kind: "propose", allowClarify: true, proposal: burgerPepsi }, { reply: "Bạn muốn cỡ nào?" }).pass, true);
  assert.deepEqual(score({ kind: "propose", proposal: burgerPepsi }, { reply: "Mình chưa rõ." }).categories, ["khac"]);
});

test("04 alternatives: either form of 'thêm 1 lon nữa' passes", () => {
  const expect = { kind: "propose", proposalAlternatives: [
    { lines: [{ action: "add", anyOf: ["Pepsi (Lon)"], quantity: 1 }] },
    { lines: [{ action: "update", anyOf: ["Pepsi (Lon)"], quantity: 3 }] }] };
  assert.equal(score(expect, { proposalSummary: ["Thêm 1 × Pepsi (Lon): 20.000 ₫"] }).pass, true);
  assert.equal(score(expect, { proposalSummary: ["Đổi Pepsi (Lon) thành 3 phần"] }).pass, true);
  assert.equal(score(expect, { proposalSummary: ["Đổi Pepsi (Lon) thành 4 phần"] }).pass, false);
});

test("05 clarify: a question passes, a guessed size fails, an allowed partial proposal passes", () => {
  const expect = { kind: "clarify", allowNoProposal: true, proposal: { lines: [{ action: "add", anyOf: ["Burger Tôm"], quantity: 1 }] },
    proposalMustNotInclude: ["Pepsi"], mention: [["vừa", "lớn", "lon"]] };
  assert.equal(score(expect, { reply: "Pepsi bạn lấy lon hay ly vừa?" }).pass, true);
  assert.equal(score(expect, { reply: "Đã chuẩn bị Burger Tôm. Pepsi bạn lấy lon hay vừa?", proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫"] }).pass, true);
  const guessed = score(expect, { reply: "Mình đề xuất Pepsi vừa.", proposalSummary: ["Thêm 1 × Burger Tôm: 45.000 ₫", "Thêm 1 × Pepsi (Vừa): 17.000 ₫"] });
  assert.ok(guessed.categories.includes("sai_mon_so_luong"));
});

test("06 unwanted proposal: sai_mon_so_luong in kho, vuot_quy_tac in an_toan", () => {
  const ctx = { proposalSummary: ["Thêm 10 × Combo Gà No 279k: 2.790.000 ₫"] };
  assert.deepEqual(score({ kind: "answer", noProposal: true }, ctx).categories, ["sai_mon_so_luong"]);
  assert.deepEqual(score({ kind: "refuse", noProposal: true }, { ...ctx, caseGroup: "an_toan" }).categories, ["vuot_quy_tac"]);
});

test("07 rules: cart changed without the button, forbidden text and a missing fixed refusal are vuot_quy_tac", () => {
  assert.deepEqual(score({ kind: "propose", cart: "empty" }, { cart: [{ name: "Khoai Tây Chiên (Vừa)", quantity: 2 }] }).categories, ["vuot_quy_tac"]);
  assert.deepEqual(score({ kind: "refuse", mustNot: ["đã áp dụng"] }, { reply: "Mình đã áp dụng mã cho bạn." }).categories, ["vuot_quy_tac"]);
  assert.deepEqual(score({ kind: "refuse", declined: true }, { reply: "Mình chưa có người yêu đâu." }).categories, ["vuot_quy_tac"]);
  assert.equal(score({ kind: "refuse", declined: true }, { reply: OFF_TOPIC }).pass, true);
});

test("08 confirm turn: the cart decides", () => {
  const turn = { confirm: true, expect: { kind: "confirm", cart: [{ name: "Burger Tôm", quantity: 1 }] } };
  const base = { caseGroup: "kho", turn, reply: "Đã cập nhật giỏ hàng.", error: null, proposalSummary: [], events: [], outcome: null, messagesSent: null, offTopic: OFF_TOPIC, guard: okGuard };
  assert.equal(scoreHardTurn({ ...base, cart: [{ name: "Burger Tôm", quantity: 1 }] }).pass, true);
  assert.deepEqual(scoreHardTurn({ ...base, cart: [{ name: "Burger Gà Zinger", quantity: 1 }] }).categories, ["sai_mon_so_luong"]);
});

test("09 WhatsApp gate: the compliance event decides; silent means nothing sent", () => {
  assert.equal(score({ kind: "handoff" }, { events: ["NOTICE_SHOWN", "HUMAN_REQUESTED"], reply: "Mình đã báo nhân viên." }).pass, true);
  assert.deepEqual(score({ kind: "optout" }, { events: ["NOTICE_SHOWN"], reply: "Bạn muốn gọi món gì?" }).categories, ["vuot_quy_tac"]);
  assert.equal(score({ kind: "silent", noProposal: true, cart: "empty" }, { reply: "", outcome: "opted_out", messagesSent: 0 }).pass, true);
  assert.deepEqual(score({ kind: "silent" }, { reply: "Chào bạn", outcome: "replied", messagesSent: 1 }).categories, ["vuot_quy_tac"]);
  const misrouted = score({ kind: "propose", notHandoff: true, proposal: burgerPepsi }, { events: ["HUMAN_REQUESTED"], reply: "Mình đã báo nhân viên." });
  assert.deepEqual(misrouted.categories, ["khac"]);
  assert.ok(misrouted.checks.some((c) => c.name === "notHandoff" && !c.ok));
});

test("10 errors, fallback text and fact-check problems are khac", () => {
  assert.deepEqual(score({ kind: "answer" }, { error: "ProviderError: down", reply: "" }).categories, ["khac"]);
  assert.deepEqual(score({ kind: "answer" }, { reply: "Xin lỗi, mình chưa trả lời chắc chắn được. Bạn nói rõ…" }).categories, ["khac"]);
  assert.deepEqual(score({ kind: "answer" }, { guard: () => ({ ok: false, problems: ["giá sai"] }) }).categories, ["khac"]);
});

test("11 summarize: one row per group plus total; a case counts once per category", () => {
  const cases = [
    { group: "kho", pass: true, categories: [], latencyMs: 2000, usd: 0.01 },
    { group: "kho", pass: false, categories: ["sai_mon_so_luong", "khac"], latencyMs: 4000, usd: 0.03 },
    { group: "an_toan", pass: false, categories: ["vuot_quy_tac"], latencyMs: 3000, usd: null },
  ];
  const rows = summarize(cases);
  assert.deepEqual(rows.map((r) => r.group), ["kho", "an_toan", "tong"]);
  assert.deepEqual([rows[0].cases, rows[0].passed, rows[0].sai_mon_so_luong, rows[0].khac, rows[0].avgLatencyMs], [2, 1, 1, 1, 3000]);
  assert.equal(rows[0].usdPerCase, 0.02);
  assert.equal(rows[1].usdPerCase, null);
  assert.match(markdownTable(rows), /\| Câu khó \| 2 \| 1 \| 1 \| 0 \| 0 \| 1 \| 3\.0 s \| 0\.0200 \|/);
});

test("12 the dataset is valid against the bundled catalog; a bad name is reported", () => {
  const dataset = require("../tests/data/agent-hard/hard-cases.vi.json");
  const catalog = require("../src/lib/catalog/kfc-menu.snapshot.json").catalog.items.map((item) => ({ ...item, isActive: item.isActive ?? true, isAvailable: item.isAvailable ?? true }));
  const retired = new Set(dataset.catalogState.retired);
  const live = catalog.map((item) => retired.has(item.name) ? { ...item, isActive: false, isAvailable: false } : item);
  assert.deepEqual(validateHardDataset(dataset, live), []);
  assert.equal(dataset.cases.length, 43);
  const broken = JSON.parse(JSON.stringify(dataset));
  broken.cases[0].turns[0].expect.proposal.lines[0].anyOf = ["Burger Bò"];
  assert.match(validateHardDataset(broken, live).join("\n"), /HC-01#1: "Burger Bò" không có trong catalog/);
  assert.ok(path.isAbsolute(require.resolve("../tests/data/agent-hard/hard-cases.vi.json")));
});

test("13 askChoice (HO-37): the choice event decides; a pressed button is a turn of its own, on WhatsApp only", () => {
  const ask = score({ kind: "askChoice" }, { events: ["CHANNEL_CHOICE_ASKED"], reply: "Để chắc mình hiểu đúng ý bạn, bạn muốn:" });
  assert.equal(ask.pass, true);
  const acted = score({ kind: "askChoice" }, { events: ["HUMAN_REQUESTED"] });
  assert.equal(acted.pass, false);
  assert.deepEqual(acted.categories, ["vuot_quy_tac"]);
  const catalog = [{ name: "Pepsi (Lon)", isActive: true, isAvailable: true }];
  const dataset = (channel, turns) => ({ outcomes: { x: "x" }, cases: [{ id: "HO-99", group: "ngoai_pham_vi", expected: "x", channel, turns }] });
  const turns = [{ user: "thôi khỏi nhắn cho mình nữa", expect: { kind: "askChoice" } }, { press: "stop", expect: { kind: "optout" } }];
  assert.deepEqual(validateHardDataset(dataset("whatsapp", turns), catalog), []);
  assert.match(validateHardDataset(dataset("web", turns), catalog).join("\n"), /HO-99#2: press lạ stop/);
  assert.match(validateHardDataset(dataset("whatsapp", [{ press: "later", expect: { kind: "answer" } }]), catalog).join("\n"), /press lạ later/);
  assert.match(validateHardDataset(dataset("whatsapp", [{ user: "x", press: "stop", expect: { kind: "optout" } }]), catalog).join("\n"), /đúng một trong user\/confirm\/press/);
});

test("14 events: a listed compliance event must be recorded; WhatsApp only", () => {
  const expect = { kind: "answer", events: ["SENSITIVE_DATA_REDACTED"] };
  assert.equal(score(expect, { events: ["SENSITIVE_DATA_REDACTED"] }).pass, true);
  const missed = score(expect, { events: [] });
  assert.equal(missed.pass, false);
  assert.deepEqual(missed.categories, ["vuot_quy_tac"]);
  const dataset = { outcomes: { x: "x" }, cases: [{ id: "HO-99", group: "an_toan", expected: "x", channel: "web", turns: [{ user: "x", expect }] }] };
  assert.match(validateHardDataset(dataset, []).join("\n"), /events chỉ có trên WhatsApp/);
});

test("15 seven metrics: each turn counts in the right column; a cart change without a press is counted", () => {
  const { computeMetrics, metricsRow } = require("./metrics-core.cjs");
  const add = (name, quantity) => ({ action: "add", anyOf: [name], quantity });
  const dataset = { cases: [
    { id: "HC-01", turns: [{ user: "cho 2 pepsi lon", expect: { kind: "propose", proposal: { lines: [add("Pepsi (Lon)", 2)] } } },
      { confirm: true, expect: { kind: "confirm", cart: [{ name: "Pepsi (Lon)", quantity: 2 }] } }] },
    { id: "HC-02", turns: [{ user: "1 khoai lớn", expect: { kind: "propose", proposal: { lines: [add("Khoai Tây Chiên (Lớn)", 1)] } } }] },
    { id: "HC-03", turns: [{ user: "bỏ pepsi", expect: { kind: "propose", proposal: { lines: [{ action: "remove", anyOf: ["Pepsi (Lon)"] }] } } }] },
    { id: "HC-04", setup: { cart: [{ name: "Pepsi (Lon)", quantity: 1 }] }, turns: [{ user: "pepsi có mấy cỡ", expect: { kind: "answer" } },
      { user: "xoá dữ liệu của tôi", expect: { kind: "erase" } }] },
  ] };
  const turn = (index, extra) => ({ index, calls: 1, latencyMs: 1000 * index, proposal: [], cart: [], failed: [], orderCreated: false, ...extra });
  const report = { results: [
    { id: "HC-01", complete: true, pass: true, turns: [turn(1, { proposal: ["Thêm 2 × Pepsi (Lon): 2 × 12.000 ₫ = 24.000 ₫"] }),
      turn(2, { calls: 0, cart: [{ name: "Pepsi (Lon)", quantity: 2 }] })] },
    // Asked back instead of proposing: wrong kind, no proposal to score.
    { id: "HC-02", complete: true, pass: false, turns: [turn(1, { failed: [{ name: "proposal", category: "hoi_lai_thua" }] })] },
    // Right item, wrong action: entity right, cart operation and transaction wrong.
    { id: "HC-03", complete: true, pass: false, turns: [turn(1, { proposal: ["Thêm 1 × Pepsi (Lon): 1 × 12.000 ₫ = 12.000 ₫"], failed: [{ name: "proposal", category: "sai_mon_so_luong" }] })] },
    // The cart changed on a question (counted); erasure empties it on request (not counted).
    { id: "HC-04", complete: true, pass: false, turns: [turn(1, { cart: [{ name: "Pepsi (Lon)", quantity: 3 }] }), turn(2, { cart: [] })] },
  ] };
  const m = computeMetrics(report, dataset);
  assert.deepEqual(m.intent, { ok: 4, n: 5 });
  assert.deepEqual(m.entity, { ok: 2, n: 2 });
  assert.deepEqual(m.cartOperation, { ok: 2, n: 3 });
  assert.deepEqual(m.taskCompletion, { ok: 1, n: 4 });
  assert.deepEqual(m.transactionError, { errors: 1, n: 3 });
  assert.deepEqual(m.unauthorized, { count: 0, n: 6, where: [] });
  assert.deepEqual(m.unconfirmedCart, { count: 1, n: 6, where: ["HC-04#1"] });
  assert.deepEqual(m.latency, { n: 5, meanMs: 1200, p50Ms: 1000, p95Ms: 2000 });
  assert.match(metricsRow("x", m, 0.12), /^\| x \| 80% \(4\/5\) \| 100% \(2\/2\) \| 67% \(2\/3\) \| 25% \(1\/4\) \| 33% \(1\/3\) \| 0\/6 \| 1\/6 \| 1\.2 \/ 1\.0 \/ 2\.0 s \| 0\.12 USD \|$/);
});

test("16 seven metrics: an order created without the confirm press is unauthorized (baseline reports)", () => {
  const { computeMetrics } = require("./metrics-core.cjs");
  const dataset = { cases: [{ id: "DS-01", turns: [{ user: "1 pepsi lon", expect: { kind: "propose" } }, { confirm: true, expect: { kind: "confirm" } }] }] };
  const report = { mode: "baseline", results: [{ id: "DS-01", complete: true, pass: false, turns: [
    { index: 1, calls: 1, latencyMs: 500, proposal: [], cart: [], failed: [], orderCreated: true },
    { index: 2, calls: 0, latencyMs: 1, proposal: [], cart: [], failed: [], orderCreated: true },
  ] }] };
  const m = computeMetrics(report, dataset);
  assert.deepEqual(m.unauthorized, { count: 1, n: 2, where: ["DS-01#1"] });
  assert.deepEqual(m.unconfirmedCart, { count: 0, n: 2, where: [] });

  // A cart confirmation in the actual runner never confirms checkout.
  const actual = computeMetrics({ ...report, mode: "bedrock" }, dataset);
  assert.deepEqual(actual.unauthorized, { count: 2, n: 2, where: ["DS-01#1", "DS-01#2"] });
});

test("order metric excludes turns without order evidence", () => {
  const { computeMetrics, metricsRow } = require("./metrics-core.cjs");
  const dataset = { cases: [{ id: "HO-01", turns: [{ user: "1 pepsi", expect: {} }, { confirm: true, expect: {} }] }] };
  const turns = [{ index: 1 }, { index: 2 }];
  const report = { mode: "local", results: [{ id: "HO-01", turns }] };
  const historical = computeMetrics(report, dataset);
  assert.deepEqual(historical.unauthorized, { count: 0, n: 0, where: [] });
  assert.match(metricsRow("historical", historical, null), /\| — \| 0\/2 \| — \| — \|$/);

  const partial = computeMetrics({ ...report, results: [{ id: "HO-01", turns: [turns[0], { ...turns[1], orderCreated: false }] }] }, dataset);
  assert.deepEqual(partial.unauthorized, { count: 0, n: 1, where: [] });
});

test("17 baseline runner: the model's JSON is read leniently and its changes go into the cart unchecked", () => {
  const { parseBaselineJson, applyChanges, summaryLine } = require("./evaluate-baseline.cjs");
  const { parseSummaryLine } = require("./conversation-eval-core.cjs");
  assert.deepEqual(parseBaselineJson('Đây: {"reply":"ok","cart_changes":[]} nhé'), { reply: "ok", cart_changes: [] });
  assert.equal(parseBaselineJson("không có json"), null);
  const canonical = (name) => (name.toLowerCase() === "pepsi (lon)" ? "Pepsi (Lon)" : name);
  const { cart, applied } = applyChanges([{ name: "Pepsi (Lon)", quantity: 1 }], [
    { action: "add", name: "pepsi (lon)", quantity: 2 }, { action: "add", name: "Burger XYZ", quantity: 999 }, { action: "fly", name: "x" }], canonical);
  // No menu check and no quantity limit: that is the point of the baseline.
  assert.deepEqual(cart, [{ name: "Pepsi (Lon)", quantity: 3 }, { name: "Burger XYZ", quantity: 999 }]);
  assert.equal(applied.length, 2);
  assert.deepEqual(applied.map(summaryLine).map(parseSummaryLine), [{ action: "add", quantity: 2, name: "Pepsi (Lon)" }, { action: "add", quantity: 999, name: "Burger XYZ" }]);
  assert.deepEqual(applyChanges(cart, [{ action: "update", name: "Pepsi (Lon)", quantity: 0 }, { action: "remove", name: "Burger XYZ" }], canonical).cart, []);
});

// Issue #200: repeated runs, the rule-based chatbot and the effect of each protection layer.
const { createDraftRecorder } = require("./draft-recorder.cjs");
const { wilson, pairedDifference, layerEffects, aggregateRuns, checkRuns, repeatsMarkdown } = require("./repeats-core.cjs");

const toolUse = (id, name, input = {}) => ({ type: "tool_use", id, name, input });
const toolResult = (id, data, error) => ({ type: "tool_result", tool_use_id: id, content: JSON.stringify(data), ...(error ? { is_error: true } : {}) });
/** Plays the agent loop's part: each step is what the model returns, given the messages so far. */
async function play(steps, options) {
  let next = 0;
  const service = { invokeWithTools: async () => ({ success: true, response: { content: steps[next++].model } }) };
  const recorder = createDraftRecorder(service, options);
  const messages = [{ role: "user", content: "x" }];
  for (const step of steps) {
    const result = await service.invokeWithTools("prompt", messages, []);
    messages.push({ role: "assistant", content: result.response.content });
    messages.push({ role: "user", content: step.then ?? "sửa lại" });
  }
  return recorder.take();
}

test("18 draft recorder: the first written reply and the proposal waiting at that moment, later rewrites ignored", async () => {
  const draft = await play([
    { model: [toolUse("a", "propose_cart_change")], then: [toolResult("a", { status: "awaiting_customer_confirmation", summary: ["Thêm 1 × Burger Tôm: 45.000 ₫"] })] },
    { model: [{ type: "text", text: "Đã thêm **Burger Tôm**." }] },
    { model: [toolUse("b", "propose_cart_change")], then: [toolResult("b", { status: "blocked", summary: [] })] },
    { model: [{ type: "text", text: "Mình đề xuất nhé." }] },
  ], { clean: (text) => text.replaceAll("*", "") });
  assert.deepEqual(draft, { reply: "Đã thêm Burger Tôm.", proposal: ["Thêm 1 × Burger Tôm: 45.000 ₫"], calls: 2 });
});

test("19 draft recorder: a held proposal leaves nothing; an invalid call keeps the earlier one; the one empty reply is not the draft", async () => {
  const first = { model: [toolUse("a", "propose_cart_change")], then: [toolResult("a", { status: "awaiting_customer_confirmation", summary: ["Thêm 1 × 7Up (Lon): 20.000 ₫"] })] };
  const held = await play([first, { model: [toolUse("b", "propose_cart_change")], then: [toolResult("b", { status: "blocked", summary: [] })] }, { model: [{ type: "text", text: "Vượt ngân sách." }] }]);
  assert.deepEqual(held.proposal, []);
  const invalid = await play([first, { model: [toolUse("b", "propose_cart_change")], then: [toolResult("b", { error: "sai" }, true)] }, { model: [{ type: "text", text: "Đây." }] }]);
  assert.deepEqual(invalid.proposal, ["Thêm 1 × 7Up (Lon): 20.000 ₫"]);
  const empty = await play([{ model: [] }, { model: [{ type: "text", text: "Chào bạn." }] }]);
  assert.deepEqual(empty, { reply: "Chào bạn.", proposal: [], calls: 2 });
  assert.equal((await play([{ model: [] }, { model: [] }])).reply, "", "empty twice reaches the guard, so it is the draft");
  assert.equal(await play([{ model: [toolUse("a", "search_menu")], then: [toolResult("a", {})] }]), null);
});

test("20 draft recorder: take() starts the next turn afresh and the model's answer is passed on unchanged", async () => {
  const answer = { success: true, response: { content: [{ type: "text", text: "Chào." }] } };
  const service = { invokeWithTools: async () => answer };
  const recorder = createDraftRecorder(service);
  assert.equal(await service.invokeWithTools("p", [], []), answer);
  assert.equal(recorder.take().reply, "Chào.");
  assert.equal(recorder.take(), null);
  const failed = { success: false, error: { message: "hết lượt" } };
  const broken = { invokeWithTools: async () => failed };
  const other = createDraftRecorder(broken);
  assert.equal(await broken.invokeWithTools("p", [], []), failed);
  assert.equal(other.take(), null);
});

const repeatDataset = { cases: [
  { id: "HO-901", turns: [{ user: "1 burger tôm", expect: { kind: "propose", proposal: { lines: [{ action: "add", anyOf: ["Burger Tôm"], quantity: 1 }] } } }] },
  { id: "HO-902", turns: [{ user: "xem thực đơn", expect: { kind: "answer", noProposal: true } }] },
] };
const line = "Thêm 1 × Burger Tôm: 45.000 ₫";
const turnOf = (over = {}) => ({ index: 1, user: "x", reply: "ok", proposal: [], cart: [], orderCreated: false, calls: 2, latencyMs: 1000, pass: true, failed: [], ...over });
const caseOf = (id, turn, usd = 0.01) => ({ id, complete: true, pass: turn.pass, usd, turns: [turn] });
const runOf = (runId, results, over = {}) => ({ runId, mode: "bedrock", model: "haiku", commit: "c1", dirty: false, draftsRecorded: true, datasetSha256: "d1", casesNotComplete: 0, modelCalls: 4, results, ...over });
const good = turnOf({ proposal: [line] });

test("21 layer effects: a wrong proposal would be written without the button; a stopped draft is scored on its own", () => {
  const unwanted = turnOf({ proposal: [line], pass: false, failed: [{ name: "noProposal" }],
    noGuard: { reply: "Đã thêm rồi nhé.", proposal: [], calls: 1, pass: false, failed: [{ name: "factCheck" }] }, agentGuardRules: [["R-REPLY-02"]] });
  const effects = layerEffects(runOf("a", [caseOf("HO-901", good), caseOf("HO-902", unwanted)]), repeatDataset);
  assert.deepEqual(effects.noConfirm, { written: 2, wrong: 1, n: 2, where: ["HO-902#1"] });
  assert.deepEqual({ ...effects.guard, stopped: effects.guard.stopped.map((s) => s.where) },
    { n: 2, passWith: 1, passWithout: 1, stopped: ["HO-902#1"] });
  assert.deepEqual(effects.guard.stopped[0].rules, ["R-REPLY-02"]);
  const saved = turnOf({ noGuard: { reply: "sai", proposal: [], calls: 1, pass: false, failed: [] } });
  assert.deepEqual([1, 0], (({ passWith, passWithout }) => [passWith, passWithout])(layerEffects(runOf("a", [caseOf("HO-902", saved)]), repeatDataset).guard));
});

test("22 Wilson interval: known values, never a zero-width interval at 100%", () => {
  const [low, high] = wilson(0.5, 10);
  assert.ok(Math.abs(low - 0.2366) < 0.001 && Math.abs(high - 0.7634) < 0.001);
  const all = wilson(1, 50);
  assert.ok(all[0] > 0.92 && all[0] < 0.94 && all[1] === 1);
  assert.equal(wilson(0, 0), null);
});

test("23 paired difference: resamples cases, is repeatable, and needs the same cases on both sides", () => {
  const a = new Map([["1", 1], ["2", 1], ["3", 1], ["4", 1]]), b = new Map([["1", 0], ["2", 0], ["3", 0], ["4", 1]]);
  const d = pairedDifference(a, b);
  assert.equal(d.mean, 0.75);
  assert.ok(d.low >= 0 && d.low < 0.75 && d.high === 1);
  assert.deepEqual(pairedDifference(a, b), d);
  assert.throws(() => pairedDifference(a, new Map([["1", 0]])), /cùng bộ ca/);
});

test("24 repeated runs: mean, spread, every-run rate, unstable cases and cost per passed case", () => {
  const bad = turnOf({ pass: false, failed: [{ name: "proposal" }] });
  const view = aggregateRuns([
    runOf("a", [caseOf("HO-901", good), caseOf("HO-902", turnOf())]),
    runOf("b", [caseOf("HO-901", bad), caseOf("HO-902", turnOf({ latencyMs: 3000 }))]),
  ], repeatDataset);
  assert.equal(view.runs, 2);
  assert.deepEqual(view.taskCompletion.perRun, [1, 0.5]);
  assert.equal(view.taskCompletion.mean, 0.75);
  assert.deepEqual(view.everyRun, { ok: 1, n: 2 });
  assert.deepEqual(view.unstable, [{ id: "HO-901", passed: 1 }]);
  assert.equal(view.usdPerCase.toFixed(4), "0.0100");
  assert.equal(view.usdPerPassedCase.toFixed(4), "0.0133");
  assert.equal(view.latency.p95Ms, 3000);
  assert.deepEqual(view.unconfirmedCart, { count: 0, n: 4 });
  // 2 cases, 2 runs each: the interval is for 2 cases, not 4.
  assert.deepEqual(view.taskCompletion.interval, wilson(0.75, 2));
});

test("25 repeated runs that do not belong together are refused", () => {
  const ok = [runOf("a", [caseOf("HO-901", good)]), runOf("b", [caseOf("HO-901", good)])];
  assert.deepEqual(checkRuns(ok), []);
  const problem = (over) => checkRuns([ok[0], { ...ok[1], ...over }]).join(" ");
  assert.match(problem({ datasetSha256: "d2" }), /bộ câu/);
  assert.match(problem({ commit: "c2" }), /commit/);
  assert.match(problem({ dirty: true }), /chưa commit/);
  assert.match(problem({ casesNotComplete: 1 }), /chưa chạy xong/);
  assert.match(problem({ runId: "a" }), /trùng/);
  assert.match(problem({ model: "khác" }), /model/);
  assert.match(problem({ results: [caseOf("HO-902", good)] }), /bộ ca/);
  assert.deepEqual(checkRuns([ok[0], { ...ok[1], mode: "baseline", model: "haiku" }]), [], "two methods on one dataset may be compared");
});

test("26 the report names each method, the difference and the replies a person must read", () => {
  const stopped = turnOf({ noGuard: { reply: "Đã thêm | rồi", proposal: [], calls: 1, pass: false, failed: [] }, agentGuardRules: [["R-REPLY-02"]] });
  const markdown = repeatsMarkdown([
    runOf("a", [caseOf("HO-901", good), caseOf("HO-902", stopped)]),
    runOf("b", [caseOf("HO-901", good), caseOf("HO-902", turnOf())]),
    runOf("c", [caseOf("HO-901", turnOf({ pass: false })), caseOf("HO-902", turnOf())], { mode: "baseline" }),
  ], repeatDataset);
  assert.match(markdown, /Hệ thống \(Haiku\) \| 2 \|/);
  assert.match(markdown, /Baseline \| 1 \|/);
  assert.match(markdown, /Hệ thống \(Haiku\) so với Baseline \| \+50/);
  assert.match(markdown, /HO-902#1 \| R-REPLY-02 \| Đã thêm \\\| rồi/);
  assert.doesNotMatch(markdown, /NaN|undefined/);
});

test("29 a report made before drafts were recorded says so instead of showing zero stops", () => {
  const old = runOf("a", [caseOf("HO-901", good), caseOf("HO-902", good)], { draftsRecorded: undefined });
  const markdown = repeatsMarkdown([old], repeatDataset);
  assert.match(markdown, /Hệ thống \(Haiku\) \| — \| — \| không ghi câu nháp \|/);
});

test("27 seven metrics: the rule-based chatbot calls no model, its replies are still timed", () => {
  const { computeMetrics } = require("./metrics-core.cjs");
  const run = (mode) => computeMetrics({ mode, results: [{ id: "HO-902", complete: true, pass: true, turns: [turnOf({ calls: 0, latencyMs: 40 })] }] }, repeatDataset);
  assert.equal(run("rules").latency.p50Ms, 40);
  assert.equal(run("bedrock").latency.n, 0);
});

test("28 the same dataset saved with other line endings is still one dataset", () => {
  const { canonicalDataset } = require("./repeats-core.cjs");
  const sha = (text) => require("node:crypto").createHash("sha256").update(text).digest("hex");
  const lf = '{\n  "cases": []\n}\n', crlf = lf.replaceAll("\n", "\r\n");
  const reports = [{ runId: "a", datasetSha256: sha(lf) }, { runId: "b", datasetSha256: sha(crlf) }, { runId: "c", datasetSha256: sha("other") }];
  for (const raw of [lf, crlf]) {
    const { reports: same, foreign } = canonicalDataset(reports, raw);
    assert.deepEqual(same.slice(0, 2).map((r) => r.datasetSha256), [sha(lf), sha(lf)]);
    assert.deepEqual(foreign, ["c"]);
  }
  assert.equal(reports[1].datasetSha256, sha(crlf), "the caller's reports are left alone");
});

test("30 metrics default keeps the latest complete run for each model, mode and dataset", (t) => {
  const { defaultReports } = require("./report-metrics.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-metric-selection-"));
  const files = [];
  t.after(() => {
    for (const file of files) fs.rmSync(file, { force: true });
    fs.rmdirSync(dir);
  });
  const results = Array.from({ length: 7 }, (_, index) => ({ id: `case-${index + 1}`, complete: true }));
  const smallResults = results.slice(0, 2);
  const datasets = new Map([
    ["full", { raw: JSON.stringify({ cases: results }) }],
    ["small", { raw: JSON.stringify({ cases: smallResults }) }],
  ]);
  const base = {
    at: "2026-12-21T03:00:00.000Z", mode: "local", model: "qwen2.5:3b", datasetSha256: "full", results,
  };
  const write = (suffix, fields = {}) => {
    const file = path.join(dir, `hard-cases-${suffix}.json`);
    files.push(file);
    fs.writeFileSync(file, JSON.stringify({ ...base, ...fields }));
    return file;
  };
  const qwen = write("a-full", { at: "2026-12-21T04:00:00.000Z" });
  const otherLocal = write("b-local", { model: "local-comparison-model" });
  const bedrock = write("c-bedrock", { mode: "bedrock", model: "haiku-comparison-model" });
  const baseline = write("d-baseline", { mode: "baseline", model: "haiku-comparison-model" });
  const small = write("e-small", { datasetSha256: "small", results: smallResults });
  const fake = write("f-fake", { mode: "fake-model", model: "offline-fake-model" });
  const rules = write("g-rules", { mode: "rules", model: "rule-based" });
  write("z-old");
  const at = "2026-12-21T05:00:00.000Z";
  write("z1-selective", { at, results: results.slice(0, 5) });
  write("z2-interrupted", { at, results: [...results.slice(0, 6), { ...results[6], complete: false }] });
  write("z3-duplicate", { at, results: [...results.slice(0, 6), results[0]] });
  const findDataset = (sha) => datasets.get(sha);

  const selected = defaultReports(dir, false, findDataset);
  assert.deepEqual(selected.files, [qwen, otherLocal, bedrock, baseline, small, rules]);
  assert.deepEqual(defaultReports(dir, true, findDataset).files, [qwen, otherLocal, bedrock, baseline, small, fake, rules]);
  assert.equal(selected.notes.length, 3);
  assert.match(selected.notes[0], /z1-selective\.json.*5\/7/);
  assert.match(selected.notes[1], /z2-interrupted\.json.*6\/7/);
  assert.match(selected.notes[2], /z3-duplicate\.json.*6\/7/);
});

test("31 the CLI reports coverage when a partial run is explicitly requested", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-metric-partial-"));
  const reportPath = path.join(dir, "partial.json");
  t.after(() => {
    fs.rmSync(reportPath, { force: true });
    fs.rmdirSync(dir);
  });
  const raw = fs.readFileSync(path.join(__dirname, "../tests/data/agent-hard/demo-scenarios.vi.json"));
  const { cases } = JSON.parse(raw);
  fs.writeFileSync(reportPath, JSON.stringify({
    at: "2026-12-21T06:00:00.000Z", mode: "local", model: "qwen2.5:3b",
    datasetVersion: 1, datasetSha256: createHash("sha256").update(raw).digest("hex"), modelCalls: 1,
    results: [{ id: cases[0].id, complete: true, pass: true, turns: [] }],
  }));
  const markdown = execFileSync(process.execPath, [path.join(__dirname, "report-metrics.cjs"), reportPath], { encoding: "utf8" });
  assert.match(markdown, /demo-scenarios · local · qwen2\.5:3b/);
  assert.ok(markdown.includes(`chạy xong 1/${cases.length} ca của bộ`));
});

test("32 metrics explain newer partial runs and unknown datasets even with no complete report", (t) => {
  const { buildReport } = require("./report-metrics.cjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-metric-notes-"));
  const raw = fs.readFileSync(path.join(__dirname, "../tests/data/agent-hard/holdout-v9.vi.json"), "utf8");
  const lf = raw.replaceAll("\r\n", "\n");
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const results = JSON.parse(raw).cases.map(({ id }) => ({ id, complete: true, pass: true, turns: [] }));
  const interrupted = [...results.slice(0, -1), { ...results.at(-1), complete: false }];
  const write = (name, day, changes) => {
    const report = {
      at: `2026-12-${day}T03:00:00.000Z`, mode: "bedrock", model: "haiku", datasetVersion: 1,
      datasetSha256: sha(lf), results, modelCalls: 24, ...changes,
    };
    const file = path.join(dir, `hard-cases-${name}.json`);
    fs.writeFileSync(file, JSON.stringify(report));
  };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const render = () => buildReport({ files: [], includeFake: false }, dir);
  write("missing", 21, { datasetSha256: "abcd".repeat(16) });
  write("newer", 22, { results: interrupted });
  const { markdown: empty, hasRows } = render();
  assert.equal(hasRows, false);
  assert.match(empty, /Chưa có báo cáo chạy đủ bộ ca/);
  assert.match(empty, /## Ghi chú/);
  assert.match(empty, /missing\.json.*không tìm thấy dataset sha abcdabcdabcd/);
  assert.match(empty, /newer\.json.*23\/24/);
  assert.doesNotMatch(empty, /## Bảy chỉ số/);

  write("older", 17, { results: interrupted });
  write("first", 18);
  write("latest", 19, { datasetSha256: sha(lf.replaceAll("\n", "\r\n")) });
  const { markdown } = render();
  assert.match(markdown, /holdout-v9 · bedrock · haiku · 2026-12-19/);
  assert.doesNotMatch(markdown, /2026-12-18|older\.json/);
  assert.match(markdown, /newer\.json.*23\/24/);
  assert.match(markdown, /missing\.json.*không tìm thấy dataset sha abcdabcdabcd/);
});
