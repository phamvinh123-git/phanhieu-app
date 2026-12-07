import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tasks, taskDepartments } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { resolveScope, type ScopeFilter } from "@/lib/permissions";
import type { ModuleCode } from "@/lib/rbac-config";

export const TASK_LEVEL_MODULE: Record<string, ModuleCode> = {
  branch: "branch_tasks",
  department: "department_tasks",
};

export async function inTaskViewScope(task: typeof tasks.$inferSelect, scope: ScopeFilter): Promise<boolean> {
  if (scope.all) return true;
  if (task.level === "department") {
    return task.departmentId != null && scope.departmentIds.includes(task.departmentId);
  }
  const rows = await db.select().from(taskDepartments).where(eq(taskDepartments.taskId, task.id));
  return rows.some((r) => scope.departmentIds.includes(r.departmentId));
}

/** Nạp nhiệm vụ và kiểm tra người dùng có quyền XEM nhiệm vụ này. */
export async function loadTaskAndCheckView(taskId: number, session: Awaited<ReturnType<typeof requireSession>>) {
  if (!isSession(session)) return { error: session };
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task) return { error: jsonError("Không tìm thấy công việc", 404) };
  const scope = resolveScope(session, TASK_LEVEL_MODULE[task.level], "view");
  if (!scope.allowed || !(await inTaskViewScope(task, scope))) return { error: jsonError("Không có quyền", 403) };
  return { task };
}

/** Phòng của người dùng tham gia nhiệm vụ (nếu có) — để ghi minh chứng là của phòng nào. */
export async function viewerDeptInTask(task: typeof tasks.$inferSelect, deptIdsOfUser: number[]) {
  if (task.level === "department") return task.departmentId != null && deptIdsOfUser.includes(task.departmentId) ? task.departmentId : null;
  const rows = await db.select({ d: taskDepartments.departmentId }).from(taskDepartments).where(eq(taskDepartments.taskId, task.id));
  return rows.map((r) => r.d).find((d) => deptIdsOfUser.includes(d)) ?? null;
}

/** Chỉ Giám đốc xét duyệt việc đã hoàn thành (dựa trên minh chứng). */
export const canReviewTasks = (roles: { role: string }[]) => roles.some((r) => r.role === "bgd");
