import { NextRequest, NextResponse } from "next/server";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { departments, taskEvidence, taskEvidenceFiles, users } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { loadTaskAndCheckView, viewerDeptInTask } from "@/lib/task-access";
import { EVIDENCE_MAX_FILES, deleteEvidenceFile, saveEvidenceFile } from "@/lib/evidence-files";
import { notifyComment } from "@/lib/notifications";
import { audit } from "@/lib/audit";

/** Danh sách minh chứng (ghi chú + file) của một nhiệm vụ. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const check = await loadTaskAndCheckView(Number(id), session);
  if (check.error) return check.error;

  const items = await db
    .select({
      id: taskEvidence.id,
      note: taskEvidence.note,
      createdAt: taskEvidence.createdAt,
      userId: taskEvidence.userId,
      userName: users.fullName,
      departmentCode: departments.code,
    })
    .from(taskEvidence)
    .leftJoin(users, eq(users.id, taskEvidence.userId))
    .leftJoin(departments, eq(departments.id, taskEvidence.departmentId))
    .where(eq(taskEvidence.taskId, Number(id)))
    .orderBy(asc(taskEvidence.createdAt));
  const files = items.length
    ? await db
        .select({
          id: taskEvidenceFiles.id,
          evidenceId: taskEvidenceFiles.evidenceId,
          originalName: taskEvidenceFiles.originalName,
          mimeType: taskEvidenceFiles.mimeType,
          size: taskEvidenceFiles.size,
        })
        .from(taskEvidenceFiles)
        .where(inArray(taskEvidenceFiles.evidenceId, items.map((i) => i.id)))
        .orderBy(asc(taskEvidenceFiles.id))
    : [];
  return NextResponse.json({
    evidence: items.map((i) => ({ ...i, files: files.filter((f) => f.evidenceId === i.id) })),
  });
}

/** Nộp minh chứng: multipart/form-data với "note" (tuỳ chọn) và "file" (0..10 file). Cần ít nhất ghi chú hoặc 1 file. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const check = await loadTaskAndCheckView(Number(id), session);
  if (check.error) return check.error;
  if (!isSession(session)) return session;
  const task = check.task!;
  if (session.roles.every((r) => r.role === "theo_doi")) return jsonError("Tài khoản chỉ xem, không nộp minh chứng được", 403);

  const form = await req.formData().catch(() => null);
  const note = (form?.get("note") ?? "").toString().trim().slice(0, 5000);
  const files = (form?.getAll("file") ?? []).filter((f): f is File => f instanceof File && f.size > 0);
  if (!note && files.length === 0) return jsonError("Nhập ghi chú hoặc chọn ít nhất 1 file");
  if (files.length > EVIDENCE_MAX_FILES) return jsonError(`Mỗi lần nộp tối đa ${EVIDENCE_MAX_FILES} file`);

  const deptId = await viewerDeptInTask(
    task,
    session.roles.map((r) => r.departmentId).filter((x): x is number => x != null)
  );

  const saved: string[] = [];
  try {
    const fileInfos: Awaited<ReturnType<typeof saveEvidenceFile>>[] = [];
    for (const f of files) {
      const info = await saveEvidenceFile(f);
      saved.push(info.storedName);
      fileInfos.push(info);
    }
    const result = await db.transaction(async (tx) => {
      const [ev] = await tx
        .insert(taskEvidence)
        .values({ taskId: task.id, userId: session.userId, departmentId: deptId, note: note || null })
        .returning();
      const rows = fileInfos.length
        ? await tx.insert(taskEvidenceFiles).values(fileInfos.map((f) => ({ ...f, evidenceId: ev.id }))).returning()
        : [];
      return { ev, rows };
    });
    const names = result.rows.map((f) => f.originalName);
    const what = [note ? `ghi chú "${note.slice(0, 120)}"` : "", names.length ? `${names.length} file: ${names.join(", ")}` : ""]
      .filter(Boolean)
      .join(" + ");
    await audit(session, "task.evidence_add", `Nộp minh chứng cho "${task.title}": ${what}`.slice(0, 900), { entityId: task.id });
    await notifyComment(task.id, session, `[Minh chứng] ${note || names.join(", ")}`);
    return NextResponse.json({ ok: true, id: result.ev.id }, { status: 201 });
  } catch (e) {
    await Promise.all(saved.map(deleteEvidenceFile));
    return jsonError((e as Error).message || "Không thể lưu minh chứng");
  }
}
