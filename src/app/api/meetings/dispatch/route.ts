import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { departments, meetings, tasks, taskDepartments } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { hasAction } from "@/lib/permissions";
import { notifyBranchTasksAssigned } from "@/lib/email";
import { notifyAssigned } from "@/lib/notifications";
import { audit } from "@/lib/audit";
import { setTaskLead } from "@/lib/task-lead";
import { listDeputies } from "@/lib/task-assignee";

type IncomingTask = {
  title: string;
  departmentIds: number[];
  priority?: "low" | "normal" | "high" | "urgent";
  dueDate?: string | null;
  leadDepartmentId?: number | null; // phòng chủ trì (mặc định: phòng đầu tiên)
  description?: string | null; // ý chi tiết (các dòng "+" bên dưới)
  expectedOutput?: string | null; // sản phẩm / đầu ra
  assigneeId?: string | null; // Phó Giám đốc nhận việc
};

/**
 * Tạo biên bản họp VÀ toàn bộ nhiệm vụ cấp Phân Hiệu được trích xuất từ đó
 * trong một lần — dùng ở bước cuối "Gửi cho các phòng ban" ngay sau khi
 * Thư ký Phân Hiệu rà soát/sửa danh sách nhiệm vụ được trích xuất.
 */
export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!hasAction(session, "meetings", "create") || !hasAction(session, "branch_tasks", "create")) {
    return jsonError("Không có quyền", 403);
  }

  const body = await req.json().catch(() => null);
  if (!body?.title || !body?.meetingDate) return jsonError("Thiếu tiêu đề hoặc ngày họp");
  const incomingTasks = Array.isArray(body.tasks) ? (body.tasks as IncomingTask[]) : [];

  for (const t of incomingTasks) {
    if (!t.title?.toString().trim()) return jsonError("Có nhiệm vụ thiếu tiêu đề");
    if (!Array.isArray(t.departmentIds)) t.departmentIds = [];
    if (t.departmentIds.length === 0 && !t.assigneeId) {
      return jsonError(`Nhiệm vụ "${t.title}" chưa gắn Phòng hoặc Phó Giám đốc nào`);
    }
  }
  const deputyIds = new Set((await listDeputies()).map((d) => d.id));
  for (const t of incomingTasks) {
    if (t.assigneeId && !deputyIds.has(String(t.assigneeId))) return jsonError(`Nhiệm vụ "${t.title}": người nhận phải là Phó Giám đốc`);
  }

  const validDeptIds = new Set((await db.select().from(departments)).map((d) => d.id));
  for (const t of incomingTasks) {
    for (const id of t.departmentIds) {
      if (!validDeptIds.has(Number(id))) return jsonError(`Phòng ban không hợp lệ: ${id}`);
    }
  }

  const result = await db.transaction(async (tx) => {
    const [meeting] = await tx
      .insert(meetings)
      .values({
        title: String(body.title),
        meetingDate: new Date(body.meetingDate),
        content: body.content ? String(body.content) : null,
        status: "reviewed",
        createdBy: session.userId,
      })
      .returning();

    const createdTasks = [];
    for (const t of incomingTasks) {
      const [row] = await tx
        .insert(tasks)
        .values({
          title: t.title.toString().trim(),
          description: t.description?.toString().trim() || null,
          expectedOutput: t.expectedOutput?.toString().trim() || null,
          assigneeId: t.assigneeId ? String(t.assigneeId) : null,
          assigneeStatus: t.assigneeId ? "todo" : null,
          level: "branch",
          status: "todo",
          priority: t.priority ?? "normal",
          meetingId: meeting.id,
          departmentId: null,
          createdBy: session.userId,
          dueDate: t.dueDate ? new Date(t.dueDate) : null,
        })
        .returning();

      const deptIds = [...new Set(t.departmentIds.map(Number))];
      if (deptIds.length) {
        await tx.insert(taskDepartments).values(deptIds.map((departmentId) => ({ taskId: row.id, departmentId })));
        await setTaskLead(tx, row.id, deptIds, t.leadDepartmentId);
      }

      createdTasks.push({ ...row, departmentIds: deptIds });
    }

    return { meeting, tasks: createdTasks };
  });

  // Gửi email thông báo cho Trưởng phòng các đơn vị liên quan — không chặn
  // response nếu gửi mail lỗi/chậm (sendMail bên trong đã tự bắt lỗi).
  void notifyBranchTasksAssigned(
    result.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      dueDate: t.dueDate,
      departmentIds: t.departmentIds,
    }))
  );

  await notifyAssigned(
    result.tasks.map((t) => t.id),
    session
  );

  await audit(
    session,
    "meeting.dispatch",
    `Giao ${result.tasks.length} nhiệm vụ từ biên bản "${result.meeting.title}"`,
    { entityId: result.meeting.id, meta: { taskIds: result.tasks.map((t) => t.id) } }
  );
  return NextResponse.json(result, { status: 201 });
}
