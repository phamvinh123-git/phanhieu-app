import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { calendarFeeds } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { audit } from "@/lib/audit";
import { maskFeedUrl } from "@/lib/ical-parse";

/** Bỏ nối một lịch Google của chính mình — các lịch đã chép từ nguồn đó bị xoá theo */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  const { id } = await params;
  const [row] = await db
    .delete(calendarFeeds)
    .where(and(eq(calendarFeeds.id, Number(id)), eq(calendarFeeds.userId, session.userId)))
    .returning();
  if (!row) return jsonError("Không tìm thấy lịch đã nối", 404);
  await audit(session, "schedule.feed_remove", `Bỏ nối Google Calendar ${row.label ?? maskFeedUrl(row.url)}`, { entityId: row.id });
  return NextResponse.json({ ok: true });
}
