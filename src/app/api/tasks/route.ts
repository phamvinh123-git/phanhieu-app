import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { tasks, taskDepartments, departments, taskEvidence, users } from "@/db/schema";
import { and, eq, inArray, desc, sql } from "drizzle-orm";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { hasAction, resolveScope } from "@/lib/permissions";
import type { ModuleCode } from "@/lib/rbac-config";
import { notifyAssigned } from "@/lib/notifications";
import { audit } from "@/lib/audit";
import { setTaskLead } from "@/lib/task-lead";
import { parseAssignee } from "@/lib/task-assignee";

const LEVEL_MODULE: Record<string, ModuleCode> = {
  branch: "branch_tasks",
  department: "department_tasks",
};

/** Gắn danh sách Phòng (id + code + name + trạng thái phần việc của phòng) cho từng nhiệm vụ cấp Phân Hiệu. */
async function attachDepartments<T extends { id: number; level: string }>(rows: T[]) {
  type D = { id: number; code: string; name: string; status: "todo" | "in_progress" | "done" };
  if (rows.length === 0) return rows.map((r) => ({ ...r, departments: [] as D[], evidenceCount: 0 }));
  const ids = rows.map((r) => r.id);
  const links = await db
    .select({
      taskId: taskDepartments.taskId,
      id: departments.id,
      code: departments.code,
      name: departments.name,
      status: taskDepartments.status,
    })
    .from(taskDepartments)
    .innerJoin(departments, eq(departments.id, taskDepartments.departmentId))
    .where(inArray(taskDepartments.taskId, ids))
    .orderBy(desc(taskDepartments.isLead), taskDepartments.id); // phòng chủ trì luôn đứng đầu

  const byTask = new Map<number, D[]>();
  for (const l of links) {
    byTask.set(l.taskId, [...(byTask.get(l.taskId) ?? []), { id: l.id, code: l.code, name: l.name, status: l.status }]);
  }
  // Số lần nộp minh chứng của từng việc (hiện biểu tượng kẹp giấy trên thẻ)
  const ev = await db
    .select({ taskId: taskEvidence.taskId, n: sql<number>`count(*)::int` })
    .from(taskEvidence)
    .where(inArray(taskEvidence.taskId, ids))
    .groupBy(taskEvidence.taskId);
  const evBy = new Map(ev.map((e) => [e.taskId, e.n]));
  // Tên người duyệt (Giám đốc) cho các việc đã duyệt
  const approverIds = [...new Set(rows.flatMap((r) => {
    const x = r as { approvedBy?: string | null; assigneeId?: string | null };
    return [x.approvedBy, x.assigneeId];
  }).filter((x): x is string => !!x))];
  const approvers = approverIds.length ? await db.select({ id: users.id, fullName: users.fullName }).from(users).where(inArray(users.id, approverIds)) : [];
  const approverName = new Map(approvers.map((u) => [u.id, u.fullName]));
  return rows.map((r) => ({ ...r, departments: byTask.get(r.id) ?? [], evidenceCount: evBy.get(r.id) ?? 0,
    approvedByName: approverName.get((r as { approvedBy?: string | null }).approvedBy ?? "") ?? null,
    assigneeName: approverName.get((r as { assigneeId?: string | null }).assigneeId ?? "") ?? null,
  }));
}

