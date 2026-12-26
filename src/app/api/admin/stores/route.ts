import { NextResponse } from "next/server";
import { services } from "@/lib/agent/agent-core";
import { adminApi, requireAdminSession } from "@/lib/server/admin-api";
import { ApiError, readJson } from "@/lib/server/api";
import { saveStoreSchema } from "@/lib/validation/store";
/** POST tạo quán, PATCH sửa hoặc ẩn quán. Mã quán chỉ có ở PATCH, nên gọi nhầm phương thức không ghi đè quán nào. */
async function readStore(request: Request, editing: boolean) {
  const input = saveStoreSchema.safeParse(await readJson(request));
  if (!input.success) throw new ApiError(400, input.error.issues[0]?.message ?? "Thông tin quán chưa hợp lệ.");
  if (!!input.data.id !== editing) throw new ApiError(400, "Mã quán chưa hợp lệ.");
  return input.data;
}
export async function GET(request: Request) {
  return adminApi(request, async () => NextResponse.json({ stores: await services.storeService.list() }));
}
export async function POST(request: Request) {
  return adminApi(request, async () =>
    NextResponse.json(await services.storeService.save(await readStore(request, false), requireAdminSession), { status: 201 }));
}
export async function PATCH(request: Request) {
  return adminApi(request, async () =>
    NextResponse.json(await services.storeService.save(await readStore(request, true), requireAdminSession)));
}
