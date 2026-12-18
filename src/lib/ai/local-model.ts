import type {
  BedrockError, BedrockResponse, ModelContentBlock, ToolDefinition, ToolMessage, ToolTurnResponse,
} from "@/lib/aws/bedrock";
import type { ConversationTurn } from "@/lib/types/agent";

/**
 * Model chạy trên máy (Ollama, LM Studio, llama.cpp server…) qua API tương thích OpenAI `POST /chat/completions`.
 * Dùng để thử và đo agent mà không tốn tiền Bedrock, chọn bằng `AI_PROVIDER=local`.
 *
 * - Chỉ nhận địa chỉ localhost (127.0.0.1, localhost, [::1]): hội thoại không rời khỏi máy.
 * - Cùng hình dạng với BedrockService (`generateResponse`, `invokeWithTools`), nên ToolAgent và phần còn lại
 *   của agent không đổi: model chỉ đề xuất, server vẫn kiểm tra và khách vẫn phải xác nhận.
 * - Lỗi (cấu hình sai, server tắt, hết giờ, trả lời sai dạng) trả về lỗi có kiểm soát, không chuyển sang mock.
 * - Không trừ ngân sách Bedrock: chạy trên máy không tốn tiền.
 */
export interface LocalModelConfig {
  baseUrl: string;
  modelId: string;
  maxTokens: number;
  temperature: number;
  timeoutMs: number;
}

type Environment = Record<string, string | undefined>;

export const LOCAL_MODEL_DEFAULT_URL = "http://127.0.0.1:11434/v1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const numberOr = (value: string | undefined, fallback: number) => {
  if (value === undefined || !value.trim()) return fallback;
  return Number(value);
};

export function resolveLocalModelConfig(env: Environment = process.env): LocalModelConfig {
  return {
    baseUrl: (env.LOCAL_MODEL_URL || LOCAL_MODEL_DEFAULT_URL).trim().replace(/\/+$/, ""),
    modelId: (env.LOCAL_MODEL_ID ?? "").trim(),
    maxTokens: numberOr(env.LOCAL_MODEL_MAX_TOKENS, 1024),
    temperature: numberOr(env.LOCAL_MODEL_TEMPERATURE, 0.1),
    timeoutMs: numberOr(env.LOCAL_MODEL_TIMEOUT_MS, 60000),
  };
}

/** null khi cấu hình dùng được; nếu không, câu mô tả lỗi (không chứa dữ liệu khách). */
export function localModelConfigIssue(config: LocalModelConfig): string | null {
  if (!config.modelId) return "LOCAL_MODEL_ID must be set for the local provider (for example qwen2.5:3b).";
  let url: URL;
  try {
    url = new URL(config.baseUrl);
  } catch {
    return "LOCAL_MODEL_URL must be a valid URL.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return "LOCAL_MODEL_URL must use http or https.";
  if (!LOCAL_HOSTS.has(url.hostname)) return "LOCAL_MODEL_URL must point to this machine (localhost, 127.0.0.1 or [::1]).";
  if (url.username || url.password) return "LOCAL_MODEL_URL must not contain credentials.";
  if (!Number.isInteger(config.maxTokens) || config.maxTokens < 1 || config.maxTokens > 2048)
    return "LOCAL_MODEL_MAX_TOKENS must be an integer from 1 to 2048.";
  if (!Number.isFinite(config.temperature) || config.temperature < 0 || config.temperature > 1)
    return "LOCAL_MODEL_TEMPERATURE must be from 0 to 1.";
  if (!Number.isInteger(config.timeoutMs) || config.timeoutMs < 1000 || config.timeoutMs > 300000)
    return "LOCAL_MODEL_TIMEOUT_MS must be an integer from 1000 to 300000.";
  return null;
}

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

const blockText = (content: unknown): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part) => (part && typeof part === "object" && "text" in part ? String(part.text) : "")).join("")
      : JSON.stringify(content ?? "");

