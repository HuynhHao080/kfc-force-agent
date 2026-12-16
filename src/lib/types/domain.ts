import type { PendingConfirmation } from "@/lib/agent/confirmation";
import { ActionExecutionResult, ProposedAction } from "@/lib/types/agent";

export type OrderStatus =
  | "BROWSING"
  | "SELECTING"
  | "CART_EDITING"
  | "ORDER_REVIEW"
  | "WAITING_CONFIRMATION"
  | "CONFIRMED"
  | "SUBMITTED"
  | "PREPARING"
  | "COMPLETED";

export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export interface Session {
  id: string;
  userId: string;
  platform: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system";
  content: string;
  createdAt: string;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  categoryId: string;
  basePrice: number;
  imageUrl?: string;
  available: boolean;
}

export interface Order {
  id: string;
  userId: string;
  cartId: string;
  status: OrderStatus;
  totalAmount: number;
  discountAmount: number;
  deliveryFee: number;
  finalAmount: number;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  orderId: string;
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface ChatRequest {
  selectedProduct?: { itemId: string; quantity: number };
  platform: string;
  userId: string;
  sessionId: string;
  message: string;
  /**
   * Explicit confirmation of the previously proposed mutation.
   * A boolean only — never inferred from message text or identifiers.
   */
  confirm?: boolean;
  confirmationId?: string;
}

export interface ChatResponse {
  plan?: import("@/lib/agent/plan-summary").AgentPlanSummary;
  failureCode?: import("./assistant-status").ChatFailureCode;
  products?: import("./chat-product").ChatProduct[];
  ai?: import("@/lib/agent/read-only/contract").ReadOnlyTrace;
  reply: string;
  sessionId: string;
  actions: ProposedAction[];
  requiresConfirmation: boolean;
  pendingConfirmation?: PendingConfirmation | null;
  execution: ActionExecutionResult[];
  /** Populated instead of `reply` when the request is a controlled failure. */
  error?: string;
  /** Off-topic request answered with the fixed OFF_TOPIC sentence (C-AI-2, docs/compliance.md). */
  declined?: "off_topic";
  /** The agent could not give a usable answer this turn (C-WA-6b). */
  unresolved?: boolean;
  /** WhatsApp: the customer asked for staff, to stop messages or to erase their data (C-WA-3, C-WA-6, C-DP-3). */
  channelRequest?: "human" | "stop" | "erase";
}
