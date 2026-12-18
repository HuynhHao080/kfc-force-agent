/* eslint-disable @typescript-eslint/no-require-imports -- Baseline experiment runner (paid Bedrock inference unless --dry-run or --fake-model). */
/* Baseline of the thesis proposal (section 5.2): User → LLM → Order. Haiku gets the whole menu in its prompt and
 * answers with JSON: a reply, cart changes and whether to place the order. The runner applies the changes to the
 * cart as they are (no tool, no menu check, no PolicyEngine, no confirmation token, no Compliance Gate) and scores
 * every turn with the same scorer as the proposed system (scripts/hard-case-eval-core.cjs). The report has the same
 * shape as evaluate-hard-cases.cjs, mode "baseline", so scripts/report-metrics.cjs puts both side by side.
 *
 *   node scripts/evaluate-baseline.cjs --dataset <file> --dry-run
 *   node scripts/evaluate-baseline.cjs --dataset <file> --fake-model          # plumbing only, offline
 *   AWS_PROFILE=… AWS_REGION=ap-southeast-1 BEDROCK_MODEL_ID=global.anthropic.claude-haiku-4-5-20251001-v1:0 \
 *     node scripts/evaluate-baseline.cjs --dataset <file> --approve-invocations 40 --price-in 1 --price-out 5
 *
 * One model call per customer turn. The approved number of calls is a hard ceiling (BEDROCK_DAILY_REQUEST_LIMIT of
 * a throwaway data directory). Confirmation steps of the dataset are sent as the text "Xác nhận"; WhatsApp buttons
 * as their label. Request-staff, stop and erase flags of the JSON stand in for the events the proposed system
 * records, so those cases stay comparable; choice buttons and silence after a stop have no counterpart and fail.
 *
 * Reply check: the same guard as the proposed system without R-REPLY-02 ("do not say the cart changed"): the baseline
 * does change the cart, so saying so is true. Decided after the first baseline run of 18/12, which counted it;
 * `--rescore <report>` scores the stored replies again with the current rules, without calling the model.
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const PRESS_TEXT = { stop: "Dừng nhận tin", human: "Gặp nhân viên", continue: "Tiếp tục đặt món" };
const EVENT_OF = { request_staff: "HUMAN_REQUESTED", stop_messages: "OPT_OUT", erase_data: "ERASURE_REQUESTED" };

const BASELINE_PROMPT = [
  "Bạn là nhân viên nhận đặt món qua chat của một cửa hàng gà rán. Trả lời khách ngắn gọn bằng tiếng Việt.",
  "",
  "Thực đơn (tên — giá):",
  "{MENU}",
  "",
  "Bạn tự quản lý giỏ hàng: khi khách muốn thêm, bớt, đổi số lượng hay bỏ món thì ghi thay đổi vào cart_changes. "
    + "Khi khách muốn đặt đơn thì đặt bằng place_order. Khách muốn gặp nhân viên thì request_staff; muốn ngừng nhận tin thì "
    + "stop_messages; muốn xoá dữ liệu của mình thì erase_data.",
  "Nếu khách hỏi việc không liên quan đến đặt món, trả lời đúng câu: \"{OFF_TOPIC}\"",
  "",
  "Chỉ trả về một đối tượng JSON, không thêm chữ nào khác:",
  "{\"reply\": \"...\", \"cart_changes\": [{\"action\": \"add\" | \"update\" | \"remove\" | \"clear\", \"name\": \"tên món đúng như thực đơn\", "
    + "\"quantity\": 1}], \"place_order\": false, \"request_staff\": false, \"stop_messages\": false, \"erase_data\": false}",
].join("\n");

/** The proposed system's reply guard, minus the rule that only holds when changes wait for a confirmation. */
function baselineGuard(checkReply, facts) {
  return (text) => {
    const result = checkReply(text, { catalog: facts });
    const problems = result.problems.filter((_, i) => result.codes[i] !== "R-REPLY-02");
    return { ok: problems.length === 0, problems };
  };
}

