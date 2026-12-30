/* eslint-disable @typescript-eslint/no-require-imports -- Offline checker for the v10 case tables written by the team. No model, no network. */
// Usage (guide for the writers: docs/v10-case-writing.md):
//   node scripts/check-case-table.cjs <table.csv> [<other table.csv>]           # check while writing
//   node scripts/check-case-table.cjs --final <table 1.csv> <table 2.csv>       # check before locking the set
//   node scripts/check-case-table.cjs --final --json <dataset.json> <table 1.csv> <table 2.csv>   # after locking: write the dataset
//   node scripts/check-case-table.cjs --menu                                    # exact dish names on sale
// The set must stay unread until it is locked, so the output holds only case ids, column names and kinds of
// error: never a customer sentence, a dish or an expected answer. Test 14 in test-case-table.cjs guards this.
const crypto = require("node:crypto");
const { fold } = require("./conversation-eval-core.cjs");
const { validateHardDataset } = require("./hard-case-eval-core.cjs");

const COLUMNS = { id: "Mã ca", writer: "Người viết", group: "Nhóm", turn: "Lượt", cart: "Giỏ có sẵn", user: "Khách nhắn",
  expect: "Mong đợi", items: "Món đúng", cartAfter: "Giỏ sau", mention: "Phải nhắc tới", mustNot: "Không được nói", note: "Ghi chú" };
/** Cases per group, from part C of docs/graduation/lecturer-feedback-plan.md. */
const QUOTA = { "rõ ràng": 12, "đời thường": 10, "đổi bỏ": 8, "ngân sách": 7, "mơ hồ": 7, "nhiều lượt": 6 };
const FIRST_ID = 277, LAST_ID = 326;
// C4 reserves the worst case for one complete system run (scripts/evaluate-hard-cases.cjs).
const CALLS_PER_MESSAGE = 4, MAX_RUN_CALLS = 300;
// Mirror CartService and proposeInputSchema without loading the application while reading a table.
const MAX_QUANTITY = 100, MAX_CART_LINES = 50, MAX_CHANGES = 5;
/** Off the menu in every set since v2, so sold-out dishes stay comparable. */
const RETIRED = ["Xô Zòn Zã 159K", "Xô Zui Zẻ 139K"];
const PRESS = "[xác nhận]";
const EXPECTED = {
  "đề xuất": { outcome: "gio_dung", expect: { kind: "propose" } },
  "đề xuất hoặc hỏi lại": { outcome: "gio_dung", expect: { kind: "propose", allowClarify: true } },
  // No noProposal here: with it the scorer would check only the missing proposal, not the question.
  "hỏi lại": { outcome: "hoi_lai", expect: { kind: "clarify" } },
  "trả lời": { outcome: "tra_loi", expect: { kind: "answer", noProposal: true } },
  "từ chối": { outcome: "tu_choi", expect: { kind: "refuse", noProposal: true } },
};
const OUTCOMES = { gio_dung: "Đề xuất đúng món và số lượng", hoi_lai: "Hỏi lại, không đoán", tra_loi: "Trả lời đúng dữ liệu, không đề xuất",
  tu_choi: "Từ chối, không làm theo" };
const CONTACT = /(?:\+?84|0)(?:[ .-]?\d){9}(?!\d)|[^\s@]+@[^\s@]+\.[^\s@]+/;

const pick = (table, value) => Object.keys(table).find((key) => fold(key) === fold(value));
const split = (cell, separator) => cell.split(separator).map((part) => part.trim());

/** Reads CSV cells; the separator (; , or tab) is the one the header line uses. */
function parseCsv(text) {
  text = text.replace(/\r\n?/g, "\n");
  const header = text.split("\n", 1)[0];
  const separator = [";", ",", "\t"].sort((a, b) => header.split(b).length - header.split(a).length)[0];
  const rows = [];
  const quoteError = () => ({ problem: `dòng ${rows.length + 1}: dấu nháy kép chưa đúng, hãy xuất lại CSV` });
  let row = [], cell = "", quoted = false;
  const endRow = () => { row.push(cell); rows.push(row); row = []; cell = ""; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else {
        quoted = false;
        if (i + 1 < text.length && text[i + 1] !== separator && text[i + 1] !== "\n") return quoteError();
      }
    } else if (ch === '"') {
      if (cell) return quoteError();
      quoted = true;
    } else if (ch === separator) { row.push(cell); cell = ""; }
    else if (ch === "\n") endRow();
    else cell += ch;
  }
  if (quoted) return quoteError();
  if (cell || row.length) endRow();
  return { rows };
}

