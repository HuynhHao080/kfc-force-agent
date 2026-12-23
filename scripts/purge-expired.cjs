/* eslint-disable @typescript-eslint/no-require-imports -- Retention job (C-DP-5, docs/compliance.md): erase WhatsApp and Telegram conversations older than 90 days. */
// Usage: npm run channel:purge            (dry run: counts only, writes nothing)
//        npm run channel:purge -- --apply (erases; with PERSISTENCE_DRIVER=dynamodb this writes to AWS and needs approval)
// With local JSON the web process holds the data in memory: do not --apply while it runs (two writers). The EC2 stack
// runs the same purge inside that process instead (src/lib/privacy/retention-schedule.ts, CHANNEL_PURGE_AUTO=1).
const path = require("node:path");
require("@next/env").loadEnvConfig(path.resolve(__dirname, ".."));
require("./register-typescript.cjs");

const apply = process.argv.includes("--apply");
(async () => {
  const { services } = require("../src/lib/agent/agent-core.ts");
  const result = await services.channelErasureService.purgeExpiredChats(undefined, { dryRun: !apply });
  // Counts only: no customer id, phone number or message text.
  console.log(JSON.stringify({ driver: process.env.PERSISTENCE_DRIVER ?? "local", ...result }));
  if (!apply && result.erased) console.log("Dry run: rerun with --apply to erase.");
})().catch((error) => {
  console.error("purge_failed", error instanceof Error ? error.name : "unknown");
  process.exitCode = 1;
});