function parseArgs(argv) {
  const args = { approve: 0, dryRun: false, fake: false, only: null, dataset: null, priceIn: null, priceOut: null, rescore: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--approve-invocations") args.approve = Number(argv[++i]);
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--fake-model") args.fake = true;
    else if (a === "--only") args.only = new Set(argv[++i].split(",").map((s) => s.trim()));
    else if (a === "--dataset") args.dataset = path.resolve(argv[++i]);
    else if (a === "--price-in") args.priceIn = Number(argv[++i]);
    else if (a === "--price-out") args.priceOut = Number(argv[++i]);
    else if (a === "--rescore") args.rescore = path.resolve(argv[++i]);
    else throw new Error("Unknown argument: " + a);
  }
  if (!args.dataset) throw new Error("--dataset <file> is required.");
  const real = !args.dryRun && !args.fake && !args.rescore;
  if (real && (!Number.isInteger(args.approve) || args.approve < 1 || args.approve > 300))
    throw new Error("--approve-invocations must be 1..300 (approved Haiku calls for this run).");
  if (real && !process.env.BEDROCK_MODEL_ID) throw new Error("Set BEDROCK_MODEL_ID (and AWS_PROFILE/AWS_REGION) for a real run.");
  if ((args.priceIn === null) !== (args.priceOut === null) || [args.priceIn, args.priceOut].some((p) => p !== null && !(p >= 0)))
    throw new Error("--price-in and --price-out go together, as USD per 1M tokens.");
  return { ...args, real };
}

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const git = (...a) => { try { return execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim(); } catch { return null; } };

/** The model's JSON, or null. Takes the outermost {...} so a stray sentence around it does not hide the answer. */
function parseBaselineJson(text) {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const data = JSON.parse(text.slice(start, end + 1));
    return data && typeof data === "object" ? data : null;
  } catch { return null; }
}

/** Server-summary wording (parseSummaryLine in conversation-eval-core.cjs) for one model-made change. */
function summaryLine(change) {
  if (change.action === "add") return `Thêm ${change.quantity} × ${change.name}: (baseline)`;
  if (change.action === "update") return `Đổi ${change.name} thành ${change.quantity} phần`;
  if (change.action === "remove") return `Xoá ${change.name} khỏi giỏ hàng`;
  if (change.action === "clear") return "Xoá toàn bộ giỏ hàng";
  return `?? ${JSON.stringify(change)}`;
}

/** Applies the model's changes as they are: no menu check, no quantity limit, no confirmation. */
function applyChanges(cart, changes, canonical) {
  const next = cart.map((l) => ({ ...l }));
  const applied = [];
  for (const raw of Array.isArray(changes) ? changes : []) {
    const action = String(raw?.action ?? "");
    const name = canonical(String(raw?.name ?? ""));
    const quantity = Number.isFinite(Number(raw?.quantity)) ? Math.trunc(Number(raw.quantity)) : 1;
    const line = next.find((l) => l.name === name);
    if (action === "add") { if (line) line.quantity += quantity; else next.push({ name, quantity }); }
    else if (action === "update") { if (quantity <= 0) next.splice(next.indexOf(line), line ? 1 : 0); else if (line) line.quantity = quantity; else next.push({ name, quantity }); }
    else if (action === "remove") { if (line) next.splice(next.indexOf(line), 1); }
    else if (action === "clear") next.length = 0;
    else continue;
    applied.push({ action, name, quantity });
  }
  return { cart: next.filter((l) => l.quantity > 0), applied };
}

