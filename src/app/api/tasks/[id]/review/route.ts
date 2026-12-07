import { NextRequest, NextResponse } from "next/server";
import { eq, inArray, and } from "drizzle-orm";
import { db } from "@/db";
import { departments, taskComments, taskDepartments, taskStatusHistory, tasks } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { canReviewTasks, loadTaskAndCheckView } from "@/lib/task-access";
import { deriveStatus } from "@/lib/task-status";
import { notifyComment } from "@/lib/notifications";
import { audit } from "@/lib/audit";

/**
 * Giám đốc xét duyệt một việc đã Hoàn thành, dựa trên minh chứng.
 * body: { decision: "approve" } hoặc { decision: "reject", reason, departmentIds? }
 * Không duyệt → (các) phòng được chọn quay về "Đang thực hiện", lý do ghi vào Trao đổi và báo cho các phòng.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const check = await loadTaskAndCheckView(Number(id), session);
  if (check.error) return check.error;
  if (!isSession(session)) return session;
  if (!canReviewTasks(session.roles)) return jsonError("Chỉ Giám đốc mới xét duyệt công việc", 403);
  const task = check.task!;
  if (task.status !== "done") return jsonError("Công việc chưa ở trạng thái Hoàn thành");

  const body = await req.json().catch(() => null);
  const now = new Date();

  if (body?.decision === "approve") {
    await db.update(tasks).set({ approvedAt: now, approvedBy: session.userId, updatedAt: now }).where(eq(tasks.id, task.id));
    await audit(session, "task.approve", `Duyệt hoàn thành "${task.title}"`, { entityId: task.id });
    await notifyComment(task.id, session, `Đã duyệt hoàn thành công việc.`);
    return NextResponse.json({ ok: true });
  }

  if (body?.decision !== "reject") return jsonError("Thiếu quyết định duyệt");
  const reason = (body.reason ?? "").toString().trim().slice(0, 2000);
  if (!reason) return jsonError("Ghi rõ lý do chưa đạt để phòng biết cần bổ sung gì");

  let returnedCodes: string[] = [];
  if (task.level === "branch") {
    const rows = await db
      .select({ rowId: taskDepartments.id, id: departments.id, code: departments.code, status: taskDepartments.status })
      .from(taskDepartments)
      .innerJoin(departments, eq(departments.id, taskDepartments.departmentId))
      .where(eq(taskDepartments.taskId, task.id));
    const wanted = Array.isArray(body.departmentIds) && body.departmentIds.length ? (body.departmentIds as unknown[]).map(Number) : rows.map((r) => r.id);
    const target = rows.filter((r) => wanted.includes(r.id));
    if (target.length === 0) return jsonError("Chọn ít nhất 1 phòng cần làm lại");
    await db
      .update(taskDepartments)
      .set({ status: "in_progress", prevStatus: "done", statusUpdatedAt: now })
      .where(and(eq(taskDepartments.taskId, task.id), inArray(taskDepartments.id, target.map((t) => t.rowId))));
    returnedCodes = target.map((t) => t.code);
    const overall = deriveStatus(rows.map((r) => (wanted.includes(r.id) ? "in_progress" : r.status)));
    await db.update(tasks).set({ status: overall, approvedAt: null, approvedBy: null, updatedAt: now }).where(eq(tasks.id, task.id));
  } else {
    await db.update(tasks).set({ status: "in_progress", approvedAt: null, approvedBy: null, updatedAt: now }).where(eq(tasks.id, task.id));
  }
  await db.insert(taskStatusHistory).values({ taskId: task.id, fromStatus: "done", toStatus: "in_progress", changedBy: session.userId });

  const joint = returnedCodes.length > 0;
  const content = `❌ Chưa đạt — trả về Đang thực hiện${joint ? ` (${returnedCodes.join(", ")})` : ""}. Lý do: ${reason}`;
  await db.insert(taskComments).values({ taskId: task.id, userId: session.userId, content });
  await notifyComment(task.id, session, content);
  await audit(session, "task.reject", `Không duyệt "${task.title}"${joint ? ` — trả lại ${returnedCodes.join(", ")}` : ""}: ${reason.slice(0, 300)}`, {
    entityId: task.id,
  });
  return NextResponse.json({ ok: true });
}
