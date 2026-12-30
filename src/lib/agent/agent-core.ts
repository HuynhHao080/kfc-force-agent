import {
  activeConfirmation,
  CONFIRMATION_TTL_MS,
  type PendingConfirmation,
} from "./confirmation";
import { createHash, randomUUID } from "node:crypto";
import { ITEM_COUNT_WORDS, LATER_COUNT_WORDS, SEMANTIC_VERSION, sizedNamePhrases, spellSizeLetter, UNIT_WORDS } from "@/lib/semantic/vocabulary";
import { catalogFingerprint } from "@/lib/catalog/catalog-fingerprint";
import { FeedbackService } from "@/lib/services/feedback-service";
import { AdminService } from "@/lib/services/admin-service";
import { AccountService } from "@/lib/services/account-service";
import { AddressService } from "@/lib/services/address-service";
import { FavoritesService } from "@/lib/services/favorites-service";
import { ShopService } from "@/lib/services/shop-service";
import { StoreService } from "@/lib/services/store-service";
import { CheckoutService } from "@/lib/services/checkout-service";
import { PromotionService } from "@/lib/services/promotion-service";
import { ReorderService } from "@/lib/services/reorder-service";
import { ChatService } from "@/lib/services/chat-service";
import { SessionService } from "@/lib/services/session-service";
import { UserService } from "@/lib/services/user-service";
import { normalizeVietnamese, MenuService } from "@/lib/services/menu-service";
import { CartDomainError, CartService, type CartView } from "@/lib/services/cart-service";
import { OrderService } from "@/lib/services/order-service";
import { createRepositories } from "@/lib/db/repositories/repositories";
import { emptyMenuResult, MenuTool } from "@/lib/agent/tools/menu-tool";
import { CartTool } from "@/lib/agent/tools/cart-tool";
import { BedrockService } from "@/lib/aws/bedrock";
import { LocalModelService } from "@/lib/ai/local-model";
import {
  validateAgentResponse,
  AgentResponse,
  AgentRequest,
  ActionExecutionResult,
  ActionType,
  ConversationTurn,
  ProposedAction,
  ProposedActionSchema,
} from "@/lib/types/agent";
import { MockLLMProvider } from "@/lib/agent/providers/mock-llm-provider";
import { prepareMockMessage } from "@/lib/agent/providers/mock-message";
import { asksAboutPromotions, promotionCodeMention } from "@/lib/promotions/promotion-mention";
import { promotionListText } from "@/lib/promotions/promotion-list";
import { DomainError } from "@/lib/domain-error";
import { BedrockLLMProvider } from "@/lib/agent/providers/bedrock-llm-provider";
import {
  LLMProvider,
  type LLMResult,
  type LLMError,
} from "@/lib/agent/providers/llm-provider";
import { ToolExecutionContext, ToolResult } from "@/lib/agent/tools/agent-tool";
import { toolRegistry } from "@/lib/agent/tools/tool-registry";
import { cartLimitReason, getToolMapping, LARGE_QUANTITY_FROM, largeQuantityNote, MAX_ACTION_QUANTITY, PolicyEngine, QUANTITY_LIMIT_REASON } from "@/lib/policy/policy-engine";
import { isTypedAssent } from "@/lib/agent/typed-assent";
import { systemPrompt } from "@/lib/agent/prompts/system-prompt";
import { catalogContext } from "./catalog-context";
import { resolveMenuMention } from "./understanding/menu-resolver";
import { groundedReply } from "./understanding/grounded-reply";
import { accentMismatches, conceptNotes, describedMenuItems, nearMenuItems, partySize, rankMenuCandidates, servesGroup } from "./understanding/menu-resolver";
import { explicitTotalBudget, planCartDecrease, ToolAgent, unresolvedOutcome, type ToolAgentTrace } from "./tool-agent/agent";
import { isChatAppChannel, type ChatAppChannel } from "@/lib/channels/channel-ids";
import { cancelOrderRequest, ORDER_CANCEL_TOO_LATE, ORDER_CANCELLED_REPLY, planOrderCancel, readPendingOrderCancel } from "./order-cancel";
import { officialKfcSources } from "@/lib/catalog/official-sources";
import { foldChanges, walkChanges } from "./tool-agent/cart-changes";
import { partOfNamedItem, resolveBySaidVariant, resolveItemId, similarItems, variantMismatch } from "./tool-agent/item-ids";
import type { CartChange, ToolAgentDeps } from "./tool-agent/tools";
import { alternativesFor, soldOutNotice, unavailableItems } from "@/lib/sold-out";
import type { MenuItem } from "@/lib/types/menu";
import { officialAnswer } from "./official-answer";
import { chatProducts } from "./chat-products";
import { productFollowup } from "./product-followup";
import { runPlanningLoop } from "./planning-loop";
import { startAgentRun, updateAgentRun } from "./run-status";
import { serverStep, type AgentTurnStep, type MonitorRule } from "./turn-steps";
import { recordAgentTurn, type TurnTech } from "./turn-log";
import {
  buildPlanSummary,
  planReply,
  type AgentPlanSummary,
} from "./plan-summary";
import {
  readShoppingTask,
  updateShoppingTask,
  shoppingTaskContext,
  taskBudgetViolation,
  budgetIncreaseCheck,
  totalAfterChanges,
  projectedCartTotal,
} from "./shopping-task";
import { withUserLock } from "@/lib/server/user-lock";
import { SHOP_ORDER_GATE } from "@/lib/services/shop-service";
import { ReadOnlyAgent } from "@/lib/agent/read-only/agent";
import type { ReadOnlyTrace } from "@/lib/agent/read-only/contract";
import { ChannelStateService } from "@/lib/channels/state-service";
import { ChannelStaffService } from "@/lib/channels/staff-service";
import { CustomerErasureService } from "@/lib/channels/erasure-service";
import { servicesTranscript } from "@/lib/channels/transcript";

// Bind an atomic replacement to its own menu signature. Older versions will
// reject the pending pair on rollback instead of trying two separate writes.
const REPLACEMENT_SIGNATURE_PREFIX = "cart-replacement:";

/** Pieces in one portion: the leading number of a menu name ("4 Bánh Trứng" → 4). */
const leadingCount = (name: string): number | undefined => {
  const match = /^(\d+) /.exec(normalizeVietnamese(name));
  return match ? Number(match[1]) : undefined;
};
/** An order rather than a question ("lấy/cho/thêm/đặt …"), in folded, space-padded text. */
const ORDER_WORDS = / (?:lay|cho|them|dat|mua|goi|order|add) /;
const COUNT_WORDS = ITEM_COUNT_WORDS;
/** A count later in the message; spelled-out counts that are also common words ("sau", "nam", "bay") are left out. */
const LATER_COUNT = new RegExp(` (?:\\d+|${LATER_COUNT_WORDS.join("|")})(?= )`, "g");
/**
 * Menu-name words that are also units, sizes or "không": after a later count they do not start another item.
 * Held-out v2 (HO-43, 2026-12-12): in "1 burger gà yo, ờ không, cho 2 cái đi", "cái" is also in "Bắp Cải", so the
 * change to 2 was read as a new item and the model's proposal of 2 was held back three times as "not 1".
 */
// Unit words plus "vua" (size) and "khong" ("Không Đường") never tell two names apart on their own.
const GENERIC_MENU_WORDS = new Set([...UNIT_WORDS, "vua", "khong"]);
/**
 * The count a customer put right before a name ("hai cái bánh trứng", "4 bánh trứng"); `said` is folded and space-padded.
 * `menuWords` are the words of every catalog name (folded).
 *
 * Only a count the customer did not change is the order. Hard-case run 01 (HC-08) "cho 2 combo 1 miếng gà, à không,
 * 3 combo nha" and held-out run 01 (HO-05) "cho 2 pepsi lon, mà thôi 1 lon thôi" held the right proposal back as
 * "not 2": a list of correction phrases ("à không", "nhầm") never covers how people change their mind. So a later
 * count that does not start another item ("… với 1 pepsi": a menu word that is not in this name) leaves the count
 * unknown, and the model, which reads the correction, decides.
 */
function countSaidBefore(said: string, bareName: string, menuWords: ReadonlySet<string>): number | undefined {
  const name = bareName.replace(/[^a-z0-9 ]/g, "");
  const count = `(?:\\d+|${Object.keys(COUNT_WORDS).join("|")})`;
  // Unit words come from the vocabulary: "3 ly 7up size r" (held-out v9, HO-236) lost its count when "ly" was missing here.
  const match = new RegExp(` (${count}) (?:(?:${UNIT_WORDS.join("|")}) )?${name} `).exec(said);
  if (!match) return undefined;
  const own = new Set(name.split(" "));
  const after = said.slice(match.index + match[0].length - 1);
  for (const later of after.matchAll(LATER_COUNT)) {
    const next = after.slice(later.index! + later[0].length).trim().split(" ").slice(0, 3);
    if (!next.some((word) => menuWords.has(word) && !own.has(word) && !GENERIC_MENU_WORDS.has(word))) return undefined;
  }
  return COUNT_WORDS[match[1]] ?? Number(match[1]);
}

export interface AgentCoreResult {
  plan?: AgentPlanSummary;
  failureCode?: import("@/lib/types/assistant-status").ChatFailureCode;
  reply: string;
  sessionId: string;
  actions: ProposedAction[];
  requiresConfirmation: boolean;
  execution: ActionExecutionResult[];
  pendingConfirmation?: PendingConfirmation | null;
  ai?: ReadOnlyTrace;
  /** Catalog items the reply refers to, for product cards (tool agent). */
  productIds?: string[];
  /** Off-topic request answered with the fixed OFF_TOPIC sentence (C-AI-2). */
  declined?: "off_topic";
  /** No usable answer this turn (C-WA-6b counts these). */
  unresolved?: boolean;
  /** WhatsApp: staff, stop or erase request the keyword gate did not match (C-WA-3, C-WA-6, C-DP-3). */
  channelRequest?: "human" | "stop" | "erase";
}

export class ServiceContainer {
  feedbackService: FeedbackService;
  shopService: ShopService;
  storeService: StoreService;
  accountService: AccountService;
  addressService: AddressService;
  favoritesService: FavoritesService;
  adminService: AdminService;
  sessionService: SessionService;
  userService: UserService;
  menuService: MenuService;
  cartService: CartService;
  orderService: OrderService;
  checkoutService: CheckoutService;
  promotionService: PromotionService;
  reorderService: ReorderService;
  chatService: ChatService;
  channelStateService: ChannelStateService;
  channelStaffService: ChannelStaffService;
  /** Quyền xoá dữ liệu và giới hạn lưu 90 ngày (C-DP-3, C-DP-5). */
  channelErasureService: CustomerErasureService;
  menuTool: MenuTool;
  cartTool: CartTool;
  bedrockService: BedrockService;
  /** AI_PROVIDER=local: model chạy trên máy (Ollama…), cùng hợp đồng với BedrockService. */
  localModel: LocalModelService | null;
  llmProvider: LLMProvider;
  policyEngine: PolicyEngine;
  readOnlyAgent: ReadOnlyAgent | null;
  toolAgent: ToolAgent | null;

  constructor() {
    // One repository set for the whole application.
    const repositories = createRepositories();

    this.feedbackService = new FeedbackService(repositories.orderRepository);
    this.adminService = new AdminService(
      repositories.orderRepository,
      repositories.menuRepository,
    );
    this.accountService = new AccountService(repositories.accountRepository);
    this.addressService = new AddressService(repositories.userRepository);
    this.sessionService = new SessionService(repositories.sessionRepository);
    this.userService = new UserService(repositories.userRepository);
    this.menuService = new MenuService(repositories.menuRepository);
    this.favoritesService = new FavoritesService(
      repositories.userRepository,
      this.menuService,
    );
    this.cartService = new CartService(
      repositories.cartRepository,
      this.menuService,
    );
    this.orderService = new OrderService(repositories.orderRepository);
    this.reorderService = new ReorderService(
      repositories.orderRepository,
      repositories.cartRepository,
      this.cartService,
      this.menuService,
    );
    this.shopService = new ShopService(repositories.menuRepository);
    this.storeService = new StoreService(repositories.menuRepository);
    this.promotionService = new PromotionService(repositories.menuRepository);
    this.checkoutService = new CheckoutService(
      repositories.orderRepository,
      this.cartService,
      this.menuService,
      this.promotionService,
      this.shopService,
      this.storeService,
    );
    this.chatService = new ChatService(this.sessionService);
    this.channelStateService = new ChannelStateService(repositories.channelRepository);
    this.channelErasureService = new CustomerErasureService(repositories);
    // invalidateProposal imports this module, so it is loaded when first used.
    this.channelStaffService = new ChannelStaffService(repositories.channelRepository, {
      transcript: servicesTranscript(),
      invalidateProposal: async (userId) => (await import("@/lib/server/invalidate-proposal")).invalidateProposal(userId),
    });

    this.menuTool = new MenuTool(this.menuService);
    this.cartTool = new CartTool(this.cartService, this.menuService);

    this.bedrockService = new BedrockService({
      modelId: process.env.BEDROCK_MODEL_ID || "mock-model",
    });
    const aiProvider = (process.env.AI_PROVIDER || "mock").toLowerCase();
    this.localModel = aiProvider === "local" ? new LocalModelService() : null;
    this.llmProvider = createLLMProvider(this.bedrockService, this.localModel);
    this.policyEngine = new PolicyEngine(this.cartService, this.menuService);
    // Read-only mode stays Bedrock-only.
    this.readOnlyAgent = aiProvider === "bedrock" &&
      process.env.KFC_AGENT_MODE === "read-only"
      ? new ReadOnlyAgent(this.bedrockService, executeProposedActions)
      : null;
    // Tool-using agent: the model calls search/cart tools and writes the reply,
    // which is verified against tool evidence before it is shown.
    // Local and Bedrock models get the same tools, the same reply guard and the same server rules.
    this.toolAgent = (aiProvider === "bedrock" || aiProvider === "local") &&
      process.env.KFC_AGENT_MODE === "tools"
      ? new ToolAgent(this.localModel ?? this.bedrockService, this.localModel ? "local" : "bedrock")
      : null;

    // Register core tools exactly once, sharing the container's services.
    toolRegistry.register(this.menuTool);
    toolRegistry.register(this.cartTool);
  }
}

