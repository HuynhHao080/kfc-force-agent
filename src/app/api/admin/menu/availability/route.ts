import { NextResponse } from "next/server";
import { adminApi, requireAdminSession } from "@/lib/server/admin-api";
import { ApiError, readJson } from "@/lib/server/api";
import { services } from "@/lib/agent/agent-core";
import { adminAvailabilitySchema } from "@/lib/validation/admin";

/** Bếp báo "Hết món" hoặc "Có lại": chỉ đổi cờ còn món, các trường khác của món giữ nguyên. */
export async function PATCH(request: Request) {
  return adminApi(request, async () => {
    const input = adminAvailabilitySchema.safeParse(await readJson(request));
    if (!input.success) throw new ApiError(400, "Thông tin món không hợp lệ.");
    return NextResponse.json({
      item: await services.adminService.setAvailability(input.data.itemId, input.data.isAvailable, requireAdminSession),
    });
  });
}
