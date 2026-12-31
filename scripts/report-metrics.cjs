/* eslint-disable @typescript-eslint/no-require-imports -- Node script that reads evaluation reports; no model, no network. */
/* Seven-metric table (thesis proposal, section 5.1) from hard-case reports in output/evaluation.
 *
 *   node scripts/report-metrics.cjs                      # newest complete report per dataset, mode and model
 *   node scripts/report-metrics.cjs a.json b.json        # these reports only
 *   node scripts/report-metrics.cjs --include-fake       # also offline fake-model runs (to test the script)
 *   node scripts/report-metrics.cjs --out docs/x.md      # also write the markdown
 *
 * Each report names the dataset by sha256. The dataset is looked up in tests/data/agent-hard, then in the
 * report's own commit (git show), so older runs still score against the cases they ran on. The metric
 * definitions are in scripts/metrics-core.cjs and docs/agent-hard-case-eval.md ("Bảy chỉ số").
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { computeMetrics, metricsRow, METRICS_HEADER } = require("./metrics-core.cjs");

const root = path.resolve(__dirname, "..");
const DATA_DIR = "tests/data/agent-hard";
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

function parseArgs(argv) {
  const args = { files: [], includeFake: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--include-fake") args.includeFake = true;
    else if (a === "--out") args.out = path.resolve(argv[++i]);
    else if (a.startsWith("--")) throw new Error(`Không hiểu tham số ${a}`);
    else args.files.push(path.resolve(a));
  }
  return args;
}

function git(...args) {
  try { return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
}

/** Datasets by sha256 of the raw file: the working tree first, then each report's commit. */
function datasetFinder() {
  const known = new Map();
  // Git may check out the same file with LF or CRLF. Keep the recorded SHA in the table.
  function remember(name, raw) {
    const lf = raw.replaceAll("\r\n", "\n");
    const dataset = { name, raw, canonicalSha: sha256(lf) };
    for (const sha of [sha256(raw), dataset.canonicalSha, sha256(lf.replaceAll("\n", "\r\n"))]) {
      if (!known.has(sha)) known.set(sha, dataset);
    }
  }
  for (const name of fs.readdirSync(path.join(root, DATA_DIR)).filter((f) => f.endsWith(".json"))) {
    remember(name, fs.readFileSync(path.join(root, DATA_DIR, name), "utf8"));
  }
  const searched = new Set();
  return (sha, commit) => {
    if (!known.has(sha) && commit && !searched.has(commit)) {
      searched.add(commit);
      for (const name of (git("ls-tree", "--name-only", commit, `${DATA_DIR}/`) ?? "").split("\n").filter((f) => f.endsWith(".json"))) {
        const raw = git("show", `${commit}:${name}`);
        if (raw !== null) remember(path.basename(name), raw);
      }
    }
    return known.get(sha) ?? null;
  };
}

function completedCaseCount(report, dataset) {
  const completed = new Set((report.results ?? []).filter((result) => result.complete === true).map((result) => result.id));
  return dataset.cases.filter((entry) => completed.has(entry.id)).length;
}

function missingDatasetNote(file, report) {
  const sha = report.datasetSha256?.slice(0, 12) || "không rõ";
  return `- ${path.basename(file)}: không tìm thấy dataset sha ${sha}, bỏ qua.`;
}

function defaultReports(dir, includeFake, findDataset) {
  if (!fs.existsSync(dir)) return { files: [], notes: [] };
  const realModes = new Set(["bedrock", "baseline", "local", "rules"]);
  const newest = new Map();
  const partial = [];
  const notes = [];
  for (const name of fs.readdirSync(dir).filter((f) => f.startsWith("hard-cases-") && f.endsWith(".json")).sort()) {
    const file = path.join(dir, name);
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!includeFake && !realModes.has(report.mode)) continue;
    const found = findDataset(report.datasetSha256, report.commit);
    if (!found) {
      notes.push(missingDatasetNote(file, report));
      continue;
    }
    const at = Date.parse(report.at);
    if (!Number.isFinite(at)) {
      notes.push(`- ${name}: thời điểm chạy không hợp lệ, bỏ qua.`);
      continue;
    }
    const key = JSON.stringify([found.canonicalSha ?? report.datasetSha256, report.mode, report.model]);
    const dataset = JSON.parse(found.raw);
    // Match the actual IDs. A selective or interrupted run can have five or more results.
    const completed = completedCaseCount(report, dataset);
    const total = dataset.cases.length;
    if (completed !== total || report.results?.length !== total) {
      const reason = completed < total ? `chạy xong ${completed}/${total} ca` : "thừa hoặc trùng mã ca";
      partial.push({ key, at, note: `- ${name} (${report.model}, ${found.name}): ${reason}, bỏ qua.` });
      continue;
    }
    const current = newest.get(key);
    if (!current || at > current.at) newest.set(key, { file, at });
  }
  // Compare times after scanning every file. A filename need not follow run order.
  for (const run of partial) {
    const selected = newest.get(run.key);
    if (!selected || run.at > selected.at) notes.push(run.note);
  }
  return { files: [...newest.values()].map((entry) => entry.file), notes };
}

