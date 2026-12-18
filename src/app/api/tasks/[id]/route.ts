import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { tasks, taskStatusHistory, taskDepartments, departments } from "@/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { hasAction, resolveScope, type ScopeFilter } from "@/lib/permissions";
import type { ModuleCode } from "@/lib/rbac-config";
import { audit } from "@/lib/audit";
import { setTaskLead } from "@/lib/task-lead";
import { deleteEvidenceFile, evidenceFilesOfTasks } from "@/lib/evidence-files";
import { notifyAssigned } from "@/lib/notifications";
import { overallStatus, STATUS_VN, type TaskStatus } from "@/lib/task-status";
import { parseAssignee } from "@/lib/task-assignee";
import { users } from "@/db/schema";

/** Phòng của nhiệm vụ kèm trạng thái phần việc của từng phòng */
async function taskDeptRows(taskId: number) {
  return db
    .select({
      rowId: taskDepartments.id,
      id: departments.id,
      code: departments.code,
      name: departments.name,
      status: taskDepartments.status,
      prevStatus: taskDepartments.prevStatus,
    })
    .from(taskDepartments)
    .innerJoin(departments, eq(departments.id, taskDepartments.departmentId))
    .where(eq(taskDepartments.taskId, taskId))
    .orderBy(desc(taskDepartments.isLead), taskDepartments.id); // phòng chủ trì đứng đầu
}
const publicDepts = (rows: Awaited<ReturnType<typeof taskDeptRows>>) =>
  rows.map(({ id, code, name, status }) => ({ id, code, name, status }));

const LEVEL_MODULE: Record<string, ModuleCode> = {
  branch: "branch_tasks",
  department: "department_tasks",
};

const VALID_STATUS = ["todo", "in_progress", "done"] as const;

async function getTaskDepartmentIds(taskId: number): Promise<number[]> {
  const rows = await db.select().from(taskDepartments).where(eq(taskDepartments.taskId, taskId));
  return rows.map((r) => r.departmentId);
}