function createLLMProvider(bedrockService: BedrockService, localModel: LocalModelService | null): LLMProvider {
  const aiProvider = (process.env.AI_PROVIDER || "mock").toLowerCase();
  if (aiProvider === "bedrock") {
    return new BedrockLLMProvider(bedrockService);
  }
  // The local model answers in the same JSON contract; a configuration error is reported per call, never mock.
  if (aiProvider === "local" && localModel) return new BedrockLLMProvider(localModel);
  if (aiProvider !== "mock")
    throw new Error(`Unknown AI_PROVIDER: ${aiProvider}`);
  return new MockLLMProvider();
}

export const services = new ServiceContainer();

/** What the customer reads when the AI gave no answer. The provider's own text is never shown. */
const FAILURE_REPLIES = {
  AI_DAILY_LIMIT:
    "Hạn mức AI chung hôm nay đã hết. Bạn có thể tiếp tục chọn món trên thực đơn và dùng các thẻ món đã có.",
  AI_DISABLED:
    "AI đang được tắt theo cấu hình hạn mức. Bạn có thể tiếp tục tìm và chọn món trên thực đơn.",
  AI_UNAVAILABLE:
    "Dịch vụ AI đang gặp sự cố. Bạn có thể thử gửi lại hoặc tiếp tục chọn món trên thực đơn.",
};

function providerFailure(
  error: LLMError,
  sessionId: string,
  execution: ActionExecutionResult[] = [],
): AgentCoreResult {
  console.error("LLM provider failure:", error.type);
  const failureCode = error.code ?? "AI_UNAVAILABLE";
  return {
    reply: FAILURE_REPLIES[failureCode],
    failureCode,
    sessionId,
    actions: [],
    requiresConfirmation: false,
    execution,
  };
}

/**
 * AgentCore entry point.
 *
 * Flow: HTTP → AgentCore → LLMProvider → ProposedAction → PolicyEngine
 *       → Tool Registry → Tool → Service → Repository → Response
 *
 * The LLM never touches the database. A proposed action is only ever
 * executed when the PolicyEngine returns ALLOW.
 */
export async function agentCore(
  request: AgentRequest,
): Promise<AgentCoreResult> {
  // The admin monitor covers the tool agent only; the mock and read-only flows have no such steps.
  if (!services.toolAgent) return trackedAgentCore(request, { steps: [] });
  const started = Date.now();
  const monitor: TurnMonitor = { steps: request.confirm ? [{ actor: "customer", kind: "customer_confirmed", ok: true }] : [] };
  const before = await cartSignature(request.userId);
  try {
    return await trackedAgentCore(request, monitor);
  } finally {
    const after = await cartSignature(request.userId);
    if (!monitor.steps.length) monitor.steps.push(serverStep("direct_reply", true));
    recordAgentTurn(request.sessionId ?? request.userId, {
      channel: isChatAppChannel(request.platform) ? request.platform : "web",
      at: new Date().toISOString(),
      latencyMs: Date.now() - started,
      confirm: request.confirm === true,
      steps: monitor.steps,
      cart: before === undefined || after === undefined ? "unknown" : before === after ? "unchanged" : "changed",
      ...(monitor.tech ? { tech: monitor.tech } : {}),
    });
  }
}

/** What one turn did, filled in along the way for the admin monitor. */
interface TurnMonitor { steps: AgentTurnStep[]; tech?: TurnTech }

/** null: no cart yet; undefined: the cart could not be read. */
async function cartSignature(userId: string): Promise<string | null | undefined> {
  try {
    return (await services.cartService.getCartView(userId))?.signature ?? null;
  } catch {
    return undefined;
  }
}

async function trackedAgentCore(
  request: AgentRequest,
  monitor: TurnMonitor,
): Promise<AgentCoreResult> {
  const runId = startAgentRun(request.userId, request.confirm === true);
  try {
    const result = await runAgentCore(request, runId, monitor);
    updateAgentRun(
      request.userId,
      runId,
      result.failureCode
        ? "failed"
        : result.requiresConfirmation
          ? "awaiting_confirmation"
          : "completed",
    );
    return result;
  } catch (error) {
    updateAgentRun(request.userId, runId, "failed");
    throw error;
  }
}

