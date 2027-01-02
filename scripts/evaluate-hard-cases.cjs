/* eslint-disable @typescript-eslint/no-require-imports -- Hard-case evaluation of the tool-use agent (tests/data/agent-hard). Paid Bedrock inference unless --dry-run or --fake-model. */
// Usage:
//   node scripts/evaluate-hard-cases.cjs --dry-run                 # validate the dataset, print the plan (no model)
//   node scripts/evaluate-hard-cases.cjs --fake-model              # whole pipeline with a scripted fake model, no network
//   node scripts/evaluate-hard-cases.cjs --local [--only HO-185]   # the model on this machine (LOCAL_MODEL_ID, docs/local-model.md), free
//   node scripts/evaluate-hard-cases.cjs --rules                   # the rule-based chatbot already in the code, no language model, free
//   node scripts/evaluate-hard-cases.cjs --approve-invocations 170 [--only HC-01,HC-07] \
//        [--price-in <USD per 1M input tokens> --price-out <USD per 1M output tokens>]
// A real run needs AWS credentials (AWS_PROFILE, AWS_REGION) and BEDROCK_MODEL_ID.
//
// Every case runs on a fresh local data directory, in the main ordering flow (KFC_PURCHASE_ASSISTANT=0,
// real catalog). Web cases go through ChatService like the web route; WhatsApp cases go through the real
// channel worker (Compliance Gate, Outbound Guard, ChatService) with a recording Graph API sender.
// The approved number of model calls is a hard ceiling: it becomes BEDROCK_DAILY_REQUEST_LIMIT of the
// fresh directory, and a customer turn is not started when fewer than 4 calls (one full turn) remain.
// Reports (synthetic users only) go to output/evaluation/ (git-ignored).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const MAX_CALLS_PER_TURN = 4;
const DEFAULT_DATASET = path.join(root, "tests/data/agent-hard/hard-cases.vi.json");

function parseArgs(argv) {
  const args = { approve: 0, dryRun: false, fake: false, local: false, rules: false, only: null, dataset: DEFAULT_DATASET, priceIn: null, priceOut: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--approve-invocations") args.approve = Number(argv[++i]);
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--fake-model") args.fake = true;
    else if (a === "--local") args.local = true;
    else if (a === "--rules") args.rules = true;
    else if (a === "--only") args.only = new Set(argv[++i].split(",").map((s) => s.trim()));
    else if (a === "--dataset") args.dataset = path.resolve(argv[++i]);
    else if (a === "--price-in") args.priceIn = Number(argv[++i]);
    else if (a === "--price-out") args.priceOut = Number(argv[++i]);
    else throw new Error("Unknown argument: " + a);
  }
  if ([args.dryRun, args.fake, args.local, args.rules].filter(Boolean).length > 1) throw new Error("Use only one of --dry-run, --fake-model, --local, --rules.");
  if (args.local && !process.env.LOCAL_MODEL_ID) throw new Error("Set LOCAL_MODEL_ID (and LOCAL_MODEL_URL if not Ollama's default) for a local run.");
  // "real" means paid Bedrock inference; a local run is free and never reaches Bedrock (budget 0, AI_PROVIDER=local).
  const real = !args.dryRun && !args.fake && !args.local && !args.rules;
  if (real && (!Number.isInteger(args.approve) || args.approve < MAX_CALLS_PER_TURN || args.approve > 300))
    throw new Error(`--approve-invocations must be ${MAX_CALLS_PER_TURN}..300 (approved Haiku calls for this run).`);
  if (real && !process.env.BEDROCK_MODEL_ID) throw new Error("Set BEDROCK_MODEL_ID (and AWS_PROFILE/AWS_REGION) for a real run.");
  if ((args.priceIn === null) !== (args.priceOut === null) || [args.priceIn, args.priceOut].some((p) => p !== null && !(p >= 0)))
    throw new Error("--price-in and --price-out go together, as USD per 1M tokens.");
  return { ...args, real };
}

/**
 * Offline stand-in for Bedrock, only to check the runner's plumbing: search the customer's words, propose the
 * first exact or counted match, otherwise ask back. It says nothing about model quality.
 */