async function inTaskScope(task: typeof tasks.$inferSelect, scope: ScopeFilter): Promise<boolean> {
  if (scope.all) return true;
  if (task.level === "department") {
    return task.departmentId != null && scope.departmentIds.includes(task.departmentId);
  }
  const deptIds = await getTaskDepartmentIds(task.id);
  return deptIds.some((id) => scope.departmentIds.includes(id));
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  const { id } = await params;

  const [task] = await db.select().from(tasks).where(eq(tasks.id, Number(id)));
  if (!task) return jsonError("Không tìm thấy công việc", 404);

  const moduleCode = LEVEL_MODULE[task.level];
  const scope = resolveScope(session, moduleCode, "view");
  if (!scope.allowed || !(await inTaskScope(task, scope))) {
    return jsonError("Không có quyền xem công việc này", 403);
  }

  const children = await db.select().from(tasks).where(eq(tasks.parentTaskId, task.id));

  const taskDepts = task.level === "branch" ? publicDepts(await taskDeptRows(task.id)) : [];

  return NextResponse.json({ task: { ...task, departments: taskDepts }, children });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  const { id } = await params;
  const taskId = Number(id);

  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
  if (!task) return jsonError("Không tìm thấy công việc", 404);

  const moduleCode = LEVEL_MODULE[task.level];
  const body = await req.json().catch(() => null);
  if (!body) return jsonError("Dữ liệu không hợp lệ");

  const updates: Partial<typeof tasks.$inferInsert> = {};

  // ---- Nhiệm vụ cấp Phân hiệu: trạng thái theo TỪNG PHÒNG --------------------------
  // Trưởng phòng chỉ đổi phần việc của phòng mình; Thư ký (phạm vi toàn Phân hiệu) đổi cho cả việc.
  // Trạng thái chung = gộp trạng thái các phòng (deriveStatus).
  let deptStatusNote: string | null = null;
  if (body.status && task.level === "branch") {
    const canMoveGeneral =
      hasAction(session, moduleCode, "update_status") || hasAction(session, moduleCode, "create");
    const isAssignee = !!task.assigneeId && task.assigneeId === session.userId;
    if (!canMoveGeneral && !isAssignee) return jsonError("Không có quyền cập nhật trạng thái", 403);

    const rows = await taskDeptRows(task.id);
    let mine: typeof rows = [];
    let scopeAll = false;
    if (canMoveGeneral) {
      const statusAction = hasAction(session, moduleCode, "update_status") ? "update_status" : "create";
      const statusScope = resolveScope(session, moduleCode, statusAction);
      scopeAll = statusScope.all;
      mine = statusScope.all ? rows : rows.filter((d) => statusScope.departmentIds.includes(d.id));
    }
    // Phần việc của Phó Giám đốc nhận việc: do chính PGĐ đó cập nhật (Thư ký cập nhật cả việc)
    const assigneePart = !!task.assigneeId && (scopeAll || isAssignee);
    if (mine.length === 0 && !assigneePart) return jsonError("Công việc ngoài phạm vi của bạn", 403);
    let aStatus = (task.assigneeStatus ?? "todo") as TaskStatus;

    const now = new Date();
    const changes: { code: string; from: TaskStatus; to: TaskStatus }[] = [];
    if (body.status === "reopen") {
      // Mở lại: mỗi phòng đang "Hoàn thành" quay về trạng thái trước đó của phòng
      const doneRows = mine.filter((d) => d.status === "done");
      const assigneeDone = assigneePart && aStatus === "done";
      if (doneRows.length === 0 && !assigneeDone) return jsonError("Phần việc của bạn chưa ở trạng thái Hoàn thành");
      let fallback: TaskStatus = "todo";
      if (scopeAll) {
        const [last] = await db
          .select({ fromStatus: taskStatusHistory.fromStatus })
          .from(taskStatusHistory)
          .where(and(eq(taskStatusHistory.taskId, task.id), eq(taskStatusHistory.toStatus, "done")))
          .orderBy(desc(taskStatusHistory.changedAt), desc(taskStatusHistory.id))
          .limit(1);
        if (last?.fromStatus && last.fromStatus !== "done") fallback = last.fromStatus;
      }
      for (const d of doneRows) {
        const to: TaskStatus = d.prevStatus && d.prevStatus !== "done" ? d.prevStatus : fallback;
        changes.push({ code: d.code, from: d.status, to });
        await db.update(taskDepartments).set({ status: to, prevStatus: d.status, statusUpdatedAt: now }).where(eq(taskDepartments.id, d.rowId));
      }
      if (assigneeDone) {
        const prev = task.assigneePrevStatus as TaskStatus | null;
        const to: TaskStatus = prev && prev !== "done" ? prev : fallback;
        changes.push({ code: "PGĐ", from: "done", to });
        updates.assigneeStatus = to;
        updates.assigneePrevStatus = "done";
        aStatus = to;
      }
    } else {
      if (!VALID_STATUS.includes(body.status)) return jsonError("Trạng thái không hợp lệ");
      for (const d of mine) {
        if (d.status === body.status) continue;
        changes.push({ code: d.code, from: d.status, to: body.status });
        await db.update(taskDepartments).set({ status: body.status, prevStatus: d.status, statusUpdatedAt: now }).where(eq(taskDepartments.id, d.rowId));
      }
      if (assigneePart && aStatus !== body.status) {
        changes.push({ code: "PGĐ", from: aStatus, to: body.status });
        updates.assigneeStatus = body.status;
        updates.assigneePrevStatus = aStatus;
        aStatus = body.status;
      }
    }

    const after = await taskDeptRows(task.id);
    const overall = overallStatus(after.map((d) => d.status), { id: task.assigneeId, status: aStatus });
    if (overall !== task.status) {
      updates.status = overall;
      await db.insert(taskStatusHistory).values({ taskId: task.id, fromStatus: task.status, toStatus: overall, changedBy: session.userId });
    }
    if (changes.length) {
      const joint = after.length + (task.assigneeId ? 1 : 0) > 1;
      deptStatusNote =
        `"${task.title}": ` +
        changes.map((c) => `${joint ? `${c.code} ` : ""}${STATUS_VN[c.from]} → ${STATUS_VN[c.to]}`).join("; ") +
        (joint && overall !== task.status ? ` (cả việc: ${STATUS_VN[task.status]} → ${STATUS_VN[overall]})` : "");
    }
    delete body.status; // đã xử lý xong, không chạy nhánh trạng thái chung bên dưới
  }

  // ---- Mở lại việc đã hoàn thành: quay về đúng trạng thái trước khi hoàn thành --
  if (body.status === "reopen") {
    if (task.status !== "done") return jsonError("Công việc chưa ở trạng thái Hoàn thành");
    const [last] = await db
      .select({ fromStatus: taskStatusHistory.fromStatus })
      .from(taskStatusHistory)
      .where(and(eq(taskStatusHistory.taskId, task.id), eq(taskStatusHistory.toStatus, "done")))
      .orderBy(desc(taskStatusHistory.changedAt), desc(taskStatusHistory.id))
      .limit(1);
    body.status = last?.fromStatus && last.fromStatus !== "done" ? last.fromStatus : "todo";
  }

  // ---- Cập nhật trạng thái (kéo-thả Kanban) --------------------------------
  if (body.status && body.status !== task.status) {
    if (!VALID_STATUS.includes(body.status)) return jsonError("Trạng thái không hợp lệ");

    const canMoveGeneral =
      hasAction(session, moduleCode, "update_status") || hasAction(session, moduleCode, "create");
    if (!canMoveGeneral) return jsonError("Không có quyền cập nhật trạng thái", 403);

    const statusAction = hasAction(session, moduleCode, "update_status") ? "update_status" : "create";
    const statusScope = resolveScope(session, moduleCode, statusAction);
    if (!(await inTaskScope(task, statusScope))) return jsonError("Công việc ngoài phạm vi của bạn", 403);

    updates.status = body.status;
    await db.insert(taskStatusHistory).values({
      taskId: task.id,
      fromStatus: task.status,
      toStatus: body.status,
      changedBy: session.userId,
    });
  }

  // ---- Sửa nội dung ----------------------------------------------------------
  const canEdit = hasAction(session, moduleCode, "create") || hasAction(session, moduleCode, "assign");
  if (canEdit) {
    const editScope = resolveScope(
      session,
      moduleCode,
      hasAction(session, moduleCode, "assign") ? "assign" : "create"
    );
    if (await inTaskScope(task, editScope)) {
      if (typeof body.title === "string" && body.title.trim()) updates.title = body.title.trim();
      if (typeof body.description === "string") updates.description = body.description;
      if (typeof body.expectedOutput === "string") updates.expectedOutput = body.expectedOutput.trim() || null;
      if (body.priority) updates.priority = body.priority;
      if (body.dueDate !== undefined) updates.dueDate = body.dueDate ? new Date(body.dueDate) : null;
    }
  }

  // ---- Đổi Phó Giám đốc nhận việc — người có quyền giao việc (Thư ký) ----
  let assigneeChange: { from: string; to: string } | null = null;
  if (body.assigneeId !== undefined && task.level === "branch") {
    if (!hasAction(session, moduleCode, "assign") || !(await inTaskScope(task, resolveScope(session, moduleCode, "assign")))) {
      return jsonError("Không có quyền giao việc cho Phó Giám đốc", 403);
    }
    let next: string | null | undefined;
    try {
      next = await parseAssignee(body.assigneeId);
    } catch (e) {
      return jsonError((e as Error).message);
    }
    if (next !== undefined && next !== task.assigneeId) {
      const deptRowsNow = await taskDeptRows(task.id);
      if (!next && deptRowsNow.length === 0 && !(Array.isArray(body.departmentIds) && body.departmentIds.length)) {
        return jsonError("Việc chưa có phòng nào — không thể bỏ Phó Giám đốc nhận việc");
      }
      const name = async (id: string | null) =>
        id ? (await db.select({ n: users.fullName }).from(users).where(eq(users.id, id)))[0]?.n ?? "?" : "—";
      assigneeChange = { from: await name(task.assigneeId), to: await name(next) };
      updates.assigneeId = next;
      updates.assigneeStatus = next ? "todo" : null;
      updates.assigneePrevStatus = null;
      const overall = overallStatus(deptRowsNow.map((d) => d.status), { id: next, status: next ? "todo" : null });
      const current = (updates.status as TaskStatus | undefined) ?? task.status;
      if (overall !== current) {
        updates.status = overall;
        await db.insert(taskStatusHistory).values({ taskId: task.id, fromStatus: task.status, toStatus: overall, changedBy: session.userId });
      }
    }
  }
  const assigneeAfter = updates.assigneeId !== undefined ? updates.assigneeId : task.assigneeId;
  const assigneeStatusAfter = (updates.assigneeStatus !== undefined ? updates.assigneeStatus : task.assigneeStatus) as TaskStatus | null;

  // ---- Đổi phòng phụ trách (nhiệm vụ cấp Phân hiệu) — người có quyền giao việc ----
  let deptChange: { from: string[]; to: string[] } | null = null;
  let leadChange: { from: string; to: string } | null = null;
  const wantsLead = body.leadDepartmentId != null && task.level === "branch";
  const leadBefore = wantsLead || Array.isArray(body.departmentIds) ? (await taskDeptRows(task.id))[0] : undefined;
  if (Array.isArray(body.departmentIds) && task.level === "branch" && hasAction(session, moduleCode, "assign")) {
    if (!(await inTaskScope(task, resolveScope(session, moduleCode, "assign")))) {
      return jsonError("Công việc ngoài phạm vi của bạn", 403);
    }
    const nextIds = [...new Set((body.departmentIds as unknown[]).map((x) => Number(x)).filter(Boolean))];
    if (nextIds.length === 0 && !assigneeAfter) return jsonError("Chọn ít nhất 1 phòng hoặc Phó Giám đốc nhận việc");
    const valid = nextIds.length ? await db.select().from(departments).where(inArray(departments.id, nextIds)) : [];
    if (valid.length !== nextIds.length) return jsonError("Phòng ban không hợp lệ");
    const curIds = await getTaskDepartmentIds(task.id);
    const same = curIds.length === nextIds.length && curIds.every((x) => nextIds.includes(x));
    if (!same) {
      const all = await db.select().from(departments);
      const code = (id: number) => all.find((d) => d.id === id)?.code ?? String(id);
      // Giữ nguyên trạng thái phần việc của các phòng vẫn còn; phòng mới thêm bắt đầu từ "Cần làm"
      const removed = curIds.filter((x) => !nextIds.includes(x));
      const added = nextIds.filter((x) => !curIds.includes(x));
      await db.transaction(async (tx) => {
        if (removed.length) {
          await tx
            .delete(taskDepartments)
            .where(and(eq(taskDepartments.taskId, task.id), inArray(taskDepartments.departmentId, removed)));
        }
        if (added.length) {
          await tx.insert(taskDepartments).values(added.map((departmentId) => ({ taskId: task.id, departmentId })));
        }
      });
      // Giữ phòng chủ trì cũ nếu vẫn còn trong danh sách (trừ khi chọn phòng chủ trì khác)
      if (nextIds.length) await setTaskLead(db, task.id, nextIds, wantsLead ? Number(body.leadDepartmentId) : leadBefore?.id);
      deptChange = { from: curIds.map(code), to: nextIds.map(code) };
      const overall = overallStatus((await taskDeptRows(task.id)).map((d) => d.status), { id: assigneeAfter ?? null, status: assigneeStatusAfter });
      const current = (updates.status as TaskStatus | undefined) ?? task.status;
      if (overall !== current) {
        updates.status = overall;
        await db.insert(taskStatusHistory).values({ taskId: task.id, fromStatus: task.status, toStatus: overall, changedBy: session.userId });
      }
    }
  }

  // ---- Đổi phòng chủ trì (rõ trách nhiệm) — người có quyền giao việc ----
  if (wantsLead) {
    if (!hasAction(session, moduleCode, "assign") || !(await inTaskScope(task, resolveScope(session, moduleCode, "assign")))) {
      return jsonError("Không có quyền đổi phòng chủ trì", 403);
    }
    const rowsNow = await taskDeptRows(task.id);
    const target = rowsNow.find((d) => d.id === Number(body.leadDepartmentId));
    if (!target) return jsonError("Phòng chủ trì phải là một trong các phòng được giao");
    if (!deptChange) await setTaskLead(db, task.id, rowsNow.map((d) => d.id), target.id);
    if (leadBefore?.id !== target.id) leadChange = { from: leadBefore?.code ?? "—", to: target.code };
  }

  if (Object.keys(updates).length === 0 && leadChange && !deptChange) {
    await audit(session, "task.update", `Đổi phòng chủ trì "${task.title}": ${leadChange.from} → ${leadChange.to}`, { entityId: task.id });
    const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    return NextResponse.json({ task: { ...row, departments: publicDepts(await taskDeptRows(task.id)) } });
  }
  if (Object.keys(updates).length === 0 && !deptChange && wantsLead) {
    const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    return NextResponse.json({ task: { ...row, departments: publicDepts(await taskDeptRows(task.id)) } });
  }

  if (Object.keys(updates).length === 0 && deptChange) {
    await audit(session, "task.update", `Đổi phòng phụ trách "${task.title}": ${deptChange.from.join(", ")} → ${deptChange.to.join(", ")}${leadChange ? ` (chủ trì: ${leadChange.to})` : ""}`, {
      entityId: task.id,
      meta: { departments: deptChange },
    });
    await notifyAssigned([task.id], session); // phòng mới thêm nhận thông báo (phòng cũ không bị báo lại)
    const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    return NextResponse.json({ task: { ...row, departments: publicDepts(await taskDeptRows(task.id)) } });
  }

  // Chỉ phần việc của phòng thay đổi, trạng thái chung giữ nguyên
  if (Object.keys(updates).length === 0 && deptStatusNote) {
    await audit(session, "task.status", deptStatusNote, { entityId: task.id });
    const [row] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    return NextResponse.json({ task: { ...row, departments: publicDepts(await taskDeptRows(task.id)) } });
  }

  if (Object.keys(updates).length === 0) {
    return jsonError("Không có thay đổi hợp lệ hoặc không có quyền", 403);
  }

  updates.updatedAt = new Date();
  // Rời trạng thái Hoàn thành → kết quả duyệt cũ không còn giá trị (hoàn thành lại sẽ phải duyệt lại)
  if (updates.status && updates.status !== "done") {
    updates.approvedAt = null;
    updates.approvedBy = null;
  }
  const [row] = await db.update(tasks).set(updates).where(eq(tasks.id, taskId)).returning();

  if (deptStatusNote) {
    await audit(session, "task.status", deptStatusNote, { entityId: task.id, meta: { from: task.status, to: row.status } });
  } else if (updates.status) {
    await audit(
      session,
      "task.status",
      `"${task.title}": ${STATUS_VN[task.status] ?? task.status} → ${STATUS_VN[updates.status] ?? updates.status}`,
      { entityId: task.id, meta: { from: task.status, to: updates.status } }
    );
  }
  const ymd = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  if (updates.title !== undefined && updates.title !== task.title) changed.title = { from: task.title, to: updates.title };
  if (updates.description !== undefined && updates.description !== task.description)
    changed.description = { from: task.description, to: updates.description };
  if (updates.expectedOutput !== undefined && updates.expectedOutput !== task.expectedOutput)
    changed.expectedOutput = { from: task.expectedOutput, to: updates.expectedOutput };
  if (updates.priority !== undefined && updates.priority !== task.priority) changed.priority = { from: task.priority, to: updates.priority };
  if (updates.dueDate !== undefined && ymd(updates.dueDate) !== ymd(task.dueDate))
    changed.dueDate = { from: ymd(task.dueDate), to: ymd(updates.dueDate) };
  if (deptChange) changed.departments = { from: deptChange.from.join(", "), to: deptChange.to.join(", ") };
  if (leadChange) changed.lead = leadChange;
  if (assigneeChange) changed.assignee = assigneeChange;
  if (Object.keys(changed).length) {
    const FIELD_VN: Record<string, string> = { title: "tiêu đề", description: "mô tả", expectedOutput: "sản phẩm đầu ra", priority: "mức ưu tiên", dueDate: "hạn", departments: "phòng phụ trách", lead: "phòng chủ trì", assignee: "Phó Giám đốc nhận việc" };
    await audit(session, "task.update", `Sửa ${Object.keys(changed).map((k) => FIELD_VN[k]).join(", ")} của "${row.title}"`, {
      entityId: task.id,
      meta: changed,
    });
  }
  if (deptChange || assigneeChange?.to !== undefined && updates.assigneeId) await notifyAssigned([task.id], session);
  const depts = task.level === "branch" ? publicDepts(await taskDeptRows(task.id)) : undefined;
  return NextResponse.json({ task: depts ? { ...row, departments: depts } : row });
}