async function runAgentCore(
  request: AgentRequest,
  runId: string,
  monitor: TurnMonitor,
): Promise<AgentCoreResult> {
  const sessionId = request.sessionId || `session_${Date.now()}`;
  const planningDeadline = Date.now() + 17000;

  try {
    // A confirmation executes the stored proposal, without asking the model
    // to reconstruct a mutation from conversation text.
    const saved =
      await services.sessionService.getConversationContext(sessionId);
    const resetTask =
      !request.confirm &&
      !request.selectedProduct &&
      ["bat dau nhiem vu moi", "tao nhiem vu moi"].includes(
        normalizeVietnamese(request.message),
      );
    let shoppingTask = resetTask
      ? null
      : readShoppingTask(saved?.context.shoppingTask);
    if (request.confirm === true) {
      return await withUserLock(SHOP_ORDER_GATE, async () => {
        const confirmation = activeConfirmation(saved?.context);
        const orderCancel = confirmation ? readPendingOrderCancel(saved?.context) : null;
        const refused = (rule: MonitorRule) => monitor.steps.push(serverStep("confirm_refused", false, [rule]));
        if (confirmation && orderCancel?.confirmationId === confirmation.id) {
          monitor.steps.push(serverStep("order_cancel_checked", true));
          return await confirmOrderCancel(request, sessionId, saved?.context, confirmation, orderCancel);
        }
        const pending = saved?.context.pendingActions;
        if (!confirmation || !Array.isArray(pending) || pending.length === 0) {
          refused("R-CART-01");
          return {
            reply: "Không có thao tác đang chờ xác nhận.",
            sessionId,
            actions: [],
            requiresConfirmation: false,
            execution: [],
          };
        }
        if (request.confirmationId !== confirmation.id) {
          refused("R-CART-02");
          return {
            reply:
              "Đề xuất đã thay đổi ở tab khác. Hãy xem lại nội dung mới và xác nhận lần nữa.",
            sessionId,
            actions: [],
            requiresConfirmation: true,
            pendingConfirmation: confirmation,
            execution: [],
          };
        }
        const view = await services.cartService.getCartView(request.userId);
        const actions = pending.map((action) =>
          ProposedActionSchema.parse(action),
        );
        const savedMenuSignature = saved?.context.pendingMenuSignature;
        const replacement = typeof savedMenuSignature === "string" &&
          savedMenuSignature.startsWith(REPLACEMENT_SIGNATURE_PREFIX);
        const menuSignature = await proposalMenuSignature(actions, replacement);
        // Staff marked an item sold out while the proposal waited behind the button: name it and close items on sale,
        // not only "đã thay đổi", so the customer knows what to ask for next. Nothing of the proposal is executed.
        const addedIds = actions
          .filter((action) => action.type === "ADD_TO_CART")
          .map((action) => String(action.parameters.itemId ?? action.parameters.menuItemId ?? ""));
        const menu = addedIds.length ? await services.menuService.getMenuItems() : [];
        const unavailable = unavailableItems(addedIds, menu);
        if (
          unavailable.length ||
          (view?.signature ?? null) !== saved?.context.pendingCartSignature ||
          menuSignature !== savedMenuSignature
        ) {
          refused(unavailable.length ? "R-SOLDOUT-01" : menuSignature !== savedMenuSignature ? "R-CART-03" : "R-CART-02");
          await services.sessionService.saveConversationContext({
            sessionId,
            context: {
              ...saved?.context,
              pendingActions: [],
              pendingConfirmation: null,
              pendingTaskBudgetVnd: null,
            },
            updatedAt: new Date().toISOString(),
          });
          return {
            reply: unavailable.length
              ? soldOutNotice(unavailable, menu, "", "Mình chưa thay đổi giỏ hàng; bạn nhắn lại món muốn đặt để mình đề xuất lại nhé.")
              : "Giỏ hàng hoặc giá đã thay đổi. Vui lòng gửi lại yêu cầu để xem đề xuất mới.",
            sessionId,
            actions: [],
            requiresConfirmation: false,
            execution: [],
          };
        }
        const boundBudget = saved?.context.pendingTaskBudgetVnd;
        if (typeof boundBudget === "number") {
          const violation = taskBudgetViolation(
            boundBudget,
            actions,
            view?.items ?? [],
            await services.menuService.getAvailableMenuItems(),
          );
          if (violation) {
            refused("R-BUDGET-01");
            await services.sessionService.saveConversationContext({
              sessionId,
              context: {
                ...saved?.context,
                pendingActions: [],
                pendingConfirmation: null,
                pendingTaskBudgetVnd: null,
              },
              updatedAt: new Date().toISOString(),
            });
            return {
              reply: violation,
              sessionId,
              actions: [],
              execution: [],
              requiresConfirmation: false,
            };
          }
        }
        // Consume before execution so a sequential duplicate cannot replay it.
        await services.sessionService.saveConversationContext({
          sessionId,
          context: {
            ...saved?.context,
            pendingActions: [],
            pendingConfirmation: null,
            pendingTaskBudgetVnd: null,
          },
          updatedAt: new Date().toISOString(),
        });
        const context = {
          userId: request.userId,
          sessionId,
          confirmed: true,
        };
        const execution = replacement
          ? await executeCartReplacement(actions, view, context)
          : await executeProposedActions(actions, context);
        updateAgentRun(request.userId, runId, "applying", execution);
        const executed = execution.every((step) => step.executed);
        monitor.steps.push(serverStep(executed ? "confirm_ok" : "confirm_refused", executed));
        if (shoppingTask) {
          const actual = await services.cartService.getCartView(request.userId);
          const consumed =
            await services.sessionService.getConversationContext(sessionId);
          shoppingTask = {
            ...shoppingTask,
            status: execution.every((step) => step.executed)
              ? "approved"
              : "needs_input",
            selection: (actual?.items ?? [])
              .slice(0, 20)
              .map((item) => ({
                itemId: item.menuItemId,
                quantity: item.quantity,
              })),
            updatedAt: new Date().toISOString(),
          };
          await services.sessionService.saveConversationContext({
            sessionId,
            context: { ...consumed?.context, shoppingTask },
            updatedAt: new Date().toISOString(),
          });
        }
        return {
          reply: composeReply(
            {
              message: "Kết quả xác nhận:",
              intent: "CONFIRMATION",
              actions,
              requiresConfirmation: false,
            },
            execution,
          ),
          sessionId,
          actions,
          requiresConfirmation: false,
          execution,
        };
      });
    }
    // Typing assent never grants execution permission, and should not remove
    // the button the customer still needs to use for this exact proposal.
    const displayed = activeConfirmation(saved?.context);
    if (displayed && !request.selectedProduct && isTypedAssent(request.message)) {
      monitor.steps.push(serverStep("typed_ok", false, ["R-CART-01"]));
      return {
        reply:
          "Mình chưa thực hiện thay đổi. Hãy kiểm tra đề xuất bên dưới và nhấn “Xác nhận thao tác” nhé.",
        sessionId,
        actions: [],
        requiresConfirmation: true,
        pendingConfirmation: displayed,
        execution: [],
      };
    }
    // A new request replaces any previous proposal.
    await services.sessionService.saveConversationContext({
      sessionId,
      context: {
        ...saved?.context,
        pendingActions: [],
        pendingConfirmation: null,
        pendingTaskBudgetVnd: null,
        pendingOrderCancel: null,
      },
      updatedAt: new Date().toISOString(),
    });
    // R-ORDER-04: huỷ đơn do server xử lý, model không đề xuất được thao tác này.
    const cancelRequest = !request.selectedProduct && !services.readOnlyAgent ? cancelOrderRequest(request.message) : null;
    if (cancelRequest) return await withUserLock(SHOP_ORDER_GATE, () => proposeOrderCancel(request.userId, sessionId, cancelRequest));
    if (isChatAppChannel(request.platform) && !request.selectedProduct && !services.readOnlyAgent) {
      const swap = chatReplacement(request.message);
      if (swap) {
        return await withUserLock(SHOP_ORDER_GATE, () => proposeCartReplacement(
          request.userId, sessionId, swap.source, swap.target, shoppingTask?.maxCartTotalVnd ?? null, swap.strictNames,
        ));
      }
    }
    // B4: mã giảm giá giữa cuộc chat. Server kiểm mã (chỉ đọc) và chỉ chỗ nhập; model không áp mã.
    const mentionedCode = !request.selectedProduct ? promotionCodeMention(request.message) : null;
    if (mentionedCode)
      return { reply: await promotionHint(request.userId, mentionedCode, request.platform), sessionId, actions: [], requiresConfirmation: false, execution: [] };
    // Hỏi có mã nào: server liệt kê mã đang chạy, không gọi model. Model không có công cụ tra mã nên chỉ trả lời chung chung.
    if (!request.selectedProduct && !services.readOnlyAgent && asksAboutPromotions(request.message)) {
      const reply = promotionListText(await services.promotionService.running(), isChatAppChannel(request.platform) ? "chat" : "web");
      return { reply, sessionId, actions: [], requiresConfirmation: false, execution: [] };
    }
    if (resetTask) {
      await services.sessionService.saveConversationContext({
        sessionId,
        context: {
          ...saved?.context,
          shoppingTask: null,
          turns: [],
          pendingActions: [],
          pendingConfirmation: null,
          pendingTaskBudgetVnd: null,
        },
        updatedAt: new Date().toISOString(),
      });
      return {
        reply:
          "Đã bắt đầu nhiệm vụ mới. Bạn muốn chuẩn bị món gì và ngân sách tổng giỏ là bao nhiêu?",
        sessionId,
        actions: [],
        execution: [],
        requiresConfirmation: false,
      };
    }
    if (
      !request.selectedProduct &&
      [
        "bo qua",
        "thoi bo qua",
        "huy de xuat",
        "bo de xuat",
        "huy thao tac",
        "khong them nua",
      ].includes(normalizeVietnamese(request.message))
    ) {
      return {
        reply: displayed
          ? "Mình đã bỏ đề xuất đang chờ. Giỏ hàng được giữ nguyên."
          : "Hiện không có đề xuất đang chờ. Bạn muốn tìm món gì tiếp?",
        sessionId,
        actions: [],
        requiresConfirmation: false,
        execution: [],
      };
    }
    const conversation = await loadConversation(sessionId);
    const sourceAnswer = request.selectedProduct || services.toolAgent ? undefined : officialAnswer(request.message);
    if (sourceAnswer) {
      return {
        reply: sourceAnswer,
        sessionId,
        actions: [],
        requiresConfirmation: false,
        execution: [],
      };
    }
    if (services.readOnlyAgent && !request.selectedProduct) {
      const result = await services.readOnlyAgent.run(request.message, conversation, {
        userId: request.userId,
        sessionId,
        confirmed: false,
      }, saved?.context.readOnlyDialogue);
      const latest = await services.sessionService.getConversationContext(sessionId);
      await services.sessionService.saveConversationContext({
        sessionId,
        context: { ...latest?.context, readOnlyDialogue: result.dialogueState },
        updatedAt: new Date().toISOString(),
      });
      return result;
    }
    if (services.toolAgent && !request.selectedProduct)
      return runToolAgent(services.toolAgent, request.message, conversation, request.userId, sessionId, isChatAppChannel(request.platform) ? request.platform : "web", monitor);
    // The full catalog (including sold-out items) lets the context say "tạm hết"
    // instead of letting the model guess a substitute; candidates stay orderable only.
    const [menu, catalogItems, categories, basket] = await Promise.all([
      services.menuService.getAvailableMenuItems(),
      services.menuService.getMenuItems(),
      services.menuService.getCategories(),
      services.cartService.getCartView(request.userId),
    ]);
    const recentMessages = await services.sessionService.getMessages(sessionId);
    const followup = request.selectedProduct
      ? null
      : productFollowup(request.message, recentMessages, menu);
    if (followup && "clarification" in followup) {
      return {
        reply: followup.clarification,
        sessionId,
        actions: [],
        requiresConfirmation: false,
        execution: [],
      };
    }
    const lastProducts =
      recentMessages
        .slice(-50)
        .findLast(
          (message) =>
            message.role === "assistant" && !!message.productIds?.length,
        )?.productIds ?? [];
    const shownProducts = lastProducts
      .slice(0, 6)
      .flatMap((id, index) =>
        chatProducts([id], menu).map((item) => ({
          position: index + 1,
          id: item.id,
          name: item.name,
          priceVnd: item.price,
        })),
      );
    const userPrompt =
      catalogContext(request.message, catalogItems, basket?.items ?? [], categories) +
      "\n" +
      shoppingTaskContext(shoppingTask, menu) +
      "\nDISPLAYED_PRODUCTS_JSON:" +
      JSON.stringify(shownProducts) +
      "\n" +
      buildUserPrompt(request.message);

    let llmResponse: LLMResult;
    if (request.selectedProduct) {
      // Explicit card clicks already identify the SKU. Policy still owns validation
      // and confirmation, so this path needs no paid model interpretation.
      llmResponse = {
        success: true,
        response: {
          message: "Bạn đã chọn món. Hãy kiểm tra đề xuất trước khi xác nhận.",
          intent: "ADD_TO_CART",
          confidence: 1,
          requiresConfirmation: true,
          actions: [
            {
              id: randomUUID(),
              type: "ADD_TO_CART",
              parameters: { ...request.selectedProduct },
              requiresConfirmation: true,
            },
          ],
        },
      };
    } else if (followup) {
      const { type, ...parameters } = followup;
      llmResponse = {
        success: true,
        response: {
          message: "Mình đã đối chiếu món bạn vừa xem.",
          intent: type,
          confidence: 1,
          requiresConfirmation: type === "ADD_TO_CART",
          actions: [
            {
              id: randomUUID(),
              type,
              parameters,
              requiresConfirmation: type === "ADD_TO_CART",
            },
          ],
        },
      };
    } else {
      llmResponse = await services.llmProvider.generateResponse(
        systemPrompt,
        userPrompt,
        conversation,
        { timeoutMs: Math.max(1, planningDeadline - Date.now()) },
      );
    }

    if (!llmResponse.success) {
      return providerFailure(llmResponse.error, sessionId);
    }

    let agentResponse: AgentResponse;
    try {
      agentResponse = validateAgentResponse(llmResponse.response);
    } catch (validationError) {
      console.error("Failed to validate LLM response:", validationError);
      return {
        reply:
          "Xin lỗi, mình chưa hiểu rõ yêu cầu này. Bạn có thể nói lại giúp mình không? " +
          "Ví dụ: “Cho mình xem thực đơn” hoặc “Thêm 2 combo gà cay vào giỏ hàng”.",
        sessionId,
        actions: [],
        requiresConfirmation: false,
        execution: [],
      };
    }

    // The provider's generic "chưa hiểu" (intent UNKNOWN, no action) hides any
    // useful answer. Replace it with a reply written from verified catalog data
    // only; the model's free text is still never shown to the customer.
    if (agentResponse.actions.length === 0 && agentResponse.intent === "UNKNOWN" && agentResponse.taskBudgetVnd === undefined) {
      const grounded = groundedReply(request.message, catalogItems, categories, basket?.items ?? []);
      // Defence in depth: even if a provider forwards model text here, it is not shown.
      return {
        reply: grounded ?? "Mình chưa hiểu rõ yêu cầu. Bạn hãy nêu tên món và số lượng nhé.",
        sessionId, actions: [], requiresConfirmation: false, execution: [],
      };
    }

    const executionContext = {
      userId: request.userId,
      sessionId,
      confirmed: false,
    };
    if (
      agentResponse.intent === "SHOPPING_PLAN" ||
      agentResponse.taskBudgetVnd !== undefined
    ) {
      try {
        shoppingTask = updateShoppingTask(
          shoppingTask,
          agentResponse,
          request.message,
        );
      } catch {
        return {
          reply:
            "Bạn ghi rõ mức ngân sách cho tổng giỏ giúp mình nhé, ví dụ “Ngân sách 120.000đ”.",
          sessionId,
          actions: [],
          execution: [],
          requiresConfirmation: false,
        };
      }
      if (!agentResponse.actions.length) shoppingTask.status = "needs_input";
      await services.sessionService.saveConversationContext({
        sessionId,
        context: {
          ...saved?.context,
          shoppingTask,
          pendingActions: [],
          pendingConfirmation: null,
          pendingTaskBudgetVnd: null,
        },
        updatedAt: new Date().toISOString(),
      });
      if (
        !agentResponse.actions.length &&
        agentResponse.taskBudgetVnd !== undefined
      ) {
        return {
          reply: `Mình đã ghi nhận ngân sách tổng giỏ ${new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(shoppingTask.maxCartTotalVnd ?? agentResponse.taskBudgetVnd)}. Bạn muốn điều chỉnh hoặc chọn món gì tiếp?`,
          sessionId,
          actions: [],
          execution: [],
          requiresConfirmation: false,
        };
      }
    }
    let observed: ActionExecutionResult[] = [];
    let remainingActions = agentResponse.actions;
    let planningNotice: string | undefined;
    let planned = false;
    if (
      services.llmProvider.supportsToolFeedback &&
      agentResponse.intent === "SHOPPING_PLAN" &&
      !request.selectedProduct &&
      !followup
    ) {
      planned = true;
      const plan = await runPlanningLoop({
        initial: agentResponse,
        executeReads: async (actions) => {
          updateAgentRun(request.userId, runId, "reading");
          const results = await executeProposedActions(
            actions,
            executionContext,
          );
          updateAgentRun(request.userId, runId, "planning", results);
          return results;
        },
        next: (observations, timeoutMs) => {
          updateAgentRun(request.userId, runId, "planning");
          return services.llmProvider.generateResponse(
            systemPrompt,
            catalogContext(request.message, catalogItems, basket?.items ?? [], categories) +
              "\n" +
              shoppingTaskContext(shoppingTask, menu) +
              "\nTOOL_OBSERVATIONS_JSON:" +
              JSON.stringify(observations) +
              "\n" +
              buildUserPrompt(request.message),
            conversation,
            { timeoutMs },
          );
        },
        deadline: planningDeadline,
      });
      if (plan.error)
        return providerFailure(plan.error, sessionId, plan.execution);
      agentResponse = plan.response;
      observed = plan.execution;
      remainingActions = plan.remainingActions;
      planningNotice = plan.stopped;
    }
    // Lock order remains customer -> shop. No model call runs inside this gate.
    return await withUserLock(SHOP_ORDER_GATE, async () => {
      const [quoteMenu, quoteBasket] = await Promise.all([
        services.menuService.getAvailableMenuItems(),
        services.cartService.getCartView(request.userId),
      ]);
      // Only the offline parser emits a relative count. Resolve it under the
      // shop gate so the pending action is pinned to this cart and quantity.
      const [edit] = remainingActions;
      if (services.llmProvider instanceof MockLLMProvider && remainingActions.length === 1 && edit?.type === "UPDATE_CART" &&
          typeof edit.parameters.query === "string" && typeof edit.parameters.decreaseBy === "number") {
        // Preserve the original label, including pack counts and punctuation.
        const { query, decreaseBy } = edit.parameters;
        const plan = planCartDecrease(query, decreaseBy,
          (quoteBasket?.items ?? []).map(line => ({
            item_id: line.id, name: line.nameSnapshot, quantity: line.quantity, unit_price: line.unitPrice,
          })));
        if ("clarification" in plan)
          return { reply: plan.clarification, sessionId, actions: [], execution: [], requiresConfirmation: false };
        edit.type = plan.keep ? "UPDATE_CART" : "REMOVE_FROM_CART";
        edit.parameters = plan.keep ? { itemId: plan.itemId, quantity: plan.keep } : { itemId: plan.itemId };
      }
      const latestExecution = await executeProposedActions(
        remainingActions,
        executionContext,
      );
      let execution = [...observed, ...latestExecution];
      const candidates = agentResponse.actions.filter((action) =>
        execution.some(
          (step) =>
            step.actionId === action.id &&
            step.decision === "REQUIRE_CONFIRMATION",
        ),
      );
      const violation = taskBudgetViolation(
        shoppingTask?.maxCartTotalVnd ?? null,
        candidates,
        quoteBasket?.items ?? [],
        quoteMenu,
      );
      if (violation) {
        const rejected = new Set(candidates.map((action) => action.id));
        execution = execution.map((step) =>
          rejected.has(step.actionId)
            ? { ...step, decision: "BLOCK", executed: false, reason: violation }
            : step,
        );
      }
      updateAgentRun(
        request.userId,
        runId,
        "reading",
        execution.slice(observed.length),
      );

      const pendingActions = agentResponse.actions.filter((action) =>
        execution.some(
          (entry) =>
            entry.actionId === action.id &&
            entry.decision === "REQUIRE_CONFIRMATION",
        ),
      );
      const view = pendingActions.length
        ? await services.cartService.getCartView(request.userId)
        : null;
      const pendingMenuSignature = pendingActions.length
        ? await proposalMenuSignature(pendingActions)
        : null;
      const pendingConfirmation: PendingConfirmation | null =
        pendingActions.length
          ? {
              id: randomUUID(),
              expiresAt: new Date(
                Date.now() + CONFIRMATION_TTL_MS,
              ).toISOString(),
              summary: await describeActions(pendingActions, request.userId),
            }
          : null;
      const plan =
        (planned || shoppingTask) &&
        pendingConfirmation &&
        execution.every(
          (entry) =>
            entry.executed || entry.decision === "REQUIRE_CONFIRMATION",
        )
          ? buildPlanSummary(pendingActions, execution, quoteMenu)
          : undefined;
      if (plan && shoppingTask?.maxCartTotalVnd) {
        plan.budgetVnd = shoppingTask.maxCartTotalVnd;
        plan.projectedCartTotalVnd =
          projectedCartTotal(
            pendingActions,
            quoteBasket?.items ?? [],
            quoteMenu,
          ) ?? undefined;
      }
      if (shoppingTask)
        shoppingTask = {
          ...shoppingTask,
          status: pendingConfirmation ? "proposed" : "needs_input",
          selection: plan
            ? plan.items
                .map((item) => ({ itemId: item.id, quantity: item.quantity }))
                .slice(0, 20)
            : shoppingTask.selection,
          updatedAt: new Date().toISOString(),
        };
      let reply = composeReply(agentResponse, execution);
      if (plan) reply = planReply(plan);
      else if (
        pendingConfirmation &&
        execution.every(
          (entry) =>
            entry.executed || entry.decision === "REQUIRE_CONFIRMATION",
        )
      ) {
        reply = [
          "Mình đã chuẩn bị đề xuất này cho bạn.",
          ...pendingConfirmation.summary,
          "Bạn duyệt phương án để cập nhật giỏ nhé.",
        ].join("\n");
      }
      await services.sessionService.saveConversationContext({
        sessionId,
        context: {
          ...saved?.context,
          pendingActions,
          pendingConfirmation,
          pendingCartSignature: view?.signature ?? null,
          pendingMenuSignature,
          shoppingTask,
          pendingTaskBudgetVnd: pendingActions.length
            ? (shoppingTask?.maxCartTotalVnd ?? null)
            : null,
        },
        updatedAt: new Date().toISOString(),
      });

      return {
        reply: [reply, planningNotice].filter(Boolean).join("\n"),
        plan,
        pendingConfirmation,
        sessionId,
        actions: agentResponse.actions,
        requiresConfirmation: execution.some(
          (entry) => entry.decision === "REQUIRE_CONFIRMATION",
        ),
        execution,
      };
    });
  } catch (error) {
    console.error("AgentCore error:", error);
    return {
      reply: "Đã xảy ra lỗi khi xử lý yêu cầu của bạn. Vui lòng thử lại.",
      sessionId,
      actions: [],
      requiresConfirmation: false,
      execution: [],
    };
  }
}

