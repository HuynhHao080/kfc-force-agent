/* Keeps the first reply the model wrote in a turn, before the reply guard could send it back (issue #200).
 *
 * Used by the evaluation runner only: it wraps the model service of the throwaway evaluation process, so the
 * application code is unchanged and nothing is added to the application's logs. The wrapper reads the messages the
 * agent sends and the model's answer; it changes neither.
 */
const MAX_CALLS = 4;

/** The proposal the customer would see now: the last propose_cart_change that ran in this turn. */
function proposalIn(messages) {
  const names = new Map();
  let proposal = [], corrected = false;
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const block of message.content) {
      if (block.type === "tool_use") names.set(block.id, block.name);
      if (block.type !== "tool_result") continue;
      let data = {};
      try { data = JSON.parse(block.content); } catch { /* not a JSON result: nothing to read */ }
      if (block.is_error || data.status === "blocked") corrected = true;
      // An invalid call is answered with an error and leaves the earlier proposal as it was.
      if (names.get(block.tool_use_id) !== "propose_cart_change" || block.is_error) continue;
      proposal = data.status === "awaiting_customer_confirmation" ? data.summary ?? [] : [];
    }
  }
  return { proposal, corrected };
}

/**
 * Wraps `service.invokeWithTools`. `clean` and `cleanCorrected` are the agent's own text steps (plainReply,
 * dropSelfCorrection), which run whether or not the guard does.
 */
function createDraftRecorder(service, { clean = (text) => text, cleanCorrected = (text) => text } = {}) {
  let calls = 0, nudged = false, draft = null;
  const invoke = service.invokeWithTools.bind(service);
  service.invokeWithTools = async (prompt, messages, tools) => {
    calls++;
    const { proposal, corrected } = proposalIn(messages);
    const result = await invoke(prompt, messages, tools);
    if (draft || !result.success) return result;
    const content = result.response.content;
    if (content.some((block) => block.type === "tool_use")) return result;
    const text = clean(content.filter((block) => block.type === "text").map((block) => String(block.text ?? "")).join("\n").trim());
    const reply = corrected ? cleanCorrected(text) : text;
    // The agent asks once for the missing words before any check, so the first empty reply is not a draft.
    if (!reply && !nudged && calls < MAX_CALLS) { nudged = true; return result; }
    draft = { reply, proposal, calls };
    return result;
  };
  return {
    /** The draft of the turn that just ended (null when the model never wrote one); the next turn starts afresh. */
    take() {
      const taken = draft;
      calls = 0; nudged = false; draft = null;
      return taken;
    },
  };
}

module.exports = { createDraftRecorder };