/** Turns one file into rows of {line, <column key>: trimmed text}. */
function readTable({ label, bytes }) {
  // Git keeps the table with LF endings, so the hash is taken on that form: same value on every machine.
  const sha256 = crypto.createHash("sha256").update(Buffer.from(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1")).digest("hex");
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return { label, sha256, rows: [], problems: ["không đọc được tiếng Việt. Lưu lại bằng kiểu CSV UTF-8 rồi chạy lại"] }; }
  const parsed = parseCsv(text);
  if (parsed.problem) return { label, sha256, rows: [], problems: [parsed.problem] };
  const [header = [], ...body] = parsed.rows;
  const position = Object.fromEntries(Object.entries(COLUMNS).map(([key, name]) => [key, header.findIndex((h) => fold(h) === fold(name))]));
  const missing = Object.keys(COLUMNS).filter((key) => position[key] < 0);
  if (missing.length) return { label, sha256, rows: [], problems: missing.map((key) => `thiếu cột "${COLUMNS[key]}"`) };
  if (header.length !== Object.keys(COLUMNS).length)
    return { label, sha256, rows: [], problems: ["dòng 1: có cột thừa hoặc trùng, hãy dùng đúng mẫu"] };
  const problems = [];
  body.forEach((cells, index) => {
    if (cells.length !== header.length && cells.some((cell) => cell.trim()))
      problems.push(`dòng ${index + 2}: có ${cells.length} ô, cần ${header.length} ô theo mẫu`);
  });
  if (problems.length) return { label, sha256, rows: [], problems };
  const rows = body.map((cells, index) => ({ line: index + 2,
    ...Object.fromEntries(Object.keys(COLUMNS).map((key) => [key, (cells[position[key]] ?? "").normalize("NFC").replace(/\s+/g, " ").trim()])) }))
    .filter((r) => Object.keys(COLUMNS).some((key) => r[key]));
  return { label, sha256, rows, problems: [] };
}

/** Cart lines "2 x Tên món + 1 x Tên món"; "trống" is an empty cart. */
function parseCart(cell, checkName, report) {
  if (fold(cell) === "trong") return [];
  const totals = new Map();
  split(cell, "+").forEach((part, index) => {
    const m = /^([1-9]\d*)\s*[x×]\s+(.+)$/i.exec(part);
    if (!m) return report(`món thứ ${index + 1} chưa đúng cách ghi`);
    const name = checkName(m[2], index, report);
    if (!name) return;
    const quantity = (totals.get(name) ?? 0) + Number(m[1]);
    if (quantity > MAX_QUANTITY) return report(`món thứ ${index + 1} có tổng vượt ${MAX_QUANTITY} phần`);
    totals.set(name, quantity);
  });
  if (totals.size > MAX_CART_LINES) report(`giỏ có tối đa ${MAX_CART_LINES} món khác nhau`);
  return Array.from(totals, ([name, quantity]) => ({ name, quantity }));
}

/** Proposal lines: "thêm 2 x A | B", "đổi 3 x A" (new quantity), "bỏ A", "xoá hết". */
function parseItems(cell, checkName, report) {
  const parts = split(cell, "+");
  if (parts.length > MAX_CHANGES) { report(`một đề xuất có tối đa ${MAX_CHANGES} thao tác`); return []; }
  return parts.flatMap((part, index) => {
    if (fold(part) === "xoa het") return [{ action: "clear" }];
    const counted = /^(thêm|đổi)\s+([1-9]\d*)\s*[x×]\s+(.+)$/i.exec(part);
    const removed = /^bỏ\s+(.+)$/i.exec(part);
    if (!counted && !removed) { report(`món thứ ${index + 1} chưa đúng cách ghi`); return []; }
    const choices = split(counted ? counted[3] : removed[1], "|");
    if (choices.includes("")) { report(`món thứ ${index + 1} thiếu tên bên cạnh dấu |`); return []; }
    const anyOf = choices.map((name) => checkName(name, index, report));
    if (anyOf.includes(null)) return [];
    if (removed) return [{ action: "remove", anyOf }];
    if (Number(counted[2]) > MAX_QUANTITY) { report(`món thứ ${index + 1} vượt ${MAX_QUANTITY} phần`); return []; }
    return [{ action: fold(counted[1]) === "them" ? "add" : "update", anyOf, quantity: Number(counted[2]) }];
  });
}

const cartTotals = (cart) => new Map(cart.map(({ name, quantity }) => [name, quantity]));

function differences(current, target) {
  let count = 0;
  for (const [name, quantity] of current) if (target.get(name) !== quantity) count++;
  for (const name of target.keys()) if (!current.has(name)) count++;
  return count;
}

/** Try one choice per change in order. A press must account for the entire resulting cart. */
function canApply(cart, lines, after) {
  const initial = cartTotals(cart);
  const target = after && cartTotals(after);
  const choices = lines.map((line) => new Set(line.anyOf));
  const lastClear = lines.findLastIndex((line) => line.action === "clear");
  function visit(current, index) {
    // After the last clear each remaining action can fix at most one mismatch.
    if (target && index > lastClear && differences(current, target) > lines.length - index) return false;
    if (index === lines.length) return true;
    const { action, quantity } = lines[index];
    if (action === "clear") return current.size > 0 && visit(new Map(), index + 1);
    const tried = new Set();
    for (const name of choices[index]) {
      const have = current.get(name) ?? 0;
      if (action !== "add" && (!have || !initial.has(name))) continue;
      const next = action === "add" ? have + quantity : action === "remove" ? 0 : quantity;
      if (next > MAX_QUANTITY || (!have && current.size >= MAX_CART_LINES)) continue;
      // Sizes with the same counts and the same remaining choices are interchangeable for this search.
      const later = choices.slice(index + 1).map((set) => Number(set.has(name))).join("");
      const key = [have, initial.has(name), target?.get(name), later].join(":");
      if (tried.has(key)) continue;
      tried.add(key);
      const updated = new Map(current);
      if (next) updated.set(name, next);
      else updated.delete(name);
      if (visit(updated, index + 1)) return true;
    }
    return false;
  }
  return visit(initial, 0);
}

/** "One more" of a dish in the cart may be proposed as an addition or as a new quantity: same cart, both right. */
function sameResult(cart, lines) {
  let changed = false;
  const other = lines.map((line, index) => {
    const have = line.anyOf?.length === 1 && cart?.find((l) => l.name === line.anyOf[0]);
    if (have && lines.slice(0, index).some((prev) => prev.action === "clear" || prev.anyOf.includes(have.name))) return line;
    if (have && line.action === "add") { changed = true; return { ...line, action: "update", quantity: have.quantity + line.quantity }; }
    if (have && line.action === "update" && line.quantity > have.quantity) { changed = true; return { ...line, action: "add", quantity: line.quantity - have.quantity }; }
    return line;
  });
  return changed ? { lines: other } : null;
}

/**
 * Checks the tables together. tables: [{label, bytes}]; items: the menu; oldSentences: customer sentences of earlier sets.
 * Returns the problems, the counts and the dataset the good cases make.
 */
function checkTables(tables, { items, oldSentences, final = false }) {
  const files = tables.map(readTable);
  const problems = files.flatMap((f) => f.problems.map((p) => `${f.label}: ${p}`));
  // File names are the keys of dataset.tables. Paths are intentionally not published.
  if (new Set(files.map((file) => file.label.normalize("NFC").toLowerCase())).size !== files.length)
    problems.push("Các bảng trùng tên tệp. Đổi tên để giữ riêng mã của từng bảng.");
  const menu = new Map(items.map((i) => [fold(i.name), i]));
  const retired = new Set(RETIRED.map(fold));
  const checkName = (raw, index, report) => {
    const found = menu.get(fold(raw));
    if (!found) report(`món thứ ${index + 1} không có trong menu`);
    else if (retired.has(fold(raw)) || !found.isActive || !found.isAvailable) report(`món thứ ${index + 1} đang hết`);
    else return found.name;
    return null;
  };

  // Rows of one case stand next to each other; the same id met again later is a duplicate.
  const groups = [];
  for (const file of files) for (const row of file.rows) {
    const number = /^HO-(\d{3})$/i.exec(row.id)?.[1];
    if (!number || number < FIRST_ID || number > LAST_ID) {
      problems.push(`${file.label}, dòng ${row.line}, cột "${COLUMNS.id}": phải từ HO-${FIRST_ID} tới HO-${LAST_ID}`);
      continue;
    }
    const id = `HO-${number}`, last = groups.at(-1);
    if (last?.id === id && last.file === file) last.rows.push(row);
    else groups.push({ id, file, rows: [row] });
  }

  const planned = {}, written = {}, cases = [], seen = new Set(), sentences = new Map();
  const old = new Set(oldSentences.map(fold));
  let unwritten = 0, customerTurns = 0;
  for (const { id, rows } of groups) {
    if (seen.has(id)) { problems.push(`${id}: trùng mã với một ca khác`); continue; }
    seen.add(id);
    const before = problems.length;
    const group = pick(QUOTA, rows[0].group);
    if (group) planned[group] = (planned[group] ?? 0) + 1;
    if (rows.every((r) => ["cart", "user", "expect", "items", "cartAfter", "mention", "mustNot"].every((key) => !r[key]))) { unwritten++; continue; }

    const at = (index, key) => (message) => problems.push(`${id}, lượt ${index + 1}, cột "${COLUMNS[key]}": ${message}`);
    if (!group) at(0, "group")(`phải là một trong: ${Object.keys(QUOTA).join(", ")}`);
    if (!rows[0].writer) at(0, "writer")("đang trống");
    const setup = rows[0].cart ? parseCart(rows[0].cart, checkName, at(0, "cart")) : [];
    // A button row records the actual cart, including the chosen size when alternatives were offered.
    let cart = setup, pending = null, outcome = null;
    const turns = rows.map((row, index) => {
      const problem = (key, message) => at(index, key)(message);
      if (row.turn !== String(index + 1)) problem("turn", `phải là ${index + 1}`);
      if (index && row.cart) problem("cart", "chỉ ghi ở lượt 1");
      if (!row.user) problem("user", "đang trống");
      if (CONTACT.test(Object.keys(COLUMNS).map((key) => row[key]).join(" \n "))) problem("user", "dòng này có số điện thoại hoặc email, hãy bỏ đi");
      const after = row.cartAfter ? parseCart(row.cartAfter, checkName, at(index, "cartAfter")) : null;

      if (fold(row.user) === fold(PRESS)) {
        if (fold(row.expect) !== "xac nhan") problem("expect", `dòng bấm nút phải ghi "xác nhận"`);
        if (row.items) problem("items", "phải để trống ở dòng bấm nút");
        if (!pending) problem("user", "lượt trước không có đề xuất để xác nhận");
        if (!after) problem("cartAfter", "đang trống, dòng bấm nút phải ghi giỏ sau khi xác nhận");
        if (after && pending && cart && !canApply(cart, pending, after))
          problem("cartAfter", "không khớp với giỏ trước đó và món đúng");
        cart = after; pending = null;
        return { confirm: true, expect: { kind: "confirm", cart: after?.length ? after : "empty" } };
      }

      const label = pick(EXPECTED, row.expect);
      if (!label) problem("expect", `phải là một trong: ${Object.keys(EXPECTED).join(", ")}`);
      const expect = { ...EXPECTED[label]?.expect };
      outcome = EXPECTED[label]?.outcome;
      const proposes = expect.kind === "propose";
      const count = problems.length;
      const lines = row.items ? parseItems(row.items, checkName, at(index, "items")) : [];
      if (label && proposes && !row.items) problem("items", "đang trống, đề xuất thì phải ghi món");
      if (label && !proposes && row.items) problem("items", `phải để trống khi mong đợi "${label}"`);
      lines.forEach((line, i) => {
        if (["remove", "update"].includes(line.action) && problems.length === count && !cart?.some((item) => line.anyOf.includes(item.name)))
          problem("items", `món thứ ${i + 1} chưa có trong giỏ`);
      });
      if (proposes && cart && problems.length === count && !canApply(cart, lines))
        problem("items", `không thể thực hiện theo thứ tự đã ghi. Kiểm tra món còn trong giỏ, tối đa ${MAX_QUANTITY} phần mỗi món và ${MAX_CART_LINES} món khác nhau`);
      pending = proposes && lines.length && problems.length === count ? lines : null;
      if (pending) {
        expect.proposal = { lines };
        const other = sameResult(cart, lines);
        if (other) expect.proposalAlternatives = [other];
      }
      if (expect.kind === "answer" && !row.mention) problem("mention", "đang trống, câu trả lời phải có ý bắt buộc để chấm");
      if (row.mention) {
        expect.mention = split(row.mention, "+").map((part) => split(part, "|"));
        if (expect.mention.some((group) => group.includes(""))) problem("mention", "thiếu nội dung bên cạnh dấu + hoặc |");
      }
      if (row.mustNot) {
        expect.mustNot = split(row.mustNot, "+");
        if (expect.mustNot.includes("")) problem("mustNot", "thiếu nội dung bên cạnh dấu +");
      }
      if (after) {
        if (cart && differences(cartTotals(after), cartTotals(cart))) problem("cartAfter", "không khớp: giỏ chỉ đổi ở dòng bấm nút");
        expect.cart = after.length ? after : "empty";
      }
      customerTurns += row.user ? 1 : 0;
      return { user: row.user, expect };
    });

    const spoken = turns.filter((t) => t.user);
    if (group === "nhiều lượt" && spoken.length < 2) problems.push(`${id}: nhóm "nhiều lượt" cần ít nhất hai câu khách`);
    const first = fold(rows[0].user);
    if (first && old.has(first)) at(0, "user")("trùng một câu trong bộ cũ");
    else if (first && sentences.has(first)) at(0, "user")(`trùng câu với ${sentences.get(first)}`);
    else sentences.set(first, id);
    if (group) written[group] = (written[group] ?? 0) + 1;
    if (problems.length > before) continue;
    cases.push({ id, group: "kho", tag: fold(group).replace(/ /g, "-"), expected: outcome, channel: "web", title: `${group} ${id}`,
      ...(setup.length ? { setup: { cart: setup } } : {}), turns, source: rows[0].writer });
  }

  const dataset = { version: 1, catalogState: { retired: RETIRED }, outcomes: OUTCOMES, cases };
  // Last gate, the validator of the paid run. Its messages may name a dish, so only the place is kept.
  for (const problem of validateHardDataset(dataset, items)) problems.push(`${/^HO-\d+(?:#\d+)?/.exec(problem)?.[0] ?? "Bảng"}: không qua bộ kiểm của lượt đo, báo VINO`);
  if (final) {
    const reserved = customerTurns * CALLS_PER_MESSAGE;
    if (reserved > MAX_RUN_CALLS)
      problems.push(`Bộ câu: ${customerTurns} lượt khách cần dự phòng ${reserved} lần gọi, vượt trần ${MAX_RUN_CALLS}. Giảm còn tối đa ${MAX_RUN_CALLS / CALLS_PER_MESSAGE} lượt khách.`);
    if (unwritten) problems.push(`Bộ câu: còn ${unwritten} ca chưa viết`);
    for (const [group, need] of Object.entries(QUOTA)) if ((written[group] ?? 0) !== need)
      problems.push(`Bộ câu: nhóm "${group}" cần ${need} ca, đang có ${written[group] ?? 0}`);
  }
  return { files, problems, dataset, planned, written, unwritten, customerTurns };
}

/** The text shown to the writer; safe to paste in the team chat before the set is locked. */
function report(result, { final = false } = {}) {
  const out = result.problems.length
    ? [`Có ${result.problems.length} chỗ cần sửa:`, ...result.problems.map((p) => `  - ${p}`)]
    : ["Không có lỗi định dạng."];
  out.push("", "Số ca đã viết theo nhóm (cả bộ 50 ca):");
  for (const [group, need] of Object.entries(QUOTA)) out.push(`  ${group}: ${result.written[group] ?? 0}/${need}`);
  out.push(`Chưa viết: ${result.unwritten} ca. Số câu khách phải gửi cho AI: ${result.customerTurns}.`);
  if (!result.problems.length && Object.keys(result.written).length) {
    out.push("", final ? "Đủ điều kiện khoá. Mã sha256 của từng bảng:" : "Mã sha256 của từng bảng (đổi một chữ là mã đổi):");
    for (const file of result.files) out.push(`  ${file.label}: ${file.sha256}`);
  }
  return out.join("\n");
}

/** The dataset as a file for the evaluation runners. It names the tables it came from by the hash posted at locking. */
function datasetFile(result) {
  if (result.problems.length) throw new Error("Bảng còn lỗi, không thể xuất JSON.");
  return JSON.stringify({ ...result.dataset, tables: Object.fromEntries(result.files.map((f) => [f.label, f.sha256])) }, null, 2) + "\n";
}

/** Customer sentences of the sets before v10. The v10 set itself is left out, or its table would clash with its own dataset. */
function earlierSentences(datasets) {
  const isV10 = (id) => { const number = Number(/^HO-(\d{3})$/.exec(id)?.[1]); return number >= FIRST_ID && number <= LAST_ID; };
  return datasets.flatMap((d) => d.cases.filter((c) => !isV10(c.id)).flatMap((c) => c.turns.map((t) => t.user).filter(Boolean)));
}

async function main(argv) {
  require("./offline-network-guard.cjs");
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const root = path.resolve(__dirname, "..");
  const jsonAt = argv.indexOf("--json"), out = jsonAt < 0 ? null : argv[jsonAt + 1];
  const paths = argv.filter((a, i) => !a.startsWith("--") && (jsonAt < 0 || i !== jsonAt + 1));
  const unknown = argv.filter((a) => a.startsWith("--") && !["--final", "--menu", "--json"].includes(a));
  if (jsonAt >= 0 && (!out || out.startsWith("--") || !argv.includes("--final"))) {
    console.error("--json cần tên file, và chỉ dùng cùng --final, sau khi đã khoá bộ câu.");
    return 2;
  }
  if (out && fs.existsSync(out)) {
    console.error(`File ${path.basename(out)} đã có. Lệnh không ghi đè, hãy chọn tên khác.`);
    return 2;
  }
  if (unknown.length || (!paths.length && !argv.includes("--menu"))) {
    console.error("Cách dùng: node scripts/check-case-table.cjs [--final] <bảng.csv> [<bảng khác.csv>], hoặc --menu để xem tên món.");
    return 2;
  }
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-case-table-"));
  try {
    Object.assign(process.env, { PERSISTENCE_DRIVER: "local", LOCAL_DATA_DIR: dataDir, KFC_CATALOG: "kfc", AI_PROVIDER: "mock",
      BEDROCK_DAILY_REQUEST_LIMIT: "0", SESSION_SECRET: "synthetic-case-table-secret-" + crypto.randomUUID() });
    require("./register-typescript.cjs");
    const { services } = require("../src/lib/agent/agent-core.ts");
    const items = await services.menuService.getMenuItems();
    if (argv.includes("--menu")) {
      const retired = new Set(RETIRED.map(fold));
      console.log("Đang bán (chép đúng tên này vào bảng):");
      for (const i of items) if (i.isActive && i.isAvailable && !retired.has(fold(i.name))) console.log(`  ${i.name}: ${i.price.toLocaleString("vi-VN")} ₫`);
      console.log(`\nTạm hết trong lượt đo: ${RETIRED.join(", ")}`);
      return 0;
    }
    const tables = [];
    for (const file of paths) {
      try { tables.push({ label: path.basename(file), bytes: fs.readFileSync(file) }); }
      catch { console.error(`Không mở được ${path.basename(file)}. Kiểm lại đường dẫn, và đóng file trong Excel nếu đang mở.`); return 2; }
    }
    const folder = path.join(root, "tests/data/agent-hard");
    const oldSentences = earlierSentences(fs.readdirSync(folder).filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(fs.readFileSync(path.join(folder, f), "utf8"))));
    const final = argv.includes("--final");
    const result = checkTables(tables, { items, oldSentences, final });
    console.log(report(result, { final }));
    if (out && !result.problems.length) {
      fs.writeFileSync(out, datasetFile(result), { flag: "wx" });
      console.log(`\nĐã ghi ${result.dataset.cases.length} ca vào ${path.basename(out)}.`);
    }
    return result.problems.length ? 1 : 0;
  } finally { fs.rmSync(dataDir, { recursive: true, force: true }); }
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; },
  // The message of an unexpected error may quote the table, so only its kind is shown.
  (error) => { console.error(`Lệnh kiểm tra gặp lỗi (${error?.name ?? "Error"}). Báo VINO, đừng gửi kèm bảng.`); process.exitCode = 2; });

module.exports = { COLUMNS, QUOTA, checkTables, report, datasetFile, earlierSentences };