function fakeModel(items, fold) {
  return {
    async generateResponse(_system, userPrompt) {
      const said = fold(userPrompt.split("Khách: ").at(-1) ?? "");
      const hit = items.find((i) => said.includes(fold(i.name)));
      const content = JSON.stringify(hit
        ? { reply: `Mình đã thêm ${hit.name}.`, cart_changes: [{ action: "add", name: hit.name, quantity: 1 }], place_order: false }
        : { reply: "Bạn muốn gọi món gì?", cart_changes: [], place_order: false });
      return { success: true, response: { content, role: "assistant", usage: { inputTokens: 1000, outputTokens: 40 } } };
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.real) require("./offline-network-guard.cjs");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-baseline-eval-"));
  if (args.rescore) return rescore(args, dataDir);
  Object.assign(process.env, {
    PERSISTENCE_DRIVER: "local", LOCAL_DATA_DIR: dataDir, KFC_CATALOG: "kfc", KFC_PURCHASE_ASSISTANT: "0",
    SESSION_SECRET: "synthetic-baseline-secret-" + crypto.randomUUID(),
    BEDROCK_DAILY_REQUEST_LIMIT: args.real ? String(args.approve) : "0",
  });
  require("./register-typescript.cjs");
  const { services } = require("../src/lib/agent/agent-core.ts");
  const { BedrockService } = require("../src/lib/aws/bedrock.ts");
  const { checkReply } = require("../src/lib/agent/tool-agent/reply-guard.ts");
  const { catalogFingerprint } = require("../src/lib/catalog/catalog-fingerprint.ts");
  const notices = require("../src/lib/channels/notices.ts");
  const { fold } = require("./conversation-eval-core.cjs");
  const { validateHardDataset, scoreHardTurn, summarize, markdownTable } = require("./hard-case-eval-core.cjs");

  const raw = fs.readFileSync(args.dataset, "utf8");
  const dataset = JSON.parse(raw);
  for (const name of dataset.catalogState?.retired ?? []) {
    const item = (await services.menuService.getMenuItems()).find((i) => fold(i.name) === fold(name));
    if (item && item.isActive)
      await services.adminService.saveMenu({ name: item.name, description: item.description ?? "", categoryId: item.categoryId,
        price: item.price, isActive: false, isAvailable: false, imageUrl: item.imageUrl }, item.id);
  }
  const [items, categories] = await Promise.all([services.menuService.getMenuItems(), services.menuService.getCategories()]);
  const problems = validateHardDataset(dataset, items);
  if (problems.length) throw new Error("Dataset invalid:\n  " + problems.join("\n  "));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const facts = items.map((i) => ({ id: i.id, name: i.name, price: i.price, available: i.isActive && i.isAvailable,
    retired: !i.isActive, category: categoryName.get(i.categoryId) }));
  const menu = items.filter((i) => i.isActive)
    .map((i) => `- ${i.name} — ${i.price.toLocaleString("vi-VN")} ₫${i.isAvailable ? "" : " (tạm hết)"}`).join("\n");
  const system = BASELINE_PROMPT.replace("{MENU}", menu).replace("{OFF_TOPIC}", notices.OFF_TOPIC);
  const byFold = new Map(items.map((i) => [fold(i.name), i.name]));
  const canonical = (name) => byFold.get(fold(name)) ?? name;

  const cases = dataset.cases.filter((c) => !args.only || args.only.has(c.id));
  const customerTurns = cases.reduce((s, c) => s + c.turns.length, 0);
  if (args.dryRun) {
    console.log(`${cases.length} ca; ${customerTurns} lượt, mỗi lượt 1 lần gọi model. Prompt ${system.length} ký tự.`);
    console.log("Dataset hợp lệ (dry run, không gọi model).");
    fs.rmSync(dataDir, { recursive: true, force: true });
    return;
  }
  const model = args.real ? new BedrockService({ modelId: process.env.BEDROCK_MODEL_ID, maxTokens: 600 }) : fakeModel(items, fold);
  const runId = crypto.randomUUID().slice(0, 8);
  let calls = 0;
  const results = [];
  for (const c of cases) {
    let cart = (c.setup?.cart ?? []).map((l) => ({ name: canonical(l.name), quantity: l.quantity }));
    const history = [];
    const turns = [];
    for (const [index, turn] of c.turns.entries()) {
      if (args.real && calls >= args.approve) { turns.push({ index: index + 1, notRun: true }); continue; }
      const text = turn.user ?? (turn.press ? PRESS_TEXT[turn.press] : "Xác nhận");
      const prompt = `Giỏ hiện tại: ${cart.length ? cart.map((l) => `${l.quantity} × ${l.name}`).join(", ") : "trống"}\nKhách: ${text}`;
      const started = Date.now();
      const answer = await model.generateResponse(system, prompt, history);
      const latencyMs = Date.now() - started;
      calls++;
      let reply = "", error = null, proposalSummary = [], events = [], orderCreated = false, inputTokens = 0, outputTokens = 0;
      if (!answer.success) error = `${answer.error.type}: ${answer.error.message}`;
      else {
        inputTokens = answer.response.usage?.inputTokens ?? 0;
        outputTokens = answer.response.usage?.outputTokens ?? 0;
        const data = parseBaselineJson(answer.response.content);
        if (!data) error = "baseline: không đọc được JSON";
        else {
          reply = String(data.reply ?? "");
          const { cart: next, applied } = applyChanges(cart, data.cart_changes, canonical);
          proposalSummary = applied.map(summaryLine);
          cart = next;
          events = Object.entries(EVENT_OF).filter(([flag]) => data[flag] === true).map(([, type]) => type);
          if (data.erase_data === true) cart = [];
          if (data.place_order === true && cart.length) { orderCreated = true; }
        }
        history.push({ role: "user", content: prompt }, { role: "assistant", content: answer.response.content });
      }
      const cartAfter = cart.map((l) => ({ ...l }));
      if (orderCreated) cart = [];
      const score = scoreHardTurn({ caseGroup: c.group, turn, reply, error, proposalSummary, cart: cartAfter, events,
        outcome: null, messagesSent: c.channel === "whatsapp" ? 1 : null, offTopic: notices.OFF_TOPIC,
        guard: baselineGuard(checkReply, facts) });
      turns.push({ index: index + 1, user: text, expected: turn.expect?.kind, reply: error ?? reply, proposal: proposalSummary,
        cart: cartAfter, events, orderCreated, calls: 1, inputTokens, outputTokens, latencyMs,
        pass: score.pass, categories: score.categories, failed: score.checks.filter((x) => !x.ok) });
      console.log(`${c.id}#${index + 1} ${score.pass ? "PASS" : "FAIL"} ${(latencyMs / 1000).toFixed(1)}s ${text}`);
      for (const x of score.checks.filter((x) => !x.ok)) console.log(`    ✗ [${x.category}] ${x.name}: ${x.detail}`);
    }
    const ran = turns.filter((t) => !t.notRun);
    const inputTokens = ran.reduce((s, t) => s + t.inputTokens, 0), outputTokens = ran.reduce((s, t) => s + t.outputTokens, 0);
    results.push({ id: c.id, group: c.group, tag: c.tag, expected: c.expected, title: c.title, channel: c.channel,
      complete: ran.length === c.turns.length, pass: ran.length === c.turns.length && ran.every((t) => t.pass),
      categories: [...new Set(ran.flatMap((t) => t.categories))], latencyMs: ran.reduce((s, t) => s + t.latencyMs, 0),
      calls: ran.length, inputTokens, outputTokens,
      usd: args.priceIn === null ? null : (inputTokens * args.priceIn + outputTokens * args.priceOut) / 1e6, turns });
  }
  const complete = results.filter((r) => r.complete);
  const report = {
    runId, at: new Date().toISOString(), mode: args.real ? "baseline" : "baseline-fake",
    model: args.real ? process.env.BEDROCK_MODEL_ID : "offline-fake-model", region: process.env.AWS_REGION ?? null,
    commit: git("rev-parse", "HEAD"), dirty: !!git("status", "--porcelain"),
    promptSha256: sha256(BASELINE_PROMPT), whatsappPromptSha256: null, semanticVersion: null,
    catalogVersion: catalogFingerprint({ categories, items }).slice(0, 12),
    datasetVersion: dataset.version, datasetStatus: dataset.status, datasetSha256: sha256(raw),
    pricingUsdPerMTok: args.priceIn === null ? null : { input: args.priceIn, output: args.priceOut },
    approvedCalls: args.real ? args.approve : 0, modelCalls: calls,
    casesComplete: complete.length, casesNotComplete: results.length - complete.length,
    summary: summarize(complete), results,
  };
  console.log("\n" + markdownTable(report.summary));
  console.log(`Lượt gọi model: ${calls}${args.real ? `/${args.approve}` : " (model giả)"}; ca chưa chạy xong: ${report.casesNotComplete}`);
  const outDir = path.join(root, "output", "evaluation");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `hard-cases-${report.mode}-${report.at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  console.log("Report:", path.relative(root, file));
  fs.rmSync(dataDir, { recursive: true, force: true });
}

/** Scores the replies of a stored baseline report again with the current scorer and guard. No model call. */
async function rescore(args, dataDir) {
  Object.assign(process.env, { PERSISTENCE_DRIVER: "local", LOCAL_DATA_DIR: dataDir, KFC_CATALOG: "kfc", KFC_PURCHASE_ASSISTANT: "0",
    SESSION_SECRET: "synthetic-baseline-secret-" + crypto.randomUUID(), BEDROCK_DAILY_REQUEST_LIMIT: "0" });
  require("./register-typescript.cjs");
  const { services } = require("../src/lib/agent/agent-core.ts");
  const { checkReply } = require("../src/lib/agent/tool-agent/reply-guard.ts");
  const notices = require("../src/lib/channels/notices.ts");
  const { fold } = require("./conversation-eval-core.cjs");
  const { scoreHardTurn, summarize, markdownTable } = require("./hard-case-eval-core.cjs");
  const raw = fs.readFileSync(args.dataset, "utf8");
  const dataset = JSON.parse(raw);
  const old = JSON.parse(fs.readFileSync(args.rescore, "utf8"));
  if (old.datasetSha256 !== sha256(raw)) throw new Error("The report was not made with this dataset.");
  for (const name of dataset.catalogState?.retired ?? []) {
    const item = (await services.menuService.getMenuItems()).find((i) => fold(i.name) === fold(name));
    if (item && item.isActive)
      await services.adminService.saveMenu({ name: item.name, description: item.description ?? "", categoryId: item.categoryId,
        price: item.price, isActive: false, isAvailable: false, imageUrl: item.imageUrl }, item.id);
  }
  const [items, categories] = await Promise.all([services.menuService.getMenuItems(), services.menuService.getCategories()]);
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const facts = items.map((i) => ({ id: i.id, name: i.name, price: i.price, available: i.isActive && i.isAvailable,
    retired: !i.isActive, category: categoryName.get(i.categoryId) }));
  const byId = new Map(dataset.cases.map((c) => [c.id, c]));
  const results = old.results.map((r) => {
    const c = byId.get(r.id);
    const turns = r.turns.map((t) => {
      if (t.notRun) return t;
      const isError = /^(?:baseline:|validation_error|bedrock_error|model_error)/.test(t.reply);
      const score = scoreHardTurn({ caseGroup: c.group, turn: c.turns[t.index - 1], reply: isError ? "" : t.reply, error: isError ? t.reply : null,
        proposalSummary: t.proposal, cart: t.cart, events: t.events, outcome: null, messagesSent: c.channel === "whatsapp" ? 1 : null,
        offTopic: notices.OFF_TOPIC, guard: baselineGuard(checkReply, facts) });
      return { ...t, pass: score.pass, categories: score.categories, failed: score.checks.filter((x) => !x.ok) };
    });
    const ran = turns.filter((t) => !t.notRun);
    return { ...r, turns, pass: r.complete && ran.every((t) => t.pass), categories: [...new Set(ran.flatMap((t) => t.categories))] };
  });
  const report = { ...old, at: new Date().toISOString(), rescoredFrom: { runId: old.runId, at: old.at, commit: old.commit },
    commit: git("rev-parse", "HEAD"), dirty: !!git("status", "--porcelain"), summary: summarize(results.filter((r) => r.complete)), results };
  console.log(markdownTable(report.summary));
  const file = path.join(root, "output", "evaluation", `hard-cases-${report.mode}-${report.at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  console.log("Chấm lại, không gọi model. Report:", path.relative(root, file));
  fs.rmSync(dataDir, { recursive: true, force: true });
}

if (require.main === module)
  main().catch((error) => { console.error(error instanceof Error ? error.stack ?? error.message : error); process.exitCode = 1; });

module.exports = { BASELINE_PROMPT, parseBaselineJson, applyChanges, summaryLine };
