/* eslint-disable @typescript-eslint/no-require-imports -- Offline tests for the Telegram channel adapter: synthetic Bot API updates, fake Bot API, no network. */
require("./offline-network-guard.cjs");
require("./register-typescript.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");

const bytes = (value) => new Uint8Array(Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8"));
/** Test queue: records what was enqueued. */
const recorder = () => { const seen = []; return { seen, enqueue: async (messages) => { seen.push(...messages); } }; };
/** Captures console output so tests can assert what logs contain. */
async function captureLogs(run) {
  const lines = [], saved = { error: console.error, info: console.info, log: console.log, warn: console.warn };
  for (const name of Object.keys(saved)) console[name] = (...args) => lines.push(args.join(" "));
  try { await run(); } finally { Object.assign(console, saved); }
  return lines.join("\n");
}

test("01 channel ids: prefix decides the channel", () => {
  const { channelOfCustomerId, isChatAppChannel, CHANNEL_CUSTOMER_ID } = require("../src/lib/channels/channel-ids.ts");
  assert.equal(channelOfCustomerId("wa_" + "a".repeat(32)), "whatsapp");
  assert.equal(channelOfCustomerId("tg_" + "b".repeat(32)), "telegram");
  assert.equal(channelOfCustomerId("web-user"), null);
  assert.equal(CHANNEL_CUSTOMER_ID.test("tg_" + "0".repeat(32)), true);
  assert.equal(CHANNEL_CUSTOMER_ID.test("tg_" + "0".repeat(31)), false);
  assert.equal(isChatAppChannel("telegram"), true);
  assert.equal(isChatAppChannel("web"), false);
  assert.equal(isChatAppChannel(undefined), false);
});
