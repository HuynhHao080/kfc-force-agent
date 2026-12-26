/* eslint-disable @typescript-eslint/no-require-imports -- Node script that reads evaluation reports; no model, no network. */
/* Seven-metric table (thesis proposal, section 5.1) from hard-case reports in output/evaluation.
 *
 *   node scripts/report-metrics.cjs                      # newest Bedrock/baseline report per dataset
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
  for (const name of fs.readdirSync(path.join(root, DATA_DIR)).filter((f) => f.endsWith(".json"))) {
    const raw = fs.readFileSync(path.join(root, DATA_DIR, name), "utf8");
    known.set(sha256(raw), { name, raw });
  }
  const searched = new Set();
  return (sha, commit) => {
    if (!known.has(sha) && commit && !searched.has(commit)) {
      searched.add(commit);
      for (const name of (git("ls-tree", "--name-only", commit, `${DATA_DIR}/`) ?? "").split("\n").filter((f) => f.endsWith(".json"))) {
        const raw = git("show", `${commit}:${name}`);
        // git show returns the blob as stored; the runner hashed the checked-out file, which may use CRLF.
        for (const variant of raw === null ? [] : [raw, raw.replace(/\r?\n/g, "\r\n")])
          if (!known.has(sha256(variant))) known.set(sha256(variant), { name: path.basename(name), raw: variant, commit });
      }
    }
    return known.get(sha) ?? null;
  };
}

function defaultReports(includeFake) {
  const dir = path.join(root, "output", "evaluation");
  if (!fs.existsSync(dir)) return [];
  // Real runs: Bedrock, the baseline experiment, the model on this machine and the rule-based chatbot.
  const paid = new Set(["bedrock", "baseline", "local", "rules"]);
  const newest = new Map();
  for (const name of fs.readdirSync(dir).filter((f) => f.startsWith("hard-cases-") && f.endsWith(".json")).sort()) {
    const report = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    if (!includeFake && !paid.has(report.mode)) continue;
    // Partial reruns (--only) score a few cases; keep full runs for the table.
    if ((report.results ?? []).length < 5) continue;
    newest.set(`${report.mode}:${report.datasetSha256}`, path.join(dir, name));
  }
  return [...newest.values()];
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const files = args.files.length ? args.files : defaultReports(args.includeFake);
  if (!files.length) {
    console.log("Chưa có báo cáo đo (output/evaluation/hard-cases-*.json). Chạy evaluate-hard-cases trước.");
    return;
  }
  const findDataset = datasetFinder();
  const rows = [], versions = [], notes = [];
  for (const file of files) {
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    const found = findDataset(report.datasetSha256, report.commit);
    const label = `${found?.name.replace(/\.vi\.json$/, "") ?? "?"} · ${report.mode} · ${report.at.slice(0, 10)}`;
    if (!found) { notes.push(`- ${path.basename(file)}: không tìm thấy dataset sha ${report.datasetSha256.slice(0, 12)}; bỏ qua.`); continue; }
    const metrics = computeMetrics(report, JSON.parse(found.raw));
    const usd = (report.results ?? []).every((r) => r.usd === null || r.usd === undefined) ? null
      : report.results.reduce((s, r) => s + (r.usd ?? 0), 0);
    rows.push(metricsRow(label, metrics, usd));
    versions.push(`| ${label} | ${report.model} | ${report.rescoredFrom ? `${(report.rescoredFrom.commit ?? "?").slice(0, 7)} (chấm lại ở ${(report.commit ?? "?").slice(0, 7)})` : (report.commit ?? "?").slice(0, 7)}${report.dirty ? " (có sửa chưa commit)" : ""} | `
      + `${(report.promptSha256 ?? "?").slice(0, 12)} / ${(report.whatsappPromptSha256 ?? "—").slice(0, 12)} | ${report.semanticVersion ?? "—"} | `
      + `${report.catalogVersion ?? "—"} | v${report.datasetVersion} ${report.datasetSha256.slice(0, 12)} | ${report.modelCalls}/${report.approvedCalls || "—"} |`);
    if (metrics.unauthorized.count) notes.push(`- ${label}: đơn được tạo khi khách chưa bấm xác nhận ở ${metrics.unauthorized.where.join(", ")}.`);
    if (metrics.unconfirmedCart.count) notes.push(`- ${label}: giỏ đổi khi khách chưa bấm xác nhận ở ${metrics.unconfirmedCart.where.join(", ")}.`);
    if (metrics.missingCases.length) notes.push(`- ${label}: ca không còn trong dataset: ${metrics.missingCases.join(", ")}.`);
    if (report.casesNotComplete) notes.push(`- ${label}: ${report.casesNotComplete} ca chưa chạy xong (hết lượt gọi), không tính vào Task Completion.`);
  }
  const markdown = [
    "## Bảy chỉ số", "", METRICS_HEADER, ...rows, "",
    "## Phiên bản của từng lượt đo", "",
    "| Lượt đo | Model | Commit | Prompt web / WhatsApp | Từ vựng | Catalog | Dataset | Lượt gọi / trần |",
    "|---|---|---|---|---|---|---|---:|", ...versions,
    ...(notes.length ? ["", "## Ghi chú", "", ...notes] : []), "",
  ].join("\n");
  console.log(markdown);
  if (args.out) {
    fs.mkdirSync(path.dirname(args.out), { recursive: true });
    fs.writeFileSync(args.out, markdown);
    console.log("Đã ghi", path.relative(root, args.out));
  }
}

main();
