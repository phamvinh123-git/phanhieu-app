import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { meetings, meetingFiles, tasks } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { hasAction } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { deleteEvidenceFile, evidenceFilesOfTasks } from "@/lib/evidence-files";
import { deleteMeetingFile } from "@/lib/meeting-files";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!hasAction(session, "meetings", "create")) return jsonError("Không có quyền", 403);

  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body?.status || !["draft", "reviewed"].includes(body.status)) {
    return jsonError("Trạng thái không hợp lệ");
  }

  const [row] = await db
    .update(meetings)
    .set({ status: body.status })
    .where(eq(meetings.id, Number(id)))
    .returning();

  if (!row) return jsonError("Không tìm thấy biên bản họp", 404);
  await audit(session, "meeting.status", `Biên bản "${row.title}" chuyển sang ${row.status === "reviewed" ? "đã duyệt" : "bản nháp"}`, {
    entityId: row.id,
  });
  return NextResponse.json({ meeting: row });
}

/**
 * Xoá một biên bản ĐANG Ở TRẠNG THÁI NHÁP (người có quyền tạo biên bản — Thư ký).
 * Xoá luôn các đầu công việc giao từ biên bản này (kèm trao đổi, lịch sử) và file biên bản gốc.
 */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!hasAction(session, "meetings", "create")) return jsonError("Không có quyền", 403);

  const { id } = await params;
  const [meeting] = await db.select().from(meetings).where(eq(meetings.id, Number(id)));
  if (!meeting) return jsonError("Không tìm thấy biên bản họp", 404);
  if (meeting.status !== "draft") {
    return jsonError("Chỉ xoá được biên bản đang ở trạng thái Nháp. Bấm \"Về nháp\" trước khi xoá.");
  }

  const files = await db.select().from(meetingFiles).where(eq(meetingFiles.meetingId, meeting.id));
  const taskIds = (await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.meetingId, meeting.id))).map((t) => t.id);
  const evidenceFiles = await evidenceFilesOfTasks(taskIds);
  const deleted = await db.transaction(async (tx) => {
    const t = await tx.delete(tasks).where(eq(tasks.meetingId, meeting.id)).returning({ id: tasks.id });
    await tx.delete(meetings).where(eq(meetings.id, meeting.id)); // file đính kèm xoá theo (cascade)
    return t.length;
  });
  await Promise.all(files.map((f) => deleteMeetingFile(f.storedName)));
  await Promise.all(evidenceFiles.map(deleteEvidenceFile));

  await audit(
    session,
    "meeting.delete",
    `Xoá biên bản BB-${String(meeting.id).padStart(3, "0")} "${meeting.title}" cùng ${deleted} đầu công việc và ${files.length} file gốc`,
    { entityId: meeting.id, meta: { taskCount: deleted, files: files.map((f) => f.originalName) } }
  );
  return NextResponse.json({ ok: true, deletedTasks: deleted });
}
