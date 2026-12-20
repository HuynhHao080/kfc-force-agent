import { NextResponse } from "next/server";
import { resolvePersistenceDriver } from "@/lib/db/repositories/repositories";
import { kfcCatalogEnabled, kfcPurchaseAssistantEnabled } from "@/lib/purchase-mode";
import { whatsappTokenStatus } from "@/lib/channels/whatsapp/token-status";
export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      service: "Force Agent Demo",
      version: "0.2.0",
      phase: kfcPurchaseAssistantEnabled() ? "purchase-assistant" : "graduation-demo",
      mode: kfcPurchaseAssistantEnabled() ? "kfc-assistant" : "demo",
      catalog: kfcCatalogEnabled() ? "kfc" : "demo",
      aiProvider: (process.env.AI_PROVIDER || "mock").toLowerCase(),
      persistence: resolvePersistenceDriver(),
      // C-SEC-3: "invalid" sau lỗi 190 (token WhatsApp hết hạn hoặc bị thu hồi); "unknown" khi chưa gửi tin nào.
      whatsappToken: whatsappTokenStatus().state,
      cloudVerified: false,
      paymentsEnabled: false,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
