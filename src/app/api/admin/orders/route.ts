import { NextResponse } from "next/server";
import { adminApi, requireAdminSession } from "@/lib/server/admin-api";
import { ApiError, readJson } from "@/lib/server/api";
import { services } from "@/lib/agent/agent-core";
import { orderTransitionSchema } from "@/lib/validation/admin";
import { withUserLock } from "@/lib/server/user-lock";
import { channelOfCustomerId } from "@/lib/channels/channel-ids";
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
    const channel = channelOfCustomerId(updated.userId);
    if (channel && updated.status !== order.status) {
      const update = {
        id: updated.id, userId: updated.userId, status: updated.status, fulfillment: updated.fulfillment,
        ...(updated.store?.id ? { store: { name: updated.store.name, address: updated.store.address } } : {}),
        ...(input.data.cancellationReason ? { cancellationReason: input.data.cancellationReason.trim() } : {}),
      };
      // Xếp lượt gửi theo đơn ngay sau khi lưu trạng thái, dùng khoá riêng với khoá xử lý đơn.
      void withUserLock(`order-notification:${update.id}`, async () => {
        const runtime = channel === "whatsapp"
          ? localWhatsAppRuntime(readWhatsAppConfig())
          : localTelegramRuntime(readTelegramConfig());
        await runtime?.notifyOrder(update);
      }).catch(error => {
        console.error("channel_order_notice_failed", channel, error instanceof Error ? error.name : "unknown");
      });
    }
    return NextResponse.json(updated);
  });
}
