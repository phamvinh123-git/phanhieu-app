import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { calendarFeeds } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { audit } from "@/lib/audit";
import { canEditSchedule } from "@/lib/schedule";
import { maskFeedUrl, normalizeFeedUrl } from "@/lib/ical-parse";
import { syncDueFeeds, syncFeed } from "@/lib/calendar-sync";

const MAX_FEEDS = 5;

async function myFeeds(userId: string) {
  const rows = await db.select().from(calendarFeeds).where(eq(calendarFeeds.userId, userId)).orderBy(asc(calendarFeeds.id));
  return rows.map(({ url, userId: _u, ...f }) => ({ ...f, calendar: maskFeedUrl(url) }));
}

/** Các nguồn Google Calendar của chính mình (không trả địa chỉ bí mật) */
export async function GET() {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!canEditSchedule(session)) return NextResponse.json({ feeds: [] });
  return NextResponse.json({ feeds: await myFeeds(session.userId) });
}

/**
 * { url, label } → nối lịch mới và đọc ngay.
 * { sync: true } → đọc lại ngay các lịch của mình.
 */
export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!canEditSchedule(session)) return jsonError("Chỉ thành viên Ban Giám đốc được nối lịch", 403);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  if (body?.sync) {
    const results = await syncDueFeeds({ userId: session.userId, maxAgeMs: 20_000 });
    return NextResponse.json({ results, feeds: await myFeeds(session.userId) });
  }

  const url = normalizeFeedUrl(String(body?.url ?? ""));
  if (!url)
    return jsonError(
      'Địa chỉ không đúng. Dán "Địa chỉ bí mật ở định dạng iCal" của Google Calendar (bắt đầu bằng https://calendar.google.com/calendar/ical/ và kết thúc bằng .ics)'
    );
  const existing = await db.select({ id: calendarFeeds.id, url: calendarFeeds.url }).from(calendarFeeds).where(eq(calendarFeeds.userId, session.userId));
  if (existing.some((f) => f.url === url)) return jsonError("Lịch này đã được nối");
  if (existing.length >= MAX_FEEDS) return jsonError(`Nối được tối đa ${MAX_FEEDS} lịch`);
  const label = String(body?.label ?? "").trim().slice(0, 120) || null;

  const [feed] = await db.insert(calendarFeeds).values({ userId: session.userId, url, label, lastSyncAt: new Date() }).returning();
  const r = await syncFeed(feed);
  if (!r.ok) {
    // Đọc thử không được → không lưu, để người dùng sửa lại địa chỉ
    await db.delete(calendarFeeds).where(and(eq(calendarFeeds.id, feed.id), eq(calendarFeeds.userId, session.userId)));
    return jsonError(`Không đọc được lịch: ${r.error}`);
  }
  await audit(session, "schedule.feed_add", `Nối Google Calendar ${label ?? maskFeedUrl(url)} (${r.count} lịch)`, { entityId: feed.id });
  return NextResponse.json({ count: r.count, feeds: await myFeeds(session.userId) }, { status: 201 });
}
