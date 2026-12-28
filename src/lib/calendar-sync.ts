import { and, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { calendarFeeds, workSchedules } from "@/db/schema";
import { parseIcs } from "./ical-parse";

/** Bao lâu đọc lại lịch Google một lần */
export const SYNC_EVERY_MS = 15 * 60_000;
/** Lấy lịch từ 30 ngày trước đến 180 ngày tới (lịch cũ hơn giữ nguyên như đã chép) */
const PAST_DAYS = 30;
const FUTURE_DAYS = 180;
const MAX_BYTES = 5 * 1024 * 1024;

const todayVN = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Tải file .ics (không theo chuyển hướng, giới hạn dung lượng và thời gian) */
export async function fetchIcs(url: string): Promise<string> {
  const res = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(20_000),
    headers: { Accept: "text/calendar" },
    cache: "no-store",
  });
  if (res.status === 404 || res.status === 403 || res.status === 401)
    throw new Error("Google không cho đọc địa chỉ này (sai địa chỉ, đã bấm Đặt lại, hoặc Trường đã tắt chia sẻ lịch)");
  if (!res.ok) throw new Error(`Google trả lỗi ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES) throw new Error("Lịch quá lớn");
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error("Lịch quá lớn");
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("Địa chỉ không phải lịch iCal");
  return text;
}

type Feed = typeof calendarFeeds.$inferSelect;

/** Đọc một nguồn lịch và thay toàn bộ lịch đã chép của nguồn đó trong khoảng đang đồng bộ */
export async function syncFeed(feed: Feed): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const from = addDays(todayVN(), -PAST_DAYS);
  const to = addDays(todayVN(), FUTURE_DAYS);
  try {
    const entries = parseIcs(await fetchIcs(feed.url), from, to);

    // Cùng một sự kiện có ở nguồn khác của cùng người (ví dụ được mời vào lịch chung) → không chép lặp
    const others = await db
      .select({ uid: workSchedules.externalUid, day: workSchedules.day, st: workSchedules.startTime })
      .from(workSchedules)
      .where(
        and(
          eq(workSchedules.userId, feed.userId),
          sql`${workSchedules.feedId} is not null and ${workSchedules.feedId} <> ${feed.id}`,
          gte(workSchedules.day, from)
        )
      );
    const seen = new Set(others.map((o) => `${o.uid}|${o.day}|${o.st}`));
    const rows = entries.filter((e) => {
      const k = `${e.uid}|${e.day}|${e.startTime}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    await db.transaction(async (tx) => {
      await tx.delete(workSchedules).where(and(eq(workSchedules.feedId, feed.id), gte(workSchedules.day, from)));
      for (let i = 0; i < rows.length; i += 500) {
        await tx.insert(workSchedules).values(
          rows.slice(i, i + 500).map((e) => ({
            userId: feed.userId,
            feedId: feed.id,
            externalUid: e.uid.slice(0, 500),
            day: e.day,
            startTime: e.startTime,
            endTime: e.endTime,
            allDay: e.allDay,
            title: e.title,
            location: e.location,
            note: e.note,
          }))
        );
      }
      await tx
        .update(calendarFeeds)
        .set({ lastSyncAt: new Date(), lastOkAt: new Date(), lastError: null, lastCount: rows.length })
        .where(eq(calendarFeeds.id, feed.id));
    });
    return { ok: true, count: rows.length };
  } catch (e) {
    const error =
      e instanceof Error
        ? e.name === "TimeoutError"
          ? "Google không phản hồi (quá thời gian)"
          : e.message === "fetch failed"
            ? "Không kết nối được tới Google Calendar"
            : e.message
        : "Lỗi không rõ";
    await db
      .update(calendarFeeds)
      .set({ lastSyncAt: new Date(), lastError: error.slice(0, 300) })
      .where(eq(calendarFeeds.id, feed.id));
    return { ok: false, error };
  }
}

/**
 * Đồng bộ các nguồn đã quá hạn (lâu hơn maxAgeMs chưa đọc). Mỗi nguồn được "giành" bằng một câu UPDATE
 * nên khi chạy nhiều tiến trình (PM2 cluster) cũng không đọc trùng.
 */
export async function syncDueFeeds(opts: { userId?: string; maxAgeMs?: number } = {}) {
  const cutoff = new Date(Date.now() - (opts.maxAgeMs ?? SYNC_EVERY_MS));
  const claimed = await db
    .update(calendarFeeds)
    .set({ lastSyncAt: new Date() })
    .where(
      and(
        or(isNull(calendarFeeds.lastSyncAt), lt(calendarFeeds.lastSyncAt, cutoff)),
        opts.userId ? eq(calendarFeeds.userId, opts.userId) : undefined
      )
    )
    .returning();
  const results = [];
  for (const f of claimed) results.push({ id: f.id, ...(await syncFeed(f)) });
  return results;
}

let running: Promise<unknown> | null = null;
/** Chạy nền, không chờ, không chạy chồng */
export function syncDueFeedsInBackground() {
  if (running) return;
  running = syncDueFeeds()
    .catch((e) => console.error("[calendar-sync]", e))
    .finally(() => {
      running = null;
    });
}