export async function GET(req: NextRequest) {
  const session = await requireSession();
  if (!isSession(session)) return session;

  const level = req.nextUrl.searchParams.get("level") ?? "";
  const moduleCode = LEVEL_MODULE[level];
  if (!moduleCode) return jsonError("Thiếu hoặc sai tham số level (branch|department)");

  const scope = resolveScope(session, moduleCode, "view");
  if (!scope.allowed) return jsonError("Không có quyền xem", 403);

  if (level === "branch") {
    let rows;
    if (scope.all) {
      rows = await db.select().from(tasks).where(eq(tasks.level, "branch")).orderBy(desc(tasks.createdAt));
    } else {
      if (scope.departmentIds.length === 0) return NextResponse.json({ tasks: [] });
      const linkedTaskIds = await db
        .select({ taskId: taskDepartments.taskId })
        .from(taskDepartments)
        .where(inArray(taskDepartments.departmentId, scope.departmentIds));
      const idSet = [...new Set(linkedTaskIds.map((l) => l.taskId))];
      if (idSet.length === 0) return NextResponse.json({ tasks: [] });
      rows = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.level, "branch"), inArray(tasks.id, idSet)))
        .orderBy(desc(tasks.createdAt));
    }
    return NextResponse.json({ tasks: await attachDepartments(rows) });
  }

  // level === "department"
  const conditions = [eq(tasks.level, "department" as const)];
  if (!scope.all) {
    if (scope.departmentIds.length === 0) return NextResponse.json({ tasks: [] });
    conditions.push(inArray(tasks.departmentId, scope.departmentIds));
  }
  const rows = await db
    .select()
    .from(tasks)
    .where(and(...conditions))
    .orderBy(desc(tasks.createdAt));
  return NextResponse.json({ tasks: rows });
}

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!isSession(session)) return session;

  const body = await req.json().catch(() => null);
  const level = body?.level as string;
  const moduleCode = LEVEL_MODULE[level];
  if (!moduleCode) return jsonError("Thiếu hoặc sai level");
  if (!body?.title) return jsonError("Thiếu tiêu đề công việc");

  if (!hasAction(session, moduleCode, "create")) return jsonError("Không có quyền tạo", 403);
  const scope = resolveScope(session, moduleCode, "create");

  const common = {
    title: String(body.title),
    description: body.description ? String(body.description) : null,
    expectedOutput: body.expectedOutput?.toString().trim() || null,
    level: level as "branch" | "department",
    status: "todo" as const,
    priority: (body.priority ?? "normal") as "low" | "normal" | "high" | "urgent",
    parentTaskId: body.parentTaskId ? Number(body.parentTaskId) : null,
    createdBy: session.userId,
    dueDate: body.dueDate ? new Date(body.dueDate) : null,
  };

  if (level === "branch") {
    const rawDeptIds: unknown[] = Array.isArray(body.departmentIds)
      ? body.departmentIds
      : body.departmentId != null
        ? [body.departmentId]
        : [];
    const departmentIds = [...new Set(rawDeptIds.map((x) => Number(x)).filter(Boolean))];
    let assigneeId: string | null | undefined;
    try {
      assigneeId = await parseAssignee(body.assigneeId);
    } catch (e) {
      return jsonError((e as Error).message);
    }
    if (assigneeId && !hasAction(session, moduleCode, "assign")) return jsonError("Không có quyền giao việc cho Phó Giám đốc", 403);
    if (departmentIds.length === 0 && !assigneeId) return jsonError("Chọn ít nhất 1 phòng hoặc Phó Giám đốc nhận nhiệm vụ");

    const result = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(tasks)
        .values({
          ...common,
          departmentId: null,
          meetingId: body.meetingId ? Number(body.meetingId) : null,
          assigneeId: assigneeId ?? null,
          assigneeStatus: assigneeId ? "todo" : null,
        })
        .returning();
      if (departmentIds.length) {
        await tx.insert(taskDepartments).values(departmentIds.map((departmentId) => ({ taskId: row.id, departmentId })));
        await setTaskLead(tx, row.id, departmentIds, body.leadDepartmentId);
      }
      return row;
    });

    await notifyAssigned([result.id], session);
    const deptCodes = (await db.select({ code: departments.code }).from(departments).where(inArray(departments.id, departmentIds))).map((d) => d.code);
    const assigneeName = assigneeId ? (await db.select({ n: users.fullName }).from(users).where(eq(users.id, assigneeId)))[0]?.n : null;
    const to = [...deptCodes, ...(assigneeName ? [`PGĐ ${assigneeName}`] : [])];
    await audit(session, "task.create", `Tạo công việc "${result.title}" giao cho ${to.join(", ")}`, {
      entityId: result.id,
      meta: { departments: deptCodes, assignee: assigneeName, dueDate: result.dueDate },
    });
    const [withDepts] = await attachDepartments([result]);
    return NextResponse.json({ task: withDepts }, { status: 201 });
  }

  // level === "department"
  const departmentId = Number(body.departmentId);
  if (!departmentId) return jsonError("Thiếu phòng ban");
  if (!scope.all && !scope.departmentIds.includes(departmentId)) {
    return jsonError("Bạn không có quyền tạo việc cho phòng này", 403);
  }

  const [row] = await db.insert(tasks).values({ ...common, departmentId }).returning();
  await notifyAssigned([row.id], session);
  await audit(session, "task.create", `Tạo công việc cấp Phòng "${row.title}"`, { entityId: row.id });
  return NextResponse.json({ task: row }, { status: 201 });
}
