import { NextResponse } from "next/server";
import { adminApi, requireAdminSession } from "@/lib/server/admin-api";
import { ApiError, readJson } from "@/lib/server/api";
import { services } from "@/lib/agent/agent-core";
import { orderTransitionSchema } from "@/lib/validation/admin";
import { withUserLock } from "@/lib/server/user-lock";
import { readWhatsAppConfig } from "@/lib/channels/whatsapp/config";
import { localWhatsAppRuntime } from "@/lib/channels/whatsapp/local-runtime";
import { readTelegramConfig } from "@/lib/channels/telegram/config";
import { localTelegramRuntime } from "@/lib/channels/telegram/local-runtime";
export async function GET(request: Request) {
  return adminApi(request, async () => {
    const id = new URL(request.url).searchParams.get("orderId");
    return NextResponse.json(
      id
        ? await services.adminService.detail(id)
        : await services.adminService.dashboard(),
    );
  });
}
export async function PATCH(request: Request) {
  return adminApi(request, async () => {
    const input = orderTransitionSchema.safeParse(await readJson(request));
    if (!input.success)
      throw new ApiError(400, input.error.issues[0]?.message ?? "Trạng thái hoặc mã đơn không hợp lệ.");
    const order = await services.adminService.detail(input.data.orderId);
    // Same lock as customer cancellation, plus repository compare-and-set.
    const updated = await withUserLock(order.userId, async () => {
      await requireAdminSession();
      return services.adminService.transition(
        input.data.orderId,
        input.data.expectedStatus,
        input.data.nextStatus,
        input.data.cancellationReason,
      );
    });
    // Khách đặt qua WhatsApp (còn trong cửa sổ 24 giờ) hoặc Telegram được nhắn trạng thái mới. Chạy nền, không chặn và
    // không làm hỏng việc chuyển trạng thái; chỉ các kênh đã cấu hình, mỗi kênh bỏ qua khách của kênh khác.
    if (updated.status !== order.status) {
      const update = {
        id: updated.id, userId: updated.userId, status: updated.status, fulfillment: updated.fulfillment,
        ...(input.data.cancellationReason ? { cancellationReason: input.data.cancellationReason.trim() } : {}),
      };
      for (const runtime of [localWhatsAppRuntime(readWhatsAppConfig()), localTelegramRuntime(readTelegramConfig())])
        if (runtime) void runtime.notifyOrder(update).catch(() => undefined);
    }
    return NextResponse.json(updated);
  });
}