/**
 * Runs every proposed action through the PolicyEngine and executes only the
 * ones that are explicitly allowed. A blocked or confirmation-pending action
 * never reaches a tool.
 */
export async function executeProposedActions(
  actions: ProposedAction[],
  context: ToolExecutionContext,
): Promise<ActionExecutionResult[]> {
  const results: ActionExecutionResult[] = [];

  for (const action of actions) {
    // Policy first: nothing executes before it is evaluated.
    // Resolve natural-language product references once, then store the exact
    // ID in the proposal so confirmation does not repeat an ambiguous search.
    if (
      action.type === "ADD_TO_CART" &&
      !action.parameters.itemId &&
      !action.parameters.menuItemId &&
      typeof action.parameters.query === "string"
    ) {
      const matches = await services.policyEngine.findMenuMatches(
        action.parameters.query,
      );
      if (matches.length === 1) action.parameters.itemId = matches[0].id;
    }
    if (
      (action.type === "REMOVE_FROM_CART" || action.type === "UPDATE_CART") &&
      !action.parameters.itemId &&
      typeof action.parameters.query === "string"
    ) {
      // Match only against the customer's own cart lines, with the same
      // accent/alias/size handling as the menu ("pepsi lớn" is not "Pepsi (Lon)").
      const view = await services.cartService.getCartView(context.userId);
      const lines = (view?.items ?? []).map((line) => ({
        id: line.id,
        name: line.nameSnapshot,
        price: line.unitPrice,
        isActive: true,
        isAvailable: true,
      }));
      const match = resolveMenuMention(action.parameters.query, lines);
      if (match.status === "resolved") action.parameters.itemId = match.items[0].id;
    }
    if (
      (action.type === "REMOVE_FROM_CART" || action.type === "UPDATE_CART") &&
      typeof action.parameters.itemId === "string"
    ) {
      // The model sees cart lines by catalog ID (CATALOG_CONTEXT_JSON cart.itemId)
      // and the policy accepts either ID, but CartService edits by cart-line ID.
      // Translate a catalog ID to the customer's own line when exactly one matches;
      // otherwise leave it, so the edit fails closed instead of guessing.
      const view = await services.cartService.getCartView(context.userId);
      const items = view?.items ?? [];
      if (!items.some((line) => line.id === action.parameters.itemId)) {
        const owned = items.filter((line) => line.menuItemId === action.parameters.itemId);
        if (owned.length === 1) action.parameters.itemId = owned[0].id;
      }
    }
    const policy = await services.policyEngine.evaluateAction(action, {
      userId: context.userId,
      sessionId: context.sessionId,
      requestId: context.requestId,
      confirmed: context.confirmed === true,
    });

    if (policy.decision !== "ALLOW") {
      results.push({
        actionId: action.id,
        actionType: action.type,
        decision: policy.decision,
        executed: false,
        reason: policy.reason,
      });
      continue;
    }

    results.push(await executeAction(action, context));
  }

  return results;
}

/**
 * Executes a single policy-approved action via the tool registry.
 * The tool is looked up explicitly; an unknown tool never executes anything.
 */
async function executeAction(
  action: ProposedAction,
  context: ToolExecutionContext,
): Promise<ActionExecutionResult> {
  const mapping = getToolMapping(action.type);
  if (!mapping) {
    return {
      actionId: action.id,
      actionType: action.type,
      decision: "BLOCK",
      executed: false,
      reason: `Loại hành động không được hỗ trợ: ${action.type}`,
    };
  }

  const tool = toolRegistry.get(mapping.tool);
  if (!tool) {
    return {
      actionId: action.id,
      actionType: action.type,
      decision: "BLOCK",
      executed: false,
      reason: `Công cụ không được đăng ký: ${mapping.tool}`,
    };
  }

  // Build the tool input from the tool mapping + action parameters.
  // `operation` is deterministic; it is never taken from the LLM.
  const toolInput = buildToolInput(action, mapping.operation);

  let result: ToolResult<unknown>;
  try {
    result = await tool.execute(toolInput, context, false);
  } catch (error) {
    return {
      actionId: action.id,
      actionType: action.type,
      decision: "BLOCK",
      executed: false,
      reason: error instanceof Error ? error.message : "Lỗi thực thi công cụ",
    };
  }

  const notFound = mapping.tool === "menu" ? emptyMenuResult(result.error) : undefined;
  if (!result.success && !notFound) {
    return {
      actionId: action.id,
      actionType: action.type,
      decision: "BLOCK",
      executed: false,
      reason: result.error?.message ?? "Lỗi thực thi công cụ",
      data: result.error,
    };
  }

  return {
    actionId: action.id,
    actionType: action.type,
    decision: "ALLOW",
    executed: true,
    reason: "Đã thực hiện thành công.",
    data: notFound ?? result.data,
  };
}

function buildToolInput(
  action: ProposedAction,
  operation: string | null,
): Record<string, unknown> {
  const parameters = action.parameters ?? {};
  if (operation === null) {
    // Menu tool: the operation is derived from the action type, not the LLM.
    return { ...parameters, operation: menuOperationFor(action.type) };
  }
  // Cart tool: operation plus only the fields the cart tool consumes.
  return {
    operation,
    itemId: parameters.itemId ?? parameters.menuItemId,
    quantity: parameters.quantity,
    options: parameters.options,
  };
}

function menuOperationFor(actionType: ActionType): string {
  switch (actionType) {
    case "GET_MENU_ITEM":
      return "get_item";
    case "LIST_MENU":
      return "list_items";
    default:
      return "search";
  }
}

/** Composes the customer-facing reply from the model message + outcomes. */
/**
 * Stores the actions awaiting the customer's button confirmation, with a new
 * confirmation id, TTL and the cart/menu signatures the confirmation will be
 * checked against. Shared by the classic and the tool-agent paths.
 * `budgetVnd` is the budget the confirmation checks again (R-BUDGET-01);
 * `replacementSummary` marks an atomic WhatsApp item swap and is shown as is.
 */
/** Tìm đơn khách muốn huỷ và lưu đề xuất chờ nút xác nhận; không huỷ gì ở bước này. */
async function proposeOrderCancel(
  userId: string,
  sessionId: string,
  cancelRequest: NonNullable<ReturnType<typeof cancelOrderRequest>>,
): Promise<AgentCoreResult> {
  const orders = await services.orderService.getUserOrders(userId);
  const itemCounts = new Map<string, number>();
  for (const order of orders.filter((entry) => entry.status === "CONFIRMED")) {
    const detail = await services.checkoutService.detail(userId, order.id);
    itemCounts.set(order.id, (detail?.items ?? []).reduce((sum, item) => sum + item.quantity, 0));
  }
  const plan = planOrderCancel(cancelRequest, orders, itemCounts);
  if (plan.kind === "reply") return { reply: plan.reply, sessionId, actions: [], requiresConfirmation: false, execution: [] };
  const saved = await services.sessionService.getConversationContext(sessionId);
  await services.sessionService.saveConversationContext({
    sessionId,
    context: {
      ...saved?.context,
      pendingActions: [],
      pendingConfirmation: plan.confirmation,
      pendingCartSignature: null,
      pendingMenuSignature: null,
      pendingTaskBudgetVnd: null,
      pendingOrderCancel: plan.pending,
    },
    updatedAt: new Date().toISOString(),
  });
  return { reply: plan.reply, sessionId, actions: [], requiresConfirmation: true, pendingConfirmation: plan.confirmation, execution: [] };
}

/** Khách bấm xác nhận huỷ đơn: dùng một lần, kiểm đơn chưa đổi, rồi để CheckoutService kiểm chủ đơn và trạng thái. */
async function confirmOrderCancel(
  request: AgentRequest,
  sessionId: string,
  context: Record<string, unknown> | undefined,
  confirmation: PendingConfirmation,
  pending: NonNullable<ReturnType<typeof readPendingOrderCancel>>,
): Promise<AgentCoreResult> {
  const done = (reply: string): AgentCoreResult => ({ reply, sessionId, actions: [], requiresConfirmation: false, execution: [] });
  if (request.confirmationId !== confirmation.id)
    return {
      reply: "Đề xuất đã thay đổi ở tab khác. Hãy xem lại nội dung mới và xác nhận lần nữa.",
      sessionId,
      actions: [],
      requiresConfirmation: true,
      pendingConfirmation: confirmation,
      execution: [],
    };
  // Dùng một lần: xoá trước khi huỷ để bấm lặp không chạy lại.
  await services.sessionService.saveConversationContext({
    sessionId,
    context: { ...context, pendingActions: [], pendingConfirmation: null, pendingOrderCancel: null },
    updatedAt: new Date().toISOString(),
  });
  const order = (await services.orderService.getUserOrders(request.userId)).find((entry) => entry.id === pending.orderId);
  if (!order) return done("Mình không tìm thấy đơn này nữa, nên chưa huỷ gì.");
  if (order.status === "CANCELLED") return done(ORDER_CANCELLED_REPLY(order));
  if (order.status !== "CONFIRMED") return done(ORDER_CANCEL_TOO_LATE(order));
  if (order.updatedAt !== pending.orderUpdatedAt) return done("Đơn vừa thay đổi nên mình chưa huỷ. Bạn nhắn lại \"huỷ đơn\" để xem đề xuất mới nhé.");
  try {
    await services.checkoutService.cancel(request.userId, order.id);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "ORDER_LOCKED" || code === "ORDER_CONFLICT") return done(ORDER_CANCEL_TOO_LATE(order));
    throw error;
  }
  return done(ORDER_CANCELLED_REPLY(order));
}

async function storePendingProposal(
  sessionId: string,
  userId: string,
  pendingActions: ProposedAction[],
  options: { budgetVnd?: number | null; replacementSummary?: string } = {},
): Promise<PendingConfirmation | null> {
  const { budgetVnd = null, replacementSummary } = options;
  const latest = await services.sessionService.getConversationContext(sessionId);
  const view = pendingActions.length ? await services.cartService.getCartView(userId) : null;
  const pendingMenuSignature = pendingActions.length ? await proposalMenuSignature(pendingActions, replacementSummary !== undefined) : null;
  const pendingConfirmation: PendingConfirmation | null = pendingActions.length
    ? {
        id: randomUUID(),
        expiresAt: new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString(),
        summary: replacementSummary !== undefined ? [replacementSummary] : await describeActions(pendingActions, userId),
      }
    : null;
  await services.sessionService.saveConversationContext({
    sessionId,
    context: {
      ...latest?.context,
      pendingActions,
      pendingConfirmation,
      pendingCartSignature: view?.signature ?? null,
      pendingMenuSignature,
      // R-BUDGET-01: the confirmation checks the budget again against current prices.
      pendingTaskBudgetVnd: pendingActions.length ? budgetVnd : null,
    },
    updatedAt: new Date().toISOString(),
  });
  return pendingConfirmation;
}

