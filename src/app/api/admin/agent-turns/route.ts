import { NextResponse } from "next/server";
import { adminApi } from "@/lib/server/admin-api";
import { services } from "@/lib/agent/agent-core";
import { listAgentTurns, type AgentTurnFeed } from "@/lib/agent/turn-log";

/** Tab Giám sát AI: các lượt gần nhất, chỉ đọc. Không có lời khách hay thông tin liên hệ (xem turn-log.ts). */
export async function GET(request: Request) {
  return adminApi(request, async () => {
    const feed: AgentTurnFeed = { active: services.toolAgent !== null, turns: listAgentTurns() };
    return NextResponse.json(feed);
  });
}
