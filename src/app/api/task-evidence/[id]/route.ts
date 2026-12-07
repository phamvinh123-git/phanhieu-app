import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { taskEvidence, taskEvidenceFiles, tasks } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { deleteEvidenceFile } from "@/lib/evidence-files";
import { audit } from "@/lib/audit";

/** Xoá một lần nộp minh chứng — chỉ người nộp, Thư ký hoặc Quản trị. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  const { id } = await params;
  const [ev] = await db.select().from(taskEvidence).where(eq(taskEvidence.id, Number(id)));
  if (!ev) return jsonError("Không tìm thấy minh chứng", 404);
  const privileged = session.roles.some((r) => r.role === "admin" || r.role === "tkph");
  if (ev.userId !== session.userId && !privileged) return jsonError("Chỉ người nộp mới xoá được minh chứng này", 403);

  const files = await db.select().from(taskEvidenceFiles).where(eq(taskEvidenceFiles.evidenceId, ev.id));
  await db.delete(taskEvidence).where(eq(taskEvidence.id, ev.id));
  await Promise.all(files.map((f) => deleteEvidenceFile(f.storedName)));
  const [task] = await db.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, ev.taskId));
  await audit(
    session,
    "task.evidence_delete",
    `Xoá minh chứng ở "${task?.title ?? `#${ev.taskId}`}"${files.length ? ` (${files.map((f) => f.originalName).join(", ")})` : ""}${ev.note ? `: "${ev.note.slice(0, 120)}"` : ""}`,
    { entityId: ev.taskId }
  );
  return NextResponse.json({ ok: true });
}