/** Đề xuất khách tạo bằng nút trong kênh chat, và tổng giỏ nếu khách xác nhận; hoặc lý do server từ chối. */
type ButtonProposal = { pending: PendingConfirmation; cartTotal: number } | { refused: string };

/** Lượt bấm mới luôn thay đề xuất đang chờ, kể cả khi bị từ chối, để không còn đề xuất nào mà khách không thấy nút. */
async function refuseButton(userId: string, sessionId: string, refused: string): Promise<ButtonProposal> {
  await storePendingProposal(sessionId, userId, []);
  return { refused };
}

/** Phần chung sau khi biết khách bấm gì; người gọi đang giữ SHOP_ORDER_GATE. */
async function storeButtonProposal(userId: string, sessionId: string, actions: ProposedAction[], menu: MenuItem[]): Promise<ButtonProposal> {
  const execution = await executeProposedActions(actions, { userId, sessionId, confirmed: false });
  const rejected = execution.find((step) => step.decision !== "REQUIRE_CONFIRMATION");
  if (rejected) return refuseButton(userId, sessionId, rejected.reason);
  const cart = (await services.cartService.getCartView(userId))?.items ?? [];
  const cartTotal = projectedCartTotal(actions, cart, menu);
  if (cartTotal === null) return refuseButton(userId, sessionId, "Mỗi món tối đa 100 phần. Bạn hãy kiểm tra số lượng trong giỏ rồi thử lại.");
  // Bớt món luôn được phép, kể cả khi giỏ đang vượt ngân sách (R-BUDGET-01).
  const budgetVnd = await toolTurnBudget(userId, sessionId, "");
  const budget = budgetVnd === null ? null : budgetIncreaseCheck(budgetVnd, actions, cart, menu);
  if (budget?.violation) return refuseButton(userId, sessionId, budget.violation);
  const pending = await storePendingProposal(sessionId, userId, actions, { budgetVnd: budget?.raises ? budgetVnd : null });
  return pending ? { pending, cartTotal } : { refused: "Bạn chưa chọn món nào." };
}

/**
 * Món khách tự chọn bằng nút trong kênh chat. Cùng luật và cùng nút xác nhận với đề xuất của AI (R-CART-01…04,
 * R-SOLDOUT-01, R-BUDGET-01): chỉ lưu đề xuất, không đổi giỏ, không gọi model.
 */
export async function proposeMenuItems(
  userId: string,
  sessionId: string,
  items: { itemId: string; quantity: number }[],
): Promise<ButtonProposal> {
  return withUserLock(SHOP_ORDER_GATE, async () => {
    const menu = await services.menuService.getMenuItems();
    const unavailable = unavailableItems(items.map((item) => item.itemId), menu);
    if (unavailable.length) return refuseButton(userId, sessionId, soldOutNotice(unavailable, menu, "", "Giỏ hàng vẫn giữ nguyên."));
    return storeButtonProposal(userId, sessionId, items.map((item): ProposedAction => (
      { id: randomUUID(), type: "ADD_TO_CART", parameters: { ...item }, requiresConfirmation: true })), menu);
  });
}

/**
 * Khách bớt một dòng trong giỏ bằng nút: giữ lại `keep` phần, 0 là bỏ cả dòng. Nút này chỉ làm giỏ nhỏ đi: dòng đã mất, là của
 * giỏ khác, hoặc không còn nhiều hơn `keep` (nút của thẻ cũ) thì từ chối thay vì đoán.
 */
export async function proposeCartReduction(userId: string, sessionId: string, lineId: string, keep: number): Promise<ButtonProposal> {
  return withUserLock(SHOP_ORDER_GATE, async () => {
    const line = (await services.cartService.getCartView(userId))?.items.find((entry) => entry.id === lineId);
    if (!line || keep >= line.quantity) return refuseButton(userId, sessionId, "Giỏ hàng đã thay đổi. Bạn mở lại giỏ để xem nhé.");
    const action: ProposedAction = keep
      ? { id: randomUUID(), type: "UPDATE_CART", parameters: { itemId: lineId, quantity: keep }, requiresConfirmation: true }
      : { id: randomUUID(), type: "REMOVE_FROM_CART", parameters: { itemId: lineId }, requiresConfirmation: true };
    return storeButtonProposal(userId, sessionId, [action], await services.menuService.getMenuItems());
  });
}

/** Kiểm mã giảm giá với giỏ hiện tại (không ghi gì) và chỉ nơi nhập mã theo kênh. */
async function promotionHint(userId: string, code: string, platform: string): Promise<string> {
  const where = isChatAppChannel(platform)
    ? `Bạn nhập mã ở bước xem lại đơn: bấm “Chốt đơn”, khi thấy bản xem lại thì nhắn “mã ${code}”.`
    : "Bạn nhập mã ở ô “Mã giảm giá” trên trang thanh toán nhé.";
  const view = await services.cartService.getCartView(userId);
  if (!view?.items.length) return `Mình sẽ kiểm mã ${code} khi giỏ đã có món. ${where}`;
  try {
    const promotion = await services.promotionService.evaluate(code, view.cart.subtotal);
    const discount = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(promotion.discount);
    return `Mã ${promotion.code} (${promotion.title}) dùng được với giỏ hiện tại, giảm ${discount}. ${where}`;
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return `Mã ${code} chưa dùng được: ${error.message}`;
  }
}

function chatReplacement(input: string) {
  const message = input.trim().normalize("NFC");
  const swap = /^(?:đổi|doi)\s+([^,;?!\r\n]+?)\s+sang\s+([^,;?!\r\n]+?)\.?$/iu.exec(message);
  if (swap) return { source: swap[1], target: swap[2], strictNames: false };
  if (services.toolAgent || !(services.llmProvider instanceof MockLLMProvider)) return null;

  // “Thành 3” vẫn là đổi số lượng. Chữ số liền tên món như 7Up không phải số lượng.
  const parts = /^(?:đổi|doi)\s+([^,;?!\r\n]+?)\s+(?:thành|thanh)\s+([^,;?!\r\n]+?)[.!]?$/iu.exec(message);
  if (!parts) return null;
  const target = parts[2].replace(/\s+(?:nha|nhé|nhe|ạ)$/iu, "").replace(/\s+(?:giúp|giup) (?:mình|minh|em|tôi|toi)$/iu, "").trim();
  const parsed = prepareMockMessage(target);
  if (parsed.quantity !== undefined || parsed.multiple) return null;
  return { source: parts[1], target, strictNames: true };
}

async function proposeCartReplacement(
  userId: string,
  sessionId: string,
  sourceText: string,
  replacementText: string,
  budgetVnd: number | null,
  strictNames: boolean,
): Promise<AgentCoreResult> {
  const replyOnly = (reply: string): AgentCoreResult =>
    ({ reply, sessionId, requiresConfirmation: false, actions: [], execution: [] });
  const view = await services.cartService.getCartView(userId);
  if (!view?.items.length) return replyOnly("Giỏ của bạn đang trống. Bạn muốn thêm món gì?");
  const sourceMatch = resolveMenuMention(sourceText, view.items.map((line) => ({
    id: line.id, name: line.nameSnapshot, price: line.unitPrice, isActive: true, isAvailable: true,
  })));
  const source = sourceMatch.status === "resolved"
    ? view.items.find((line) => line.id === sourceMatch.items[0].id)
    : undefined;
  // Với “thành”, không suy ra món từ kích cỡ đơn lẻ hoặc kết quả sửa chính tả.
  if (!source || (strictNames && !(normalizeVietnamese(source.nameSnapshot) + " ").startsWith(normalizeVietnamese(sourceText) + " ")))
    return replyOnly("Bạn muốn đổi món nào trong giỏ? Hãy ghi tên và kích cỡ như trên giỏ nhé.");
  if (Object.keys(source.options ?? {}).length)
    return replyOnly("Món này có tuỳ chọn riêng. Bạn cần xoá dòng món rồi chọn món mới.");

  const menu = await services.menuService.getMenuItems();
  const targetMatch = resolveMenuMention(replacementText, menu);
  if (targetMatch.status === "unavailable")
    return replyOnly(soldOutNotice(unavailableItems(targetMatch.unavailable.map((item) => item.id), menu), menu, "", "Giỏ hàng vẫn giữ nguyên."));
  if (targetMatch.status !== "resolved" ||
      (strictNames && normalizeVietnamese(targetMatch.items[0].name) !== normalizeVietnamese(replacementText)))
    return replyOnly("Bạn muốn đổi sang món nào? Hãy ghi rõ tên và kích cỡ món thay thế nhé.");
  const target = targetMatch.items[0];
  if (target.id === source.menuItemId)
    return replyOnly("Món này đã có trong giỏ. Bạn muốn đổi sang món nào khác?");

  const actions: ProposedAction[] = [
    { id: randomUUID(), type: "REMOVE_FROM_CART", parameters: { itemId: source.id }, requiresConfirmation: true },
    { id: randomUUID(), type: "ADD_TO_CART", parameters: { itemId: target.id, quantity: source.quantity }, requiresConfirmation: true },
  ];
  const execution = await executeProposedActions(actions, { userId, sessionId, confirmed: false });
  const rejected = execution.find((step) => step.decision !== "REQUIRE_CONFIRMATION");
  if (rejected) return replyOnly(rejected.reason);
  const violation = taskBudgetViolation(budgetVnd, actions, view.items, menu);
  if (violation) return replyOnly(violation);
  const total = projectedCartTotal(actions, view.items, menu);
  if (total === null) return replyOnly("Mỗi món tối đa 100 phần. Bạn hãy kiểm tra số lượng trong giỏ rồi thử lại.");
  const money = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
  const pendingConfirmation = await storePendingProposal(sessionId, userId, actions, {
    budgetVnd,
    replacementSummary: `Đổi ${source.quantity} × ${source.nameSnapshot} sang ${source.quantity} × ${target.name}. Tổng giỏ sau khi đổi: ${money.format(total)}.`,
  });
  return { reply: "Bạn kiểm tra món thay thế rồi bấm xác nhận nhé.", sessionId, actions, execution, requiresConfirmation: true, pendingConfirmation };
}

async function executeCartReplacement(
  actions: ProposedAction[],
  view: CartView | null,
  context: ToolExecutionContext,
): Promise<ActionExecutionResult[]> {
  const [remove, add] = actions;
  const source = view?.items.find((line) => line.id === remove?.parameters.itemId);
  if (
    actions.length !== 2 || remove?.type !== "REMOVE_FROM_CART" || add?.type !== "ADD_TO_CART" ||
    !view || !source || add.parameters.quantity !== source.quantity || typeof add.parameters.itemId !== "string"
  ) {
    return [{ actionId: remove.id, actionType: remove.type, decision: "BLOCK", executed: false, reason: "Đề xuất đổi món đã thay đổi. Bạn hãy gửi lại yêu cầu." }];
  }
  for (const action of actions) {
    const policy = await services.policyEngine.evaluateAction(action, context);
    if (policy.decision !== "ALLOW")
      return [{ actionId: action.id, actionType: action.type, decision: "BLOCK", executed: false, reason: policy.reason }];
  }
  const target = await services.menuService.getMenuItemById(add.parameters.itemId);
  try {
    if (!target) throw new CartDomainError("ITEM_UNAVAILABLE", "Món thay thế hiện không có sẵn.");
    const updated = await services.cartService.replaceMenuItem(context.userId, source.id, target, view.signature);
    return [
      { actionId: remove.id, actionType: remove.type, decision: "ALLOW", executed: true, reason: "Đã đổi món trong giỏ." },
      {
        actionId: add.id, actionType: add.type, decision: "ALLOW", executed: true, reason: "Đã đổi món trong giỏ.",
        data: {
          cart: updated.cart,
          items: updated.items,
          message: `Đã đổi ${source.quantity} × ${source.nameSnapshot} sang ${source.quantity} × ${target.name}.`,
        },
      },
    ];
  } catch (error) {
    const reason = error instanceof CartDomainError ? error.message : "Chưa lưu được thay đổi. Bạn hãy kiểm tra giỏ rồi gửi lại yêu cầu.";
    return [{ actionId: add.id, actionType: add.type, decision: "BLOCK", executed: false, reason }];
  }
}

/**
 * R-BUDGET-01: the explicit total budget a customer stated binds the tool agent's proposals in later turns too, until an
 * order is placed after the budget was set or last confirmed against. A new explicit budget replaces the old one.
 * Stored in the shopping task, as the planning path does, so a confirmation and the storefront see the same budget.
 */
async function toolTurnBudget(userId: string, sessionId: string, message: string): Promise<number | null> {
  const saved = await services.sessionService.getConversationContext(sessionId);
  let task = readShoppingTask(saved?.context.shoppingTask);
  const stated = explicitTotalBudget(message);
  const now = new Date().toISOString();
  if (stated !== undefined) {
    if (task?.maxCartTotalVnd === stated) return stated;
    task = { id: task?.id ?? randomUUID(), maxCartTotalVnd: stated, selection: task?.selection ?? [], status: "planning", updatedAt: now };
  } else if (task && task.maxCartTotalVnd !== null) {
    const since = Date.parse(task.updatedAt);
    const ordered = (await services.orderService.getUserOrders(userId)).some((order) => Date.parse(order.createdAt) > since);
    if (!ordered) return task.maxCartTotalVnd;
    task = { ...task, maxCartTotalVnd: null, updatedAt: now };
  } else return null;
  await services.sessionService.saveConversationContext({
    sessionId,
    context: { ...saved?.context, shoppingTask: task },
    updatedAt: now,
  });
  return task.maxCartTotalVnd;
}