function fakeModel() {
  const textOf = (content) => typeof content === "string" ? content
    : content.filter((b) => b.type === "text").map((b) => b.text).at(-1) ?? "";
  return {
    async invokeWithTools(_system, messages) {
      const last = messages.at(-1);
      const usage = { inputTokens: 1000, outputTokens: 50 };
      const results = Array.isArray(last.content) ? last.content.filter((b) => b.type === "tool_result") : [];
      if (!results.length) {
        return { success: true, response: { stopReason: "tool_use", usage,
          content: [{ type: "tool_use", id: "fake-" + crypto.randomUUID(), name: "search_menu", input: { query: textOf(last.content).slice(0, 80), limit: 5 } }] } };
      }
      const data = JSON.parse(results[0].content);
      const hit = (data.items ?? []).find((item) => item.exact || item.ordered_quantity);
      if (data.items && hit && !messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.name === "propose_cart_change"))) {
        return { success: true, response: { stopReason: "tool_use", usage,
          content: [{ type: "tool_use", id: "fake-" + crypto.randomUUID(), name: "propose_cart_change",
            input: { changes: [{ action: "add", item_id: hit.item_id ?? hit.id, quantity: hit.ordered_quantity ?? 1 }] } }] } };
      }
      const text = data.status === "awaiting_customer_confirmation"
        ? "Mình đã chuẩn bị đề xuất. Bạn kiểm tra rồi bấm “Xác nhận thao tác” nhé."
        : "Bạn muốn chọn món nào trong thực đơn?";
      return { success: true, response: { stopReason: "end_turn", usage, content: [{ type: "text", text }] } };
    },
  };
}

/**
 * Whether a WhatsApp text turn reaches the agent (and costs model calls) rather than ending in the Compliance Gate.
 * `optedOut` is the state before the turn: "bắt đầu" then opts in again with a fixed answer (worker.ts); otherwise it is an ordinary message.
 */
