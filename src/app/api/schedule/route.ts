import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { workSchedules } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { audit } from "@/lib/audit";
import {
  DAY_RE,
  canEditSchedule,
  canViewSchedule,
  overlapsOf,
  parseScheduleBody,
  scheduleBetween,
  scheduleMembers,
  onlyDeputyView,
  vnDay,
} from "@/lib/schedule";
import { syncDueFeedsInBackground } from "@/lib/calendar-sync";

/** Lịch làm việc Ban Giám đốc trong khoảng from..to (yyyy-mm-dd) */
export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!(await canViewSchedule(session))) return jsonError("Không có quyền xem lịch làm việc Ban Giám đốc", 403);
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) return jsonError("Thiếu khoảng ngày");
  // Lịch Google nào quá 15 phút chưa đọc thì đọc lại (chạy nền, lần tải sau sẽ thấy)
  syncDueFeedsInBackground();
  const deputiesOnly = await onlyDeputyView(session);
  const [members, all] = await Promise.all([scheduleMembers(deputiesOnly), scheduleBetween(from, to)]);
  // Phó Giám đốc chỉ thấy lịch các Phó Giám đốc (lịch của mình luôn thấy)
  const allowedIds = new Set(members.map((m) => m.id));
  const items = deputiesOnly ? all.filter((x) => x.userId === session.userId || allowedIds.has(x.userId)) : all;
  return NextResponse.json({ members, items, canEdit: canEditSchedule(session), me: session.userId, deputiesOnly });
}

/** Thêm lịch của chính mình */
export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!canEditSchedule(session)) return jsonError("Chỉ thành viên Ban Giám đốc được nhập lịch", 403);
  const parsed = parseScheduleBody(await req.json().catch(() => null));
  if ("error" in parsed) return jsonError(parsed.error!);
  const v = parsed.value;
  const clash = await overlapsOf(session.userId, v.day, v.startTime, v.endTime);
  const [row] = await db.insert(workSchedules).values({ ...v, userId: session.userId }).returning();
  await audit(session, "schedule.create", `Thêm lịch ${vnDay(v.day)} ${v.startTime}–${v.endTime}: ${v.title}`, { entityId: row.id });
  return NextResponse.json({ item: row, overlaps: clash.map((c) => `${c.startTime}–${c.endTime} ${c.title}`) }, { status: 201 });
}