/** One customer turn through the tool-using agent, with tools bound to this customer. */
async function runToolAgent(
  agent: ToolAgent,
  message: string,
  conversation: ConversationTurn[],
  userId: string,
  sessionId: string,
  channel: "web" | ChatAppChannel,
  monitor: TurnMonitor,
): Promise<AgentCoreResult> {
  const [firstRead, categories] = await Promise.all([
    services.menuService.getMenuItems(),
    services.menuService.getCategories(),
  ]);
  const categoryName = new Map(categories.map((category) => [category.id, category.name]));
  let catalogItems = firstRead;
  let withCategory = catalogItems.map((item) => ({ ...item, categoryName: categoryName.get(item.categoryId) }));
  const menuWords = new Set(catalogItems.flatMap((item) => normalizeVietnamese(item.name).replace(/[^a-z0-9 ]/g, " ").split(" ").filter(Boolean)));
  // A turn takes several model calls (seconds). Staff can mark an item sold out meanwhile, so every tool reads the
  // catalog again instead of the copy from the start of the turn (one process, in-memory store: cheap).
  const readCatalog = async () => {
    catalogItems = await services.menuService.getMenuItems();
    withCategory = catalogItems.map((item) => ({ ...item, categoryName: categoryName.get(item.categoryId) }));
  };
  const budgetVnd = await toolTurnBudget(userId, sessionId, message);
  // Server rules that held back part of a proposal this turn (docs/business-rules.md), for the turn trace.
  const heldRules = new Set<string>();
  // The same for the latest proposal only, for the admin monitor.
  let lastHeld: MonitorRule[] = [];
  let pendingConfirmation: PendingConfirmation | null = null;
  let proposedActions: ProposedAction[] = [];
  let proposalExecution: ActionExecutionResult[] = [];
  // item_id → quantity the customer ordered by name and count in this message ("2 miếng gà rán" → 1 × "2 Miếng Gà Rán"),
  // as search_menu reported it (ordered_quantity).
  const orderedQuantities = new Map<string, number>();
  const deps: ToolAgentDeps = {
    channel,
    activeBudgetVnd: budgetVnd,
    async searchMenu(input) {
      await readCatalog();
      // "lipton M" (held-out v9) is searched as "lipton size m".
      const query = spellSizeLetter(input.query?.trim() ?? "");
      const wanted = input.category ? normalizeVietnamese(input.category) : "";
      const category = wanted ? categories.find((entry) => normalizeVietnamese(entry.name) === wanted)
        ?? categories.find((entry) => normalizeVietnamese(entry.name).includes(wanted)) : undefined;
      const all = input.category && !category ? [] : await services.menuService.searchMenuItemsForCustomer(query, {
        maxPrice: input.max_price, minPrice: input.min_price, sort: input.sort ?? "price_asc", categoryId: category?.id,
      });
      const candidates = query ? rankMenuCandidates(query, withCategory) : { unknownTokens: [] as string[], soldOut: [] as { name: string }[] };
      // HC-17 (run 02): "burger bò" found nothing, yet "bo" is a menu word ("Bơ"). With no hit, an accented word that no
      // item on sale has with those accents is a word not on the menu.
      const mismatched = query && all.length === 0 ? accentMismatches(query, withCategory) : [];
      const signals = { ...candidates, unknownTokens: [...candidates.unknownTokens, ...mismatched] };
      // "1 cơm gà rán" names the item "1 Cơm Gà Rán": compare names with a leading count dropped.
      // "lẻ" (sold singly) is not part of a name: "bánh trứng lẻ" names "1 Bánh Trứng" (HC-06); "Phi-lê" keeps its "le".
      const bare = (value: string) => normalizeVietnamese(value).replace(/^\d+\s+/, "").replace(/(?<!\bphi) le\b/g, "").trim();
      const noPrice = (value: string) => normalizeVietnamese(value).split(" ").filter((word) => !/\d/.test(word)).join(" ");
      // The model may shorten or misspell what the customer said ("gà rán" for "2 miếng gà rán",
      // "xô zone zã" for "xô zòn zã"), so names are also matched against the customer's own words.
      const said = ` ${normalizeVietnamese(message)} `;
      const inMessage = (name: string) => said.includes(` ${normalizeVietnamese(name)} `);
      // Held-out v8 (HO-217, HO-219): "pepsi size R" and "30 lon pepsi" name "Pepsi (Vừa)" and "Pepsi (Lon)" in other words.
      const sizedPhrase = (name: string) => {
        const sized = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(name);
        return sized ? sizedNamePhrases(normalizeVietnamese(sized[1]), sized[2]).find((phrase) => said.includes(` ${phrase} `)) : undefined;
      };
      const saidPhrase = (name: string) => inMessage(name) ? normalizeVietnamese(name) : sizedPhrase(name);
      const namesExactly = (name: string) => saidPhrase(name) !== undefined
        || (!!query && (normalizeVietnamese(name) === normalizeVietnamese(query) || bare(name) === bare(query)));
      const exactIds = new Set(all.filter((item) => namesExactly(item.name)).map((item) => item.id));
      // "lon pepsi khong duong" also contains "lon pepsi": an item named only through a size phrase gives way to another
      // exact item whose phrase in the message is longer and contains it.
      for (const item of all) {
        const phrase = inMessage(item.name) ? undefined : sizedPhrase(item.name);
        if (!phrase || !exactIds.has(item.id)) continue;
        if (all.some((other) => other !== item && exactIds.has(other.id) && (saidPhrase(other.name) ?? "").length > phrase.length
          && (saidPhrase(other.name) ?? "").includes(phrase))) exactIds.delete(item.id);
      }
      // Runs 5–6 (CV-20): "hai cái bánh trứng" made both "1 Bánh Trứng" and "4 Bánh Trứng" exact and the model
      // asked which one. When the customer states a count, only the portion with that count stays exact,
      // otherwise the single portion ("1 …", ordered N times). Without a stated count both stay exact.
      const portions = new Map<string, (typeof all)[number][]>();
      for (const item of all)
        if (exactIds.has(item.id) && leadingCount(item.name) !== undefined)
          portions.set(bare(item.name), [...(portions.get(bare(item.name)) ?? []), item]);
      for (const [name, items] of portions) {
        const wanted = items.length > 1 ? countSaidBefore(said, name, menuWords) : undefined;
        if (wanted === undefined) continue;
        const keep = items.find((item) => leadingCount(item.name) === wanted) ?? items.find((item) => leadingCount(item.name) === 1);
        if (keep) for (const item of items) if (item !== keep) exactIds.delete(item.id);
      }
      const isExact = (item: (typeof all)[number]) => exactIds.has(item.id);
      // Runs 2–7 (CV-20): with the item marked exact the model still asked "lẻ hay combo?". When the customer
      // orders ("lấy/cho/thêm …", not a question) with a count right before the name, the hit carries the
      // quantity to propose: "hai cái bánh trứng" → 2 × "1 Bánh Trứng", "4 cái bánh trứng" → 1 × "4 Bánh Trứng".
      const ordering = ORDER_WORDS.test(said) && !/ (?:khong|ko|hong|chua|ha) $/.test(said) && !message.trim().endsWith("?");
      const orderedQuantity = (item: (typeof all)[number]) => {
        if (!ordering || !isExact(item)) return undefined;
        const stated = countSaidBefore(said, bare(saidPhrase(item.name) ?? item.name), menuWords);
        const portion = leadingCount(item.name);
        if (stated === undefined) return undefined;
        return portion === undefined ? stated : portion === stated ? 1 : portion === 1 ? stated : undefined;
      };
      // HO-123, HO-146 (held-out v4/v5): for a group ("đi 6 người") the cheapest eight of many matches were all one-person
      // combos. Items made for several people now come first, still in the asked order. Not when the search names an item
      // exactly: "nhà có 3 đứa nhỏ, lấy 3 burger gà yo…" (held-out HO-56) orders those items, it does not ask for advice.
      const party = all.some(isExact) ? undefined : partySize(message);
      const forGroup = (item: (typeof all)[number]) => party !== undefined && servesGroup({ ...item, categoryName: categoryName.get(item.categoryId) });
      const ranked = [...all.filter(isExact), ...all.filter((item) => !isExact(item) && forGroup(item)), ...all.filter((item) => !isExact(item) && !forGroup(item))];
      const hit = (item: (typeof all)[number]) => {
        const ordered = orderedQuantity(item);
        if (ordered) orderedQuantities.set(item.id, ordered);
        return {
          id: item.id, name: item.name, price: item.price,
          category: categoryName.get(item.categoryId),
          description: item.description?.slice(0, 160),
          ...(isExact(item) ? { exact: true } : {}),
          ...(ordered ? { ordered_quantity: ordered } : {}),
          ...(forGroup(item) ? { for_group: true } : {}),
        };
      };
      // Removed items the customer or the query names, and what is on sale under the same name without
      // its price tag ("xô zòn zã 159k" → "Xô Zòn Zã 179K").
      const discontinuedItems = catalogItems.filter((item) => !item.isActive && (inMessage(item.name)
        || (!!query && (normalizeVietnamese(item.name) === normalizeVietnamese(query)
          || (noPrice(item.name) !== "" && noPrice(item.name) === noPrice(query))))));
      const discontinued = discontinuedItems.map((item) => item.name);
      const similarQuery = discontinuedItems.length ? noPrice(discontinuedItems[0].name)
        : query && all.length === 0 && noPrice(query) !== normalizeVietnamese(query) ? noPrice(query) : "";
      const similar = similarQuery
        ? (await services.menuService.searchMenuItemsForCustomer(similarQuery, { sort: "price_asc" })).slice(0, 5)
        : [];
      // HO-97 (held-out v3): a described product ("phô mai … chiên") found one or two items, none named exactly, so
      // items whose names miss one word of the search are offered too, under the same filters as the search.
      const filtered = (item: (typeof all)[number]) => (!category || item.categoryId === category.id)
        && (input.min_price === undefined || item.price >= input.min_price)
        && (input.max_price === undefined || item.price <= input.max_price);
      const near = query && all.length > 0 && all.length <= 2 && !all.some(isExact) && !signals.unknownTokens.length
        ? nearMenuItems(query, withCategory, new Set(all.map((item) => item.id))).filter(filtered)
        : [];
      // Held-out v4 (HO-115, HO-116): a search with words the menu does not have found nothing, yet two or more known
      // words describe items on sale ("bánh nướng nhân trứng" → Bánh Trứng, "canh rong biển" → Súp Rong Biển). The
      // words stay in notOnMenu ("cánh gà chiên nước mắm", HO-16, is not sold) and those items are offered next to it.
      const described = query && all.length === 0 && signals.unknownTokens.length
        ? describedMenuItems(query, withCategory, mismatched).filter(filtered)
        : [];
      return {
        items: ranked.slice(0, input.limit ?? 8).map(hit),
        ...(discontinued.length ? { discontinued } : {}),
        ...(similar.length ? { similar: similar.map(hit) } : {}),
        ...(near.length ? { near: near.map(hit) } : {}),
        ...(described.length ? { described: described.map(hit) } : {}),
        ...(party !== undefined && all.some(forGroup) ? {
          party: `Khách đặt cho ${party} người: món có for_group (combo nhóm, xô, món có từ 2 phần nước) được xếp trước. Gợi ý ưu tiên các món này cho vừa số người và ngân sách (có thể thêm món lẻ), nói giá từng món và tổng; totalMatches lớn hơn số món nhận được thì tra thêm theo category "Combo Nhóm" hoặc "Ưu Đãi".`,
        } : {}),
        // Why items matched a property the names do not show ("gà k xương" → Tender): CV-41, 08/12.
        ...(() => {
          const concepts = conceptNotes(`${query} ${message}`, ranked.slice(0, input.limit ?? 8));
          return concepts.length ? { concepts } : {};
        })(),
        totalMatches: all.length,
        notOnMenu: signals.unknownTokens,
        soldOut: signals.soldOut.map((item) => item.name),
        // With no hit, give the model the real menu groups so a suggestion comes from data, not memory.
        ...(all.length === 0 ? {
          categories: categories.map((entry) => entry.name),
          // HC-06 (run 01): no hit although every word is on the menu means the words do not combine, not that the
          // product is missing; the model said "KFC không bán bánh trứng lẻ". Only unknown words mean "not sold".
          note: described.length
            ? `Không món nào khớp đủ cả cụm này: ${[...new Map(signals.unknownTokens.map((word) => [normalizeVietnamese(word), word])).values()].map((word) => `"${word}"`).join(", ")} không có trong thực đơn, nhưng các từ còn lại khớp các món trong described. Khách có thể đang tả một trong các món này hoặc gọi bằng tên khác: nói rõ thực đơn không có đúng món khách nói, rồi giới thiệu món khớp lời tả nhất trong described (kèm giá) và hỏi có phải món khách muốn không. Không nói quán không có món nào như vậy, không nói món đó thuộc nơi khác.`
            : !query || signals.unknownTokens.length
            ?"Không có món nào khớp: KFC không bán món này. Muốn gợi ý món thay thế, gọi search_menu lại theo category và chỉ nhắc món có trong kết quả."
            : "Không có món nào khớp đúng cả cụm này, nhưng các từ đều có trong thực đơn: tra lại bằng tên món ngắn hơn (bỏ chữ phụ như lẻ, phần, cỡ) trước khi nói quán không bán.",
        } : all.some((item) => orderedQuantity(item)) ? {
          note: "Món có ordered_quantity là món khách đã gọi rõ tên và số lượng: gọi propose_cart_change ngay với đúng item_id và quantity = ordered_quantity, không hỏi lại lẻ hay combo, cỡ hay đồ uống.",
        } : all.some(isExact) ? {
          // Runs 2–5 (CV-20, CV-24): the item was marked exact, yet the model still asked "single or combo?".
          note: "Món có exact: true trùng tên khách gọi. Khách muốn đặt thì đề xuất luôn với số lượng khách nói (không nói thì 1), không hỏi thêm combo hay đồ uống. Số đầu tên món là số miếng trong một phần (\"1 Bánh Trứng\", \"4 Bánh Trứng\"): khách nói N cái thì lấy phần đúng N nếu có, không thì lấy phần \"1 …\" với quantity N.",
        } : near.length ? {
          note: "Ít món khớp đủ mọi từ đã tra. near là món có tên khớp gần đủ (thiếu một từ): nếu khách đang tả món bằng lời, đọc tên và mô tả trong items và near rồi trả lời theo món khớp lời tả nhất (nói đủ các cỡ/loại và giá của món đó); không chắc thì hỏi lại kèm lựa chọn có thật.",
        } : {}),
      };
    },
    async viewCart() {
      const view = await services.cartService.getCartView(userId);
      const lines = (view?.items ?? []).map((line) => ({
        item_id: line.menuItemId, name: line.nameSnapshot, quantity: line.quantity,
        unit_price: line.unitPrice, subtotal: line.unitPrice * line.quantity,
      }));
      return { lines, total: lines.reduce((sum, line) => sum + line.subtotal, 0) };
    },
    async recentOrders() {
      await readCatalog();
      // Only this customer's orders; each line is checked against today's catalog so the model never
      // re-offers a removed item or an old price. No name, phone or address leaves the order.
      const orders = (await services.orderService.getUserOrders(userId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 3);
      const result = await Promise.all(orders.map(async (order) => ({
        order_code: "#" + order.id.slice(-8).toUpperCase(),
        placed_at: order.createdAt,
        status: order.status,
        ...(order.fulfillment ? { fulfillment: order.fulfillment } : {}),
        lines: (await services.orderService.getOrderItems(order.id)).slice(0, 20).map((line) => {
          const item = catalogItems.find((entry) => entry.id === line.menuItemId);
          const category = item ? categoryName.get(item.categoryId) : undefined;
          const base = { item_id: line.menuItemId, quantity: line.quantity, ...(category ? { category } : {}) };
          if (!item || !item.isActive) return { ...base, name: item?.name ?? line.nameSnapshot, status: "discontinued" as const };
          if (!item.isAvailable) return { ...base, name: item.name, status: "sold_out" as const };
          return { ...base, name: item.name, status: "available" as const, price: item.price, ...(item.price !== line.unitPrice ? { price_changed: true } : {}) };
        }),
      })));
      return {
        orders: result,
        note: result.length
          ? "Giá là giá hiện tại. Đặt lại = propose_cart_change các món available; khách phải bấm “Xác nhận thao tác”."
          : "Khách chưa có đơn nào.",
      };
    },
    heldBy: () => lastHeld,
    async proposeChanges(requested: CartChange[]) {
      lastHeld = [];
      await readCatalog();
      const cartLines = (await services.cartService.getCartView(userId))?.items ?? [];
      // Runs 6–9: an id spelled from the item's name ("mi-y-ga-vien") maps back when it names exactly one
      // catalog item (additions) or one cart line (edits); anything else stays and is reported as a wrong id.
      const catalogNames = catalogItems.map((item) => ({ id: item.id, name: item.name }));
      const cartNames = cartLines.flatMap((line) => [{ id: line.id, name: line.id }, { id: line.menuItemId, name: line.nameSnapshot }]);
      const onSale = catalogItems.filter((item) => item.isActive && item.isAvailable).map((item) => ({ id: item.id, name: item.name }));
      let resolvedIds = 0;
      const separate = requested.map((change) => {
        // Run 12 (CV-03#2): "Pepsi Đại/Lon" after "lon nha" names the size of exactly one close item: that item.
        const resolved = change.item_id && (resolveItemId(change.item_id, change.action === "add" ? catalogNames : cartNames)
          ?? (change.action === "add" ? resolveBySaidVariant(change.item_id, message, onSale) : undefined));
        if (!resolved || resolved === change.item_id) return change;
        resolvedIds++;
        return { ...change, item_id: resolved };
      });
      // Additions of the same item are one line (HO-269), so every check below sees the real total.
      const changes = foldChanges(separate, cartLines);
      if (resolvedIds && process.env.TOOL_AGENT_DEBUG === "1") console.info("tool_agent_item_id_resolved", resolvedIds);
      // Run 10 (CV-03#2): after a list of Pepsi sizes the customer said "lon nha" and the model copied the id of
      // Pepsi (Vừa). An addition whose size the customer did not name, while they named the size of exactly one
      // item with the same base name, is held back and the model gets the right id.
      const wrongSize = changes.flatMap((change) => {
        const item = change.action === "add" ? catalogNames.find((entry) => entry.id === change.item_id) : undefined;
        const meant = item ? variantMismatch(item, message, onSale) : undefined;
        return item && meant ? [{ change, item, meant }] : [];
      });
      // Run 17 (CV-42): "2 miếng gà rán" was found as 1 × "2 Miếng Gà Rán" and proposed as 2 × (4 pieces). The reply
      // check caught it, but its one retry was used, so the fallback showed the wrong proposal. The whole proposal is
      // held back here instead: nothing half right waits behind the button, and the model fixes it on its next call.
      const wrongQuantity = changes.flatMap((change) => {
        const ordered = change.action === "add" && change.item_id ? orderedQuantities.get(change.item_id) : undefined;
        const item = ordered !== undefined ? catalogNames.find((entry) => entry.id === change.item_id) : undefined;
        // Above the limit the policy's own reason is the useful one, not "the customer ordered N".
        return item && ordered !== undefined && change.quantity !== ordered && (change.quantity ?? 1) <= MAX_ACTION_QUANTITY ? [{ item, ordered, proposed: change.quantity }] : [];
      });
      // Held-out v5, HO-153: "cho 2 combo 1 miếng gà" was proposed as 2 × Combo 1 Miếng Gà plus 1 × "1 Miếng Gà Rán".
      // An addition the customer only "named" with words of another item they ordered by its full name is held back.
      const partOfName = changes.flatMap((change) => {
        const item = change.action === "add" ? catalogNames.find((entry) => entry.id === change.item_id) : undefined;
        const named = item ? partOfNamedItem(item, message, onSale) : undefined;
        return item && named ? [{ change, item, named }] : [];
      });
      // An addition of an item staff marked sold out (perhaps after this turn's search): held back with its name and
      // close items on sale, instead of the policy's generic "không có sẵn" that does not say which item.
      const soldOut = changes.flatMap((change) => {
        const [entry] = change.action === "add" && change.item_id ? unavailableItems([change.item_id], catalogItems) : [];
        return entry ? [{ change, entry }] : [];
      });
      // The cart refuses more than 100 of one item, or an edit of a line that is gone, when the button is pressed; say so
      // now instead of offering a button that fails. Changes held back above are never carried out, so they do not count.
      const { overLimit, emptied } = walkChanges(changes.filter((change) => ![...wrongSize, ...partOfName, ...soldOut]
        .some((entry) => entry.change === change)), cartLines);
      const nameOf = (id?: string) => (cartLines.find((line) => line.id === id || line.menuItemId === id)?.nameSnapshot
        ?? catalogNames.find((item) => item.id === id)?.name ?? String(id));
      const held = (change: CartChange) => wrongQuantity.length > 0 || wrongSize.some((entry) => entry.change === change)
        || partOfName.some((entry) => entry.change === change) || soldOut.some((entry) => entry.change === change)
        || overLimit.some((entry) => entry.change === change) || emptied.includes(change);
      const actions: ProposedAction[] = changes.filter((change) => !held(change)).map((change) => ({
        id: randomUUID(),
        type: change.action === "add" ? "ADD_TO_CART" : change.action === "set_quantity" ? "UPDATE_CART"
          : change.action === "remove" ? "REMOVE_FROM_CART" : "CLEAR_CART",
        parameters: change.action === "clear" ? {} : { itemId: change.item_id, ...(change.quantity ? { quantity: change.quantity } : {}) },
        requiresConfirmation: true,
      }));
      let execution = await executeProposedActions(actions, { userId, sessionId, confirmed: false });
      let pending = actions.filter((action) =>
        execution.some((row) => row.actionId === action.id && row.decision === "REQUIRE_CONFIRMATION"));
      // Run 7 (CV-02#3): the model proposed "xoá toàn bộ giỏ" on an empty cart, taking an unconfirmed proposal for cart
      // content. Such a clear is dropped and the model is told why, unless an addition that goes ahead comes before it:
      // "add 2, clear, add 1" leaves 1.
      const idleClears = new Set(cartLines.length ? [] : pending.filter((action, i) => action.type === "CLEAR_CART"
        && !pending.slice(0, i).some((earlier) => earlier.type === "ADD_TO_CART")).map((action) => action.id));
      if (idleClears.size) {
        pending = pending.filter((action) => !idleClears.has(action.id));
        execution = execution.filter((row) => !idleClears.has(row.actionId));
      }
      // R-BUDGET-01: a proposal that raises the cart above the customer's budget is held back; the model gets the totals.
      const budget = budgetVnd === null || !pending.length ? null : budgetIncreaseCheck(budgetVnd, pending, cartLines, catalogItems);
      if (soldOut.length) heldRules.add("R-SOLDOUT-01");
      lastHeld = [
        ...(soldOut.length ? ["R-SOLDOUT-01" as const] : []),
        ...(budget?.violation ? ["R-BUDGET-01" as const] : []),
        ...(overLimit.length || execution.some((row) => row.reason === QUANTITY_LIMIT_REASON) ? ["R-CART-04" as const] : []),
      ];
      if (budget?.violation) {
        heldRules.add("R-BUDGET-01");
        const held = new Set(pending.map((action) => action.id));
        execution = execution.map((row) => held.has(row.actionId)
          ? { ...row, decision: "BLOCK" as const, executed: false, reason: budget.violation as string } : row);
        pending = [];
      }
      // An id that is not in the catalog is a copying mistake, not a sold-out item: say so, or the model tells
      // the customer the product is out of stock.
      const unknownIds = changes.filter((change) => change.action === "add" && change.item_id
        && !catalogItems.some((item) => item.id === change.item_id)).map((change) => change.item_id);
      const blocked = [
        ...(!changes.length ? ["Các thao tác trong đề xuất triệt tiêu nhau (thêm rồi bỏ cùng món) nên giỏ không đổi và không có gì để khách xác nhận."] : []),
        ...(idleClears.size ? ["Giỏ đang trống nên không có gì để xoá: đề xuất khách chưa bấm xác nhận không nằm trong giỏ, và đề xuất mới tự thay đề xuất cũ. Chỉ đề xuất thêm món khách muốn."] : []),
        ...wrongSize.map(({ item, meant }) => `Khách vừa nói cỡ của "${meant.name}" (item_id=${meant.id}), không phải "${item.name}": chưa đề xuất món này; gọi lại propose_cart_change với đúng item_id đó.`),
        ...partOfName.map(({ item, named }) => `Khách không gọi "${item.name}": các chữ đó nằm trong tên "${named.name}" khách đã gọi, không phải món riêng. Chưa đề xuất "${item.name}"; chỉ nói về các món khách gọi.`),
        ...overLimit.map(({ change, inCart, planned }) => cartLimitReason(nameOf(change.item_id), inCart, planned)),
        // Removing a line that is already gone needs no word: the result is what the customer asked for.
        ...emptied.filter((change) => change.action === "set_quantity").map((change) => `"${nameOf(change.item_id)}" đã bị bỏ khỏi giỏ ở thao tác trước trong cùng đề xuất nên không đổi số lượng được nữa. Muốn ${change.quantity} phần thì chỉ thêm một lần với đúng số đó.`),
        ...soldOut.map(({ entry }) => {
          const close = alternativesFor([entry], catalogItems);
          return `"${entry.name}" ${entry.reason === "sold_out" ? "đang tạm hết" : "đã ngừng bán"}: chưa đề xuất món này. Nói rõ với khách`
            + (close.length ? `; món gần giống đang bán: ${close.map((item) => `${item.name} (item_id=${item.id})`).join("; ")}. Chỉ đề xuất món thay khi khách chọn.` : ".");
        }),
        ...wrongQuantity.map(({ item, ordered, proposed }) => `Khách gọi ${ordered} × "${item.name}" (ordered_quantity; số đầu tên món đã là số miếng trong một phần), không phải ${proposed}: chưa đề xuất gì. Gọi lại propose_cart_change với đủ các món, "${item.name}" quantity = ${ordered}.`),
        ...unknownIds.map((id) => {
          // Close names with their real ids, so the next call can fix the proposal without another search.
          const close = similarItems(String(id), catalogItems.filter((item) => item.isActive && item.isAvailable));
          return `item_id "${id}" không có trong catalog (mã sai, KHÔNG phải món hết hàng): `
            + (close.length ? `món gần tên nhất: ${close.map((item) => `${item.name} (item_id=${item.id})`).join("; ")}. Chọn đúng món khách muốn rồi gọi lại; không chắc thì tra search_menu.` : "lấy đúng item_id từ kết quả search_menu rồi gọi lại.");
        }),
        // An edit whose id matches no cart line: list the lines with their ids (run 9, CV-09#5).
        ...(changes.some((change) => (change.action === "remove" || change.action === "set_quantity") && change.item_id
          && !cartLines.some((line) => line.id === change.item_id || line.menuItemId === change.item_id))
          ? [cartLines.length
            ? `Giỏ hiện có: ${cartLines.map((line) => `${line.quantity} × ${line.nameSnapshot} (item_id=${line.menuItemId})`).join("; ")}. Đổi hoặc bỏ món phải dùng đúng item_id của dòng đó.`
            : "Giỏ đang trống: không có món nào để đổi hay bỏ."]
          : []),
        ...execution.filter((row) => row.decision === "BLOCK").map((row) => row.reason ?? "Không thực hiện được."),
      ];
      // The latest proposal in a turn replaces earlier ones, as a new request does.
      pendingConfirmation = await storePendingProposal(sessionId, userId, pending, { budgetVnd: budget?.raises ? budgetVnd : null });
      proposedActions = pending;
      proposalExecution = execution;
      // Product names in the proposal (catalog id for additions, cart line for edits), for the reply check.
      const lines = pending.length ? (await services.cartService.getCartView(userId))?.items ?? [] : [];
      const items = pending.flatMap((action) => {
        const id = String(action.parameters.itemId ?? "");
        const name = catalogItems.find((item) => item.id === id)?.name
          ?? lines.find((line) => line.id === id || line.menuItemId === id)?.nameSnapshot;
        return name ? [name] : [];
      });
      return {
        status: pending.length ? "awaiting_customer_confirmation" : "blocked",
        summary: pendingConfirmation?.summary ?? [],
        items,
        total: pending.length ? totalAfterChanges(pending, cartLines, catalogItems) : undefined,
        blocked,
        // Storing an empty proposal cleared any earlier one: the customer has nothing to confirm now.
        // 08/12 (CV-42, twice, and the browser test): right after this result Haiku wrote "đã thêm …", so the result
        // says the cart has not changed. Runs 16–17: a longer note with wording rules here came with 9–10 empty
        // replies per run (2 in run 13); the wording rules stay in the prompt, the note states the fact only.
        note: pending.length
          ? "Đề xuất đang chờ khách bấm “Xác nhận thao tác”; giỏ chưa thay đổi."
          : "Không có đề xuất nào đang chờ (đề xuất trước, nếu có, đã bị huỷ). Không nhắc khách bấm nút; sửa lại rồi gọi propose_cart_change lần nữa hoặc nói rõ cho khách.",
      };
    },
    officialInfo(topic) {
      const url = topic === "allergens" ? officialKfcSources.allergens : officialKfcSources.restaurants;
      const note = topic === "allergens"
        ? "Bảng thành phần dị ứng do KFC công bố. Không suy đoán thành phần; khách cần tự kiểm tra và xác nhận với KFC."
        : topic === "opening_hours"
          ? "Giờ mở cửa khác nhau theo từng nhà hàng; khách xem tại trang hệ thống nhà hàng."
          : "Danh sách và địa chỉ nhà hàng KFC.";
      return { topic, url, note };
    },
    async hasPendingProposal() {
      const stored = (await services.sessionService.getConversationContext(sessionId))?.context as
        { pendingConfirmation?: { expiresAt?: string } | null } | undefined;
      const expiresAt = Date.parse(stored?.pendingConfirmation?.expiresAt ?? "");
      return Number.isFinite(expiresAt) && expiresAt > Date.now();
    },
    async catalog() {
      await readCatalog();
      return catalogItems.map((item) => ({ id: item.id, name: item.name, price: item.price, available: item.isActive && item.isAvailable, retired: !item.isActive, category: categoryName.get(item.categoryId) }));
    },
  };
  const versions = () => ({
    modelId: services.localModel ? services.localModel.modelId || null : process.env.BEDROCK_MODEL_ID ?? null,
    semanticVersion: SEMANTIC_VERSION,
    catalogVersion: catalogFingerprint({ categories, items: catalogItems }).slice(0, 12),
  });
  const observe = (trace: ToolAgentTrace) => {
    monitor.steps.push(...trace.steps);
    monitor.tech = { calls: trace.calls, inputTokens: trace.inputTokens, outputTokens: trace.outputTokens, promptSha256: trace.promptSha256, ...versions() };
  };
  try {
    const result = await agent.run(message, conversation, deps);
    observe(result.trace);
    // Trace has counts, versions, tool names and rule codes only: never prompt or message text, and no customer id.
    console.info("tool_agent_turn", JSON.stringify({
      ...result.trace,
      aiProvider: (process.env.AI_PROVIDER || "mock").toLowerCase(),
      ...versions(),
      heldRules: [...heldRules],
    }));
    return {
      reply: result.reply,
      sessionId,
      actions: proposedActions,
      requiresConfirmation: !!pendingConfirmation,
      pendingConfirmation,
      execution: proposalExecution,
      productIds: result.referencedIds,
      ...(result.declined ? { declined: result.declined } : {}),
      ...(unresolvedOutcome(result.trace.outcome) ? { unresolved: true } : {}),
      ...(result.channelRequest ? { channelRequest: result.channelRequest } : {}),
    };
  } catch (error) {
    const { trace, failureCode } = error as { trace?: ToolAgentTrace; failureCode?: LLMError["code"] };
    if (trace) observe(trace);
    else monitor.steps.push(serverStep("model_error", false));
    console.error("tool_agent_failure", error instanceof Error ? error.name : "unknown", trace ? JSON.stringify(trace) : "");
    return {
      reply: failureCode ? FAILURE_REPLIES[failureCode] : "Xin lỗi, hệ thống AI đang gặp sự cố. Vui lòng thử lại sau.",
      failureCode: failureCode ?? "AI_UNAVAILABLE",
      sessionId, actions: [], requiresConfirmation: false, execution: [],
    };
  }
}

function composeReply(
  agentResponse: AgentResponse,
  execution: ActionExecutionResult[],
): string {
  const types = agentResponse.actions.map((action) => action.type);
  const businessMessage = types.some((type) => getToolMapping(type)?.mutating)
    ? ""
    : types.some((type) =>
          ["SEARCH_MENU", "LIST_MENU", "GET_MENU_ITEM"].includes(type),
        )
      ? "Đây là kết quả mình vừa tra trong thực đơn."
      : types.includes("VIEW_CART")
        ? "Giỏ hàng hiện tại của bạn:"
        : agentResponse.message;
  // Model prose is not proof of a mutation or an authoritative menu price.
  const lines: string[] = businessMessage ? [businessMessage] : [];
  // A swap can return a cart after each step. Keep the action messages, but
  // show items and total only for the last cart the server actually returned.
  const finalCartStep = execution.findLast(({ executed, data }) =>
    executed && data !== null && typeof data === "object" && "cart" in data,
  );

  for (const entry of execution) {
    if (entry.executed) {
      const message = formatToolResult(entry.data, entry === finalCartStep);
      if (message) lines.push(message);
      continue;
    }
    if (entry.decision === "REQUIRE_CONFIRMATION") {
      lines.push("Nhấn “Xác nhận thao tác” để tiếp tục.");
      continue;
    }
    // BLOCK: always explain, never claim the action happened.
    lines.push(`Mình chưa thể thực hiện: ${entry.reason}`);
  }

  return lines.join("\n");
}

function formatToolResult(data: unknown, showCart: boolean): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const result = data as {
    message?: string;
    item?: { name?: string; price?: number } | null;
    items?: Array<{
      name?: string;
      price?: number;
      nameSnapshot?: string;
      quantity?: number;
      subtotal?: number;
    }>;
    cart?: { total: number } | null;
  };
  if (result.cart && !showCart) return result.message;
  const money = (value: number) =>
    new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
    }).format(value);
  const lines = result.message ? [result.message] : [];
  if (result.item?.name)
    lines.push(`${result.item.name}: ${money(result.item.price ?? 0)}`);
  const displayedItems = result.cart
    ? (result.items ?? [])
    : (result.items ?? []).slice(0, 6);
  for (const item of displayedItems) {
    if (item.nameSnapshot !== undefined) {
      lines.push(
        `${item.quantity} × ${item.nameSnapshot}: ${money(item.subtotal ?? 0)}`,
      );
    } else if (item.name !== undefined) {
      lines.push(`${item.name}: ${money(item.price ?? 0)}`);
    }
  }
  if (!result.cart && (result.items?.length ?? 0) > 6)
    lines.push(
      `Còn ${(result.items?.length ?? 0) - 6} món khác. Bạn có thể nói tên món hoặc khoảng giá để mình lọc tiếp.`,
    );
  if (result.cart) lines.push(`Tổng cộng: ${money(result.cart.total)}`);
  return lines.length ? lines.join("\n") : undefined;
}

