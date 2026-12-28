/**
 * Chạy một lần khi máy chủ Next.js khởi động: hẹn giờ tự đọc lịch Google Calendar
 * của Ban Giám đốc (mỗi nguồn khoảng 15 phút một lần — xem src/lib/calendar-sync.ts).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (!process.env.DATABASE_URL) return;
  const { syncDueFeedsInBackground } = await import("./lib/calendar-sync");
  const g = globalThis as { __calendarSyncTimer?: ReturnType<typeof setInterval> };
  if (g.__calendarSyncTimer) return;
  // Kiểm tra mỗi 3 phút; nguồn nào quá 15 phút chưa đọc thì đọc lại
  g.__calendarSyncTimer = setInterval(syncDueFeedsInBackground, 3 * 60_000);
  g.__calendarSyncTimer.unref?.();
  setTimeout(syncDueFeedsInBackground, 30_000).unref?.();
}