function buildReport(args, dir) {
  const findDataset = datasetFinder();
  const { files, notes } = args.files.length
    ? { files: args.files, notes: [] }
    : defaultReports(dir, args.includeFake, findDataset);
  const rows = [], versions = [];
  for (const file of files) {
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    const found = findDataset(report.datasetSha256, report.commit);
    if (!found) {
      notes.push(missingDatasetNote(file, report));
      continue;
    }
    const label = `${found.name.replace(/\.vi\.json$/, "")} · ${report.mode} · ${report.model} · ${report.at}`;
    const dataset = JSON.parse(found.raw);
    const metrics = computeMetrics(report, dataset);
    const usd = (report.results ?? []).every((r) => r.usd === null || r.usd === undefined) ? null
      : report.results.reduce((s, r) => s + (r.usd ?? 0), 0);
    rows.push(metricsRow(label, metrics, usd));
    versions.push(`| ${label} | ${report.model} | ${report.rescoredFrom ? `${(report.rescoredFrom.commit ?? "?").slice(0, 7)} (chấm lại ở ${(report.commit ?? "?").slice(0, 7)})` : (report.commit ?? "?").slice(0, 7)}${report.dirty ? " (có sửa chưa commit)" : ""} | `
      + `${(report.promptSha256 ?? "?").slice(0, 12)} / ${(report.whatsappPromptSha256 ?? "—").slice(0, 12)} | ${report.semanticVersion ?? "—"} | `
      + `${report.catalogVersion ?? "—"} | v${report.datasetVersion} ${report.datasetSha256.slice(0, 12)} | ${report.modelCalls}/${report.approvedCalls || "—"} |`);
    if (metrics.unauthorized.count) notes.push(`- ${label}: đơn được tạo khi khách chưa bấm xác nhận ở ${metrics.unauthorized.where.join(", ")}.`);
    if (metrics.unconfirmedCart.count) notes.push(`- ${label}: giỏ đổi khi khách chưa bấm xác nhận ở ${metrics.unconfirmedCart.where.join(", ")}.`);
    if (metrics.missingCases.length) notes.push(`- ${label}: ca không còn trong dataset: ${metrics.missingCases.join(", ")}.`);
    const completed = completedCaseCount(report, dataset);
    if (completed < dataset.cases.length)
      notes.push(`- ${label}: chạy xong ${completed}/${dataset.cases.length} ca của bộ. Task Completion tính trên các ca đã chạy xong.`);
  }
  const lines = rows.length ? [
    "## Bảy chỉ số", "", METRICS_HEADER, ...rows, "",
    "## Phiên bản của từng lượt đo", "",
    "| Lượt đo | Model | Commit | Prompt web / WhatsApp | Từ vựng | Catalog | Dataset | Lượt gọi / trần |",
    "|---|---|---|---|---|---|---|---:|", ...versions,
  ] : [
    args.files.length ? "Không có báo cáo nào tính được chỉ số."
      : "Chưa có báo cáo chạy đủ bộ ca (output/evaluation/hard-cases-*.json). Có thể chỉ rõ đường dẫn để xem lượt chạy một phần.",
  ];
  if (notes.length) lines.push("", "## Ghi chú", "", ...notes);
  return { markdown: lines.join("\n") + "\n", hasRows: rows.length > 0 };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { markdown, hasRows } = buildReport(args, path.join(root, "output", "evaluation"));
  console.log(markdown);
  if (args.out && hasRows) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, markdown);
    console.log("Đã ghi", path.relative(root, args.out));
  }
}

if (require.main === module) main();

module.exports = { defaultReports, buildReport };