/** Reads recent conversation turns stored on the session. */
async function loadConversation(
  sessionId: string,
): Promise<ConversationTurn[]> {
  try {
    const context =
      await services.sessionService.getConversationContext(sessionId);
    const turns = context?.context?.turns;
    if (!Array.isArray(turns)) return [];
    return turns.filter(
      (turn): turn is ConversationTurn =>
        !!turn &&
        typeof turn === "object" &&
        typeof (turn as ConversationTurn).content === "string" &&
        ["user", "assistant", "system"].includes(
          (turn as ConversationTurn).role,
        ),
    );
  } catch {
    return [];
  }
}

/** Persists the recent turns so the next request has conversation context. */
export async function persistConversation(
  sessionId: string,
  turns: ConversationTurn[],
): Promise<void> {
  try {
    const saved =
      await services.sessionService.getConversationContext(sessionId);
    const previous = await loadConversation(sessionId);
    await services.sessionService.saveConversationContext({
      sessionId,
      context: { ...saved?.context, turns: [...previous, ...turns].slice(-10) },
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Failed to persist conversation context:", error);
  }
}

/** Added products need their own price/name binding even if the cart is empty. */
async function proposalMenuSignature(
  actions: ProposedAction[],
  replacement = false,
): Promise<string> {
  const ids = [
    ...new Set(
      actions
        .filter((action) => action.type === "ADD_TO_CART")
        .map((action) =>
          String(
            action.parameters.itemId ?? action.parameters.menuItemId ?? "",
          ),
        ),
    ),
  ].sort();
  const products = await Promise.all(
    ids.map(async (id) => {
      const item = await services.menuService.getMenuItemById(id);
      return item
        ? [id, item.name, item.price, item.isActive, item.isAvailable]
        : [id, null];
    }),
  );
  const digest = createHash("sha256").update(JSON.stringify(products)).digest("hex");
  return replacement ? REPLACEMENT_SIGNATURE_PREFIX + digest : digest;
}

async function describeActions(
  actions: ProposedAction[],
  userId: string,
): Promise<string[]> {
  const view = await services.cartService.getCartView(userId);
  const money = (value: number) =>
    new Intl.NumberFormat("vi-VN", {
      style: "currency",
      currency: "VND",
    }).format(value);
  const lines = await Promise.all(
    actions.map(async (action) => {
      const id = String(
        action.parameters.itemId ?? action.parameters.menuItemId ?? "",
      );
      const quantity = Number(action.parameters.quantity ?? 1);
      if (action.type === "ADD_TO_CART") {
        const item = await services.menuService.getMenuItemById(id);
        return `Thêm ${quantity} × ${item?.name ?? id}: ${money((item?.price ?? 0) * quantity)}`;
      }
      const line = view?.items.find(
        (item) => item.id === id || item.menuItemId === id,
      );
      if (action.type === "UPDATE_CART")
        return `Đổi ${line?.nameSnapshot ?? id} thành ${quantity} phần: ${money((line?.unitPrice ?? 0) * quantity)}`;
      if (action.type === "REMOVE_FROM_CART")
        return `Xoá ${line?.nameSnapshot ?? id} khỏi giỏ hàng`;
      return "Xoá toàn bộ món trong giỏ hàng";
    }),
  );
  // R-CART-07 (B3): a large quantity is still allowed up to MAX_ACTION_QUANTITY, with one warning line next to the button.
  const largest = Math.max(0, ...actions
    .filter((action) => action.type === "ADD_TO_CART" || action.type === "UPDATE_CART")
    .map((action) => Number(action.parameters.quantity ?? 1)));
  return largest >= LARGE_QUANTITY_FROM ? [...lines, largeQuantityNote(largest)] : lines;
}

function buildUserPrompt(message: string): string {
  // History is already passed as provider conversation turns. Keep the latest
  // customer message separate instead of duplicating the entire conversation.
  return `Tin nhắn hiện tại: ${message}\nPhân tích ý định và chỉ trả JSON theo schema.\nUSER_MESSAGE_JSON:${JSON.stringify(message)}`;
}
