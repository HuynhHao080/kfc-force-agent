import { SessionService } from "@/lib/services/session-service";
import { Message, Session } from "@/lib/types/session";
import { agentCore, persistConversation, services } from "@/lib/agent/agent-core";
import { chatProducts, resultProductIds } from "@/lib/agent/chat-products";
import { executionSteps } from "@/lib/agent/execution-steps";
import { ChatRequest, ChatResponse } from "@/lib/types/domain";

export class ChatService {
  constructor(private sessionService: SessionService) {}

  async processChat(request: ChatRequest): Promise<ChatResponse> {
    // 1. Find or create the customer's active session
    let session = await this.sessionService.getActiveSession(request.userId);
    if (!session) {
      const platform: Session["platform"] =
        request.platform === "mobile" || request.platform === "whatsapp" || request.platform === "telegram" ? request.platform : "web";
      session = {
        id: `session_${Date.now()}_${request.userId}`,
        userId: request.userId,
        platform,
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await this.sessionService.createSession(session);
    }

    // 2. Persist the user message
    const userMessage: Message = {
      id: `msg_${crypto.randomUUID()}_user`,
      sessionId: session.id,
      role: "user",
      content: request.message,
      createdAt: new Date().toISOString(),
    };
    await this.sessionService.appendMessage(userMessage);

    // 3. Run the agent (LLM -> policy -> tools); it never mutates state itself
    //    beyond the deterministic tools it is explicitly allowed to call.
    const agentResult = await agentCore({
      platform: request.platform,
      userId: request.userId,
      sessionId: session.id,
      message: request.message,
      confirm: request.confirm === true,
      confirmationId: request.confirmationId,
      selectedProduct: request.selectedProduct,
    });

    // 4. Persist the assistant message
    const products = chatProducts(agentResult.productIds?.length ? agentResult.productIds : resultProductIds(agentResult.execution), await services.menuService.getAvailableMenuItems());
    const assistantMessage: Message = {
      id: `msg_${crypto.randomUUID()}_assistant`,
      sessionId: session.id,
      role: "assistant",
      content: agentResult.reply,
      failureCode: agentResult.failureCode,
      steps: executionSteps(agentResult.execution),
      plan: agentResult.plan,
      productIds: products.map(product => product.id),
      createdAt: new Date().toISOString(),
    };
    await this.sessionService.appendMessage(assistantMessage);

    // 5. Persist conversation turns for the next request's context
    await persistConversation(session.id, [
      { role: "user", content: request.message },
      { role: "assistant", content: agentResult.reply },
    ]);

    // 6. Return the structured response
    return {
      products,
      plan: agentResult.plan,
      failureCode: agentResult.failureCode,
      reply: agentResult.reply,
      sessionId: agentResult.sessionId,
      actions: agentResult.actions,
      requiresConfirmation: agentResult.requiresConfirmation,
      pendingConfirmation: agentResult.pendingConfirmation ?? null,
      execution: agentResult.execution,
      ai: agentResult.ai,
      ...(agentResult.declined ? { declined: agentResult.declined } : {}),
      ...(agentResult.unresolved ? { unresolved: true } : {}),
      ...(agentResult.channelRequest ? { channelRequest: agentResult.channelRequest } : {}),
    };
  }
}
