/**
 * Lịch xoá dữ liệu quá hạn (C-DP-5) chạy ngay trong tiến trình Next.js.
 *
 * Với PERSISTENCE_DRIVER=local, dữ liệu JSON nằm trong bộ nhớ của đúng một tiến trình: một script chạy riêng
 * (`npm run channel:purge -- --apply`) sẽ ghi song song và có thể bị tiến trình web ghi đè. Vì vậy trên stack EC2
 * lịch xoá chạy ở đây, dùng chung service và khoá theo khách với worker của kênh chat (WhatsApp, Telegram).
 *
 * Bật bằng CHANNEL_PURGE_AUTO=1 (runtime-config.py của stack EC2 đặt sẵn). Lần đầu chạy sau
 * FIRST_RUN_DELAY_MS kể từ khi khởi động, sau đó mỗi 24 giờ. Log chỉ có số đếm, không có mã khách hay số điện thoại.
 */
export const FIRST_RUN_DELAY_MS = 10 * 60 * 1000;
export const PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface PurgeResult { erased: number; kept: number; dryRun: boolean }

/** Một lượt xoá; bỏ qua nếu lượt trước chưa xong. Lỗi chỉ ghi tên lỗi, lịch vẫn chạy tiếp. */
export function retentionPurgeTask(purge: () => Promise<PurgeResult>, log: (line: string) => void = console.info) {
  let running = false;
  return async (): Promise<PurgeResult | null> => {
    if (running) return null;
    running = true;
    try {
      const result = await purge();
      log("retention_purge " + JSON.stringify({ erased: result.erased, kept: result.kept }));
      return result;
    } catch (error) {
      log("retention_purge_failed " + (error instanceof Error ? error.name : "unknown"));
      return null;
    } finally {
      running = false;
    }
  };
}

/** Chỉ chạy khi được bật rõ ràng và dữ liệu là local JSON của chính tiến trình này. */
export function retentionPurgeEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.CHANNEL_PURGE_AUTO === "1" && (env.PERSISTENCE_DRIVER ?? "local") === "local";
}

const shared = globalThis as typeof globalThis & {
  kfcRetentionPurgeTimers?: ReturnType<typeof setTimeout>[];
};

export function startRetentionPurge(): boolean {
  if (shared.kfcRetentionPurgeTimers || !retentionPurgeEnabled()) return false;
  const task = retentionPurgeTask(async () => {
    const [{ services }, { withUserLock }] = await Promise.all([
      import("@/lib/agent/agent-core"),
      import("@/lib/server/user-lock"),
    ]);
    return services.channelErasureService.purgeExpiredChats(undefined, { lock: withUserLock });
  });
  const first = setTimeout(() => void task(), FIRST_RUN_DELAY_MS);
  const daily = setInterval(() => void task(), PURGE_INTERVAL_MS);
  first.unref();
  daily.unref();
  shared.kfcRetentionPurgeTimers = [first, daily];
  return true;
}
