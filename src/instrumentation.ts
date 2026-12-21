export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    const { startCatalogRefresh } = await import(
      "./lib/catalog/catalog-refresh"
    );
    startCatalogRefresh();
    // C-DP-5: xoá hội thoại WhatsApp, Telegram quá 90 ngày, trong chính tiến trình giữ dữ liệu local JSON.
    const { startRetentionPurge } = await import("./lib/privacy/retention-schedule");
    startRetentionPurge();
  }
}