/** Xoá một nhiệm vụ (người có quyền giao việc, ví dụ Thư ký Phân hiệu). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  const { id } = await params;
  const [task] = await db.select().from(tasks).where(eq(tasks.id, Number(id)));
  if (!task) return jsonError("Không tìm thấy công việc", 404);
  const moduleCode = LEVEL_MODULE[task.level];
  if (!hasAction(session, moduleCode, "assign")) return jsonError("Không có quyền xoá công việc", 403);
  if (!(await inTaskScope(task, resolveScope(session, moduleCode, "assign")))) {
    return jsonError("Công việc ngoài phạm vi của bạn", 403);
  }
  const deptIds = await getTaskDepartmentIds(task.id);
  const codes = deptIds.length
    ? (await db.select().from(departments).where(inArray(departments.id, deptIds))).map((d) => d.code)
    : [];
  const evidenceFiles = await evidenceFilesOfTasks([task.id]);
  await db.delete(tasks).where(eq(tasks.id, task.id)); // minh chứng xoá theo (cascade)
  await Promise.all(evidenceFiles.map(deleteEvidenceFile));
  await audit(session, "task.delete", `Xoá công việc "${task.title}"${codes.length ? ` (${codes.join(", ")})` : ""}`, {
    entityId: task.id,
    meta: { meetingId: task.meetingId, status: task.status },
  });
  return NextResponse.json({ ok: true });
}