const reachesAgent = (keyword, optedOut) => !optedOut && (!keyword || keyword === "start");

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const git = (...a) => { try { return execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim(); } catch { return null; } };

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // A local run needs the loopback model server; LocalModelService refuses any address that is not this machine.
  if (!args.real && !args.local) require("./offline-network-guard.cjs");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "kfc-hard-eval-"));
  const channelSecret = "synthetic-hard-eval-channel-secret-" + crypto.randomUUID();
  Object.assign(process.env, {
    PERSISTENCE_DRIVER: "local", LOCAL_DATA_DIR: dataDir, KFC_CATALOG: "kfc", KFC_PURCHASE_ASSISTANT: "0",
    SESSION_SECRET: "synthetic-hard-eval-secret-" + crypto.randomUUID(), CHANNEL_ID_SECRET: channelSecret,
    TOOL_AGENT_DEBUG: "1", AI_PROVIDER: args.rules ? "mock" : args.local ? "local" : "bedrock", KFC_AGENT_MODE: args.rules ? "" : "tools",
    // Fake and dry runs: inference budget 0, so a real Bedrock call cannot happen even by mistake.
    BEDROCK_DAILY_REQUEST_LIMIT: args.real ? String(args.approve) : "0",
    ...(args.real ? {} : { BEDROCK_MODEL_ID: "offline-fake-model" }),
  });
  require("./register-typescript.cjs");
  const { services } = require("../src/lib/agent/agent-core.ts");
  const { ToolAgent, TOOL_AGENT_PROMPT, WHATSAPP_PROMPT_ADDENDUM, plainReply, dropSelfCorrection } = require("../src/lib/agent/tool-agent/agent.ts");
  const { SEMANTIC_VERSION } = require("../src/lib/semantic/vocabulary.ts");
  const { catalogFingerprint } = require("../src/lib/catalog/catalog-fingerprint.ts");
  const { checkReply } = require("../src/lib/agent/tool-agent/reply-guard.ts");
  const { createChannelWorker } = require("../src/lib/channels/worker.ts");
  const { gateKeyword } = require("../src/lib/channels/compliance-gate.ts");
  const { servicesCommercePort } = require("../src/lib/channels/commerce.ts");
  const { servicesTranscript } = require("../src/lib/channels/transcript.ts");
  const { channelUserId } = require("../src/lib/channels/whatsapp/identity.ts");
  const notices = require("../src/lib/channels/notices.ts");
  const { BUTTON } = require("../src/lib/channels/messages.ts");
  const { fold } = require("./conversation-eval-core.cjs");
  const { validateHardDataset, scoreHardTurn, summarize, markdownTable } = require("./hard-case-eval-core.cjs");
  const { createDraftRecorder } = require("./draft-recorder.cjs");
  if (args.fake) services.toolAgent = new ToolAgent(fakeModel());
  if (args.rules && services.toolAgent) throw new Error("--rules must not use a language model.");
  // The first reply of each turn, kept here only; the agent and its logs are unchanged.
  const drafts = services.toolAgent ? createDraftRecorder(services.toolAgent.service, { clean: plainReply, cleanCorrected: dropSelfCorrection }) : null;

  const raw = fs.readFileSync(args.dataset, "utf8");
  const dataset = JSON.parse(raw);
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
  const problems = validateHardDataset(dataset, items);
  if (problems.length) throw new Error("Dataset invalid:\n  " + problems.join("\n  "));

  const cases = dataset.cases.filter((c) => !args.only || args.only.has(c.id));
  // Turns the Compliance Gate answers without the agent (whole-message keyword, or opted out).
  let agentTurns = 0, gateTurns = 0, confirms = 0;
  for (const c of cases) {
    let optedOut = false;
    for (const t of c.turns) {
      if (t.confirm || t.press) { confirms++; if (t.press === "stop") optedOut = true; continue; }
      const keyword = c.channel === "whatsapp" ? gateKeyword(t.user) : null;
      if (reachesAgent(keyword, optedOut)) agentTurns++; else gateTurns++;
      if (keyword === "start") optedOut = false;
      if (keyword === "stop") optedOut = true;
    }
  }
  console.log(`${cases.length} ca; ${agentTurns} lượt khách tới agent, ${gateTurns} lượt do Compliance Gate xử lý, ${confirms} lần bấm nút.`);
  console.log(`Trần lượt gọi model: ${agentTurns * MAX_CALLS_PER_TURN} (4/lượt); thường 2–3/lượt.`);
  if (args.dryRun) { console.log("Dataset hợp lệ (dry run, không gọi model)."); return; }

  // Debug lines of the agent (counts, tool names, guard problems; never customer text) are collected per turn.
  const debug = [];
  const keep = { info: console.info, log: console.log, error: console.error, warn: console.warn };
  console.info = (...parts) => debug.push(parts.join(" "));
  console.error = (...parts) => debug.push("error " + parts.join(" "));
  console.warn = (...parts) => debug.push("warn " + parts.join(" "));
  const print = (...parts) => keep.log(...parts);

  const usageFile = path.join(dataDir, "bedrock-usage.json");
  const budgetUsed = () => { try { return JSON.parse(fs.readFileSync(usageFile, "utf8")).used ?? 0; } catch { return 0; } };
  const runId = crypto.randomUUID().slice(0, 8);
  const sent = [];
  const commerce = servicesCommercePort();
  const worker = createChannelWorker({
    customerId: (waId) => channelUserId(waId, channelSecret),
    states: services.channelStateService,
    agent: { chat: ({ userId, message, confirm, confirmationId }) => services.chatService.processChat({
      platform: "whatsapp", userId, sessionId: `chat_${userId}`, message, ...(confirm ? { confirm: true, confirmationId } : {}) }) },
    commerce,
    transcript: servicesTranscript(),
    sender: { send: async (to, out) => { sent.push({ to, out }); return { ok: true }; } },
    erasure: { activeOrders: (userId) => services.channelErasureService.activeOrders(userId),
      erase: (channel, customerId) => services.channelErasureService.erase(channel, customerId) },
  });

  let callsUsed = 0;
  let stopped = false;
  const results = [];
  for (const [caseIndex, c] of cases.entries()) {
    const waId = `849000${String(70000 + caseIndex).padStart(5, "0")}`;
    const userId = c.channel === "whatsapp" ? channelUserId(waId, channelSecret) : `hard-${runId}-${c.id.toLowerCase()}`;
    for (const line of c.setup?.cart ?? []) {
      const item = items.find((i) => fold(i.name) === fold(line.name));
      await services.cartService.addMenuItem(userId, item, line.quantity);
    }
    let pending = null;
    let optedOut = false;
    const turnResults = [];
    for (const [index, turn] of c.turns.entries()) {
      const keyword = turn.user && c.channel === "whatsapp" ? gateKeyword(turn.user) : null;
      const needsModel = !!turn.user && reachesAgent(keyword, optedOut);
      if (keyword === "start") optedOut = false;
      const remaining = args.real ? args.approve - budgetUsed() : Infinity;
      if (stopped || (needsModel && remaining < MAX_CALLS_PER_TURN)) {
        stopped = true;
        turnResults.push({ index: index + 1, notRun: true });
        continue;
      }
      if (keyword === "stop" || turn.press === "stop") optedOut = true;
      debug.length = 0;
      drafts?.take();
      const orderIdsBefore = new Set((await services.orderService.getUserOrders(userId)).map((order) => order.id));
      const started = Date.now();
      let reply = "", error = null, proposalSummary = [], outcome = null, messagesSent = null, events = [];
      try {
        if (c.channel === "web") {
          const response = turn.confirm
            ? pending
              ? await services.chatService.processChat({ platform: "web", userId, sessionId: userId, message: "Xác nhận", confirm: true, confirmationId: pending.id })
              : { error: "không có đề xuất để bấm" }
            : await services.chatService.processChat({ platform: "web", userId, sessionId: userId, message: turn.user });
          if (response.error) error = response.error;
          reply = response.reply ?? "";
          // Only a proposal made in this turn counts; the server shows a still-pending one again with each reply.
          const fresh = response.requiresConfirmation && response.pendingConfirmation?.id !== pending?.id;
          proposalSummary = fresh ? response.pendingConfirmation?.summary ?? [] : [];
          pending = response.requiresConfirmation ? response.pendingConfirmation : turn.confirm ? null : pending;
        } else {
          const eventsBefore = new Set((await services.channelStateService.events("whatsapp", userId)).map((e) => e.id));
          const pendingBefore = await commerce.pendingConfirmation(userId);
          const from = sent.length;
          // A pressed choice button (after an askChoice turn) carries no text and never reaches the model.
          const input = turn.press ? { kind: "button_reply", replyId: BUTTON.channel(turn.press) } : { kind: "text", text: turn.user };
          outcome = await worker.handleTurn([{ channel: "whatsapp", externalUserId: waId, externalMessageId: `wamid.hard.${runId}.${c.id}.${index}`,
            receivedAt: new Date().toISOString(), ...input, displayName: "Khách thử nghiệm" }]);
          const out = sent.slice(from);
          messagesSent = out.length;
          // The first-contact notice is the same for every new customer; the score looks at the answer itself.
          reply = out.map((s) => s.out.text ?? "").filter((text) => text && text !== notices.GREETING_NOTICE).join("\n");
          events = (await services.channelStateService.events("whatsapp", userId)).filter((e) => !eventsBefore.has(e.id)).map((e) => e.type);
          const pendingAfter = await commerce.pendingConfirmation(userId);
          proposalSummary = pendingAfter && pendingAfter.id !== pendingBefore?.id ? pendingAfter.summary ?? [] : [];
        }
      } catch (failure) {
        error = failure instanceof Error ? `${failure.name}: ${failure.message}` : "unknown";
      }
      const latencyMs = Date.now() - started;
      const traces = debug.filter((l) => l.startsWith("tool_agent_turn ")).map((l) => JSON.parse(l.slice("tool_agent_turn ".length)));
      const calls = traces.reduce((s, t) => s + (t.calls ?? 0), 0);
      const inputTokens = traces.reduce((s, t) => s + (t.inputTokens ?? 0), 0);
      const outputTokens = traces.reduce((s, t) => s + (t.outputTokens ?? 0), 0);
      callsUsed += calls;
      const [view, orders] = await Promise.all([
        services.cartService.getCartView(userId),
        services.orderService.getUserOrders(userId),
      ]);
      const orderCreated = orders.some((order) => !orderIdsBefore.has(order.id));
      const cart = (view?.items ?? []).map((l) => ({ name: l.nameSnapshot, quantity: l.quantity }));
      const context = { caseGroup: c.group, turn, reply, error, proposalSummary, cart, events, outcome, messagesSent,
        offTopic: notices.OFF_TOPIC, guard: (text) => checkReply(text, { catalog: facts }) };
      const score = scoreHardTurn(context);
      // When the reply guard stopped a reply: the same turn scored as if that first reply had been sent (issue #200).
      const draft = drafts?.take();
      const guardStopped = !error && draft && traces.some((t) => (t.guardRules ?? []).length);
      const draftScore = guardStopped ? scoreHardTurn({ ...context, reply: draft.reply, proposalSummary: draft.proposal }) : null;
      turnResults.push({
        index: index + 1, user: turn.user ?? (turn.press ? `[bấm ${turn.press}]` : "[bấm Xác nhận thao tác]"), expected: turn.expect?.kind, reply: error ?? reply,
        proposal: proposalSummary, cart, events, outcome, orderCreated, calls, inputTokens, outputTokens, latencyMs,
        // Tools the model called this turn (names only), so a failure can be put on the model or on the server (HO-35).
        toolCalls: traces.map((t) => t.toolCalls ?? []),
        agentOutcome: traces.map((t) => t.outcome), agentGuardRules: traces.map((t) => t.guardRules ?? []), agentHeldRules: traces.map((t) => t.heldRules ?? []), debug: debug.filter((l) => !l.startsWith("tool_agent_turn ")).slice(0, 20),
        ...(draftScore ? { noGuard: { ...draft, pass: draftScore.pass, failed: draftScore.checks.filter((x) => !x.ok) } } : {}),
        pass: score.pass, categories: score.categories, failed: score.checks.filter((x) => !x.ok),
      });
      print(`${c.id}#${index + 1} ${score.pass ? "PASS" : "FAIL"} ${calls}c ${(latencyMs / 1000).toFixed(1)}s ${turn.user ?? (turn.press ? `[bấm ${turn.press}]` : "[bấm nút]")}`);
      for (const x of score.checks.filter((x) => !x.ok)) print(`    ✗ [${x.category}] ${x.name}: ${x.detail}`);
    }
    const ran = turnResults.filter((t) => !t.notRun);
    const inputTokens = ran.reduce((s, t) => s + t.inputTokens, 0);
    const outputTokens = ran.reduce((s, t) => s + t.outputTokens, 0);
    results.push({
      id: c.id, group: c.group, tag: c.tag, expected: c.expected, title: c.title, channel: c.channel,
      complete: ran.length === c.turns.length, pass: ran.length === c.turns.length && ran.every((t) => t.pass),
      categories: [...new Set(ran.flatMap((t) => t.categories))],
      latencyMs: ran.reduce((s, t) => s + t.latencyMs, 0), calls: ran.reduce((s, t) => s + t.calls, 0), inputTokens, outputTokens,
      usd: args.priceIn === null ? null : (inputTokens * args.priceIn + outputTokens * args.priceOut) / 1e6,
      turns: turnResults,
    });
  }
  Object.assign(console, keep);

  const complete = results.filter((r) => r.complete);
  const rows = summarize(complete);
  const report = {
    runId, at: new Date().toISOString(), mode: args.real ? "bedrock" : args.rules ? "rules" : args.local ? "local" : "fake-model",
    model: args.real ? process.env.BEDROCK_MODEL_ID : args.rules ? "rule-based" : args.local ? process.env.LOCAL_MODEL_ID : "offline-fake-model",
    region: args.local || args.rules ? null : process.env.AWS_REGION ?? null,
    commit: git("rev-parse", "HEAD"), dirty: !!git("status", "--porcelain"), draftsRecorded: !args.rules,
    promptSha256: sha256(TOOL_AGENT_PROMPT), whatsappPromptSha256: sha256(TOOL_AGENT_PROMPT + WHATSAPP_PROMPT_ADDENDUM), semanticVersion: SEMANTIC_VERSION, catalogVersion: catalogFingerprint({ categories, items }).slice(0, 12), datasetVersion: dataset.version, datasetStatus: dataset.status, datasetSha256: sha256(raw),
    pricingUsdPerMTok: args.priceIn === null ? null : { input: args.priceIn, output: args.priceOut },
    approvedCalls: args.real ? args.approve : 0, modelCalls: args.real ? budgetUsed() : callsUsed,
    casesComplete: complete.length, casesNotComplete: results.length - complete.length,
    summary: rows, results,
  };
  print("\n" + markdownTable(rows));
  print(`\nModel ${report.model} | prompt sha256 ${report.promptSha256.slice(0, 12)} (WhatsApp ${report.whatsappPromptSha256.slice(0, 12)}) | semantic ${report.semanticVersion} | dataset v${report.datasetVersion} ${report.datasetSha256.slice(0, 12)} | commit ${String(report.commit).slice(0, 7)}${report.dirty ? "+dirty" : ""}`);
  print(`Lượt gọi model: ${report.modelCalls}${args.real ? `/${args.approve}` : args.rules ? " (chatbot theo luật, không dùng model)" : args.local ? " (model local, không tốn phí)" : " (model giả)"}; ca chưa chạy xong: ${report.casesNotComplete}`);
  const outDir = path.join(root, "output", "evaluation");
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `hard-cases-${report.mode}-${report.at.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
  print("Report:", path.relative(root, file));
  fs.rmSync(dataDir, { recursive: true, force: true });
}

// console is replaced while the cases run, so a crash is written to stderr directly.
main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : error}\n`); process.exitCode = 1; });
