import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { workSchedules } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { audit } from "@/lib/audit";
import { canEditSchedule, overlapsOf, parseScheduleBody, vnDay } from "@/lib/schedule";

async function ownItem(id: number, userId: string) {
  const [row] = await db.select().from(workSchedules).where(eq(workSchedules.id, id));
  if (!row) return { error: jsonError("Không tìm thấy lịch", 404) };
  if (row.userId !== userId) return { error: jsonError("Chỉ sửa / xoá được lịch của chính mình", 403) };
  if (row.feedId != null)
    return { error: jsonError("Lịch này lấy từ Google Calendar — sửa hoặc xoá bên Google, phần mềm sẽ tự cập nhật", 409) };
  return { row };
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!canEditSchedule(session)) return jsonError("Chỉ thành viên Ban Giám đốc được nhập lịch", 403);
  const { id } = await params;
  const own = await ownItem(Number(id), session.userId);
  if (own.error) return own.error;
  const parsed = parseScheduleBody(await req.json().catch(() => null));
  if ("error" in parsed) return jsonError(parsed.error!);
  const v = parsed.value;
  const clash = await overlapsOf(session.userId, v.day, v.startTime, v.endTime, own.row.id);
  const [row] = await db
    .update(workSchedules)
    .set({ ...v, updatedAt: new Date() })
    .where(eq(workSchedules.id, own.row.id))
    .returning();
  await audit(session, "schedule.update", `Sửa lịch ${vnDay(v.day)} ${v.startTime}–${v.endTime}: ${v.title}`, {
    entityId: row.id,
    meta: { from: `${vnDay(own.row.day)} ${own.row.startTime}–${own.row.endTime} ${own.row.title}` },
  });
  return NextResponse.json({ item: row, overlaps: clash.map((c) => `${c.startTime}–${c.endTime} ${c.title}`) });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!canEditSchedule(session)) return jsonError("Chỉ thành viên Ban Giám đốc được nhập lịch", 403);
  const { id } = await params;
  const own = await ownItem(Number(id), session.userId);
  if (own.error) return own.error;
  await db.delete(workSchedules).where(eq(workSchedules.id, own.row.id));
  await audit(session, "schedule.delete", `Xoá lịch ${vnDay(own.row.day)} ${own.row.startTime}–${own.row.endTime}: ${own.row.title}`, {
    entityId: own.row.id,
  });
  return NextResponse.json({ ok: true });
}
