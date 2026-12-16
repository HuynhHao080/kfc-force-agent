import { NextResponse } from "next/server";
import { readCustomer } from "@/lib/server/customer-identity";
import {
  ApiError,
  assertExpectedOwner,
  assertSameOrigin,
  errorResponse,
} from "@/lib/server/api";
import { readAgentRun } from "@/lib/agent/run-status";

export async function GET(request: Request) {
  try {
    assertSameOrigin(request);
    if (new URL(request.url).search)
      throw new ApiError(400, "Yêu cầu tiến độ không hợp lệ.");
    const owner = await readCustomer();
    if (!owner)
      throw new ApiError(401, "Phiên đã hết hạn. Vui lòng tải lại trang.");
    assertExpectedOwner(request, owner);
    // Read transient public activity without waiting for the chat's user lock.
    return NextResponse.json(
      { run: readAgentRun(owner) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