/** Tin nhắn dạng Anthropic (tool_use / tool_result) sang dạng chat completions. */
export function toChatMessages(systemPrompt: string, messages: ToolMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: "system", content: systemPrompt }];
  for (const message of messages) {
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: message.content });
      continue;
    }
    const blocks = message.content as Record<string, unknown>[];
    if (message.role === "assistant") {
      const text = blocks.filter((block) => block.type === "text").map((block) => String(block.text ?? "")).join("\n");
      const calls = blocks.filter((block) => block.type === "tool_use").map((block) => ({
        id: String(block.id), type: "function" as const,
        function: { name: String(block.name), arguments: JSON.stringify(block.input ?? {}) },
      }));
      out.push({ role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    // A user turn: tool results first (they answer the previous assistant turn), then any text.
    for (const block of blocks.filter((b) => b.type === "tool_result"))
      out.push({ role: "tool", tool_call_id: String(block.tool_use_id), content: blockText(block.content) });
    const text = blocks.filter((block) => block.type === "text").map((block) => String(block.text ?? "")).join("\n");
    if (text) out.push({ role: "user", content: text });
  }
  return out;
}

const chatReplySchemaCheck = (value: unknown): value is {
  choices: { message: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
} => {
  const choices = (value as { choices?: unknown })?.choices;
  return Array.isArray(choices) && choices.length > 0 && typeof (choices[0] as { message?: unknown }).message === "object";
};

/** Lời gọi tool của model: tham số không phải JSON object thì thành {} để schema của tool báo lỗi cho model. */
function parseArguments(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== "string") return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class LocalModelService {
  private counter = 0;

  constructor(
    private readonly config: LocalModelConfig = resolveLocalModelConfig(),
    private readonly fetchImpl: Fetch = (url, init) => fetch(url, init),
  ) {}

  get modelId() {
    return this.config.modelId;
  }

  private async complete(body: Record<string, unknown>, timeoutMs?: number) {
    const issue = localModelConfigIssue(this.config);
    if (issue) return { ok: false as const, error: { type: "validation_error" as const, message: issue } };
    try {
      const response = await this.fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: this.config.modelId, max_tokens: this.config.maxTokens, temperature: this.config.temperature, stream: false, ...body }),
        signal: AbortSignal.timeout(Math.min(timeoutMs ?? this.config.timeoutMs, this.config.timeoutMs)),
      });
      if (!response.ok)
        return { ok: false as const, error: { type: "bedrock_error" as const, message: `Local model server answered HTTP ${response.status}.` } };
      const data = await response.json();
      if (!chatReplySchemaCheck(data))
        return { ok: false as const, error: { type: "model_error" as const, message: "Local model returned an invalid response." } };
      return { ok: true as const, data };
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      return { ok: false as const, error: { type: "bedrock_error" as const, message: timedOut ? "Local model timed out." : "Local model server is not reachable." } };
    }
  }

  /** Cùng hợp đồng với BedrockService.generateResponse: một lượt văn bản, không tool. */
  async generateResponse(
    systemPrompt: string,
    userPrompt: string,
    conversationHistory: ConversationTurn[] = [],
    options?: { timeoutMs?: number },
  ): Promise<{ success: true; response: BedrockResponse } | { success: false; error: BedrockError }> {
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      // Same rule as BedrockService: earlier "system" turns and empty turns are not sent.
      ...conversationHistory
        .filter((turn) => turn.role !== "system" && turn.content.trim())
        .map((turn) => ({ role: turn.role === "assistant" ? "assistant" as const : "user" as const, content: turn.content })),
      { role: "user", content: userPrompt },
    ];
    const result = await this.complete({ messages }, options?.timeoutMs);
    if (!result.ok) return { success: false, error: result.error };
    const choice = result.data.choices[0];
    return {
      success: true,
      response: {
        modelId: this.config.modelId,
        content: choice.message.content ?? "",
        role: "assistant",
        usage: { inputTokens: result.data.usage?.prompt_tokens, outputTokens: result.data.usage?.completion_tokens },
      },
    };
  }

  /** Cùng hợp đồng với BedrockService.invokeWithTools: trả về khối text / tool_use như Anthropic. */
  async invokeWithTools(
    systemPrompt: string,
    messages: ToolMessage[],
    tools: ToolDefinition[],
  ): Promise<{ success: true; response: ToolTurnResponse } | { success: false; error: BedrockError }> {
    const result = await this.complete({
      messages: toChatMessages(systemPrompt, messages),
      ...(tools.length ? { tools: tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.input_schema } })) } : {}),
    });
    if (!result.ok) return { success: false, error: result.error };
    const choice = result.data.choices[0];
    const content: ModelContentBlock[] = [];
    const text = (choice.message.content ?? "").trim();
    if (text) content.push({ type: "text", text });
    for (const call of choice.message.tool_calls ?? []) {
      if (!call.function?.name) continue;
      content.push({ type: "tool_use", id: call.id || `local-${++this.counter}`, name: call.function.name, input: parseArguments(call.function.arguments) });
    }
    if (!content.length)
      return { success: false, error: { type: "model_error", message: "Local model returned neither text nor a tool call." } };
    const usesTool = content.some((block) => block.type === "tool_use");
    return {
      success: true,
      response: {
        content,
        stopReason: usesTool ? "tool_use" : choice.finish_reason === "length" ? "max_tokens" : "end_turn",
        usage: { inputTokens: result.data.usage?.prompt_tokens, outputTokens: result.data.usage?.completion_tokens },
      },
    };
  }
}
