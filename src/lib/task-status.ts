/** Trạng thái nhiệm vụ & quy tắc gộp trạng thái của các phòng trong việc liên phòng. */
export type TaskStatus = "todo" | "in_progress" | "done";

/** Tất cả phòng xong → Hoàn thành; chưa phòng nào bắt đầu → Cần làm; còn lại → Đang thực hiện. */
export function deriveStatus(statuses: TaskStatus[]): TaskStatus {
  if (statuses.length === 0) return "todo";
  if (statuses.every((s) => s === "done")) return "done";
  if (statuses.every((s) => s === "todo")) return "todo";
  return "in_progress";
}

/** Trạng thái chung từ các phần việc: các phòng + phần của PGĐ nhận việc (nếu có). */
export function overallStatus(deptStatuses: TaskStatus[], assignee?: { id: string | null; status: TaskStatus | null }): TaskStatus {
  const parts = [...deptStatuses];
  if (assignee?.id) parts.push(assignee.status ?? "todo");
  return deriveStatus(parts);
}

type DeptLike = { id: number; status?: TaskStatus };
type TaskLike = { level: string; status: TaskStatus; departments?: DeptLike[] };
type ViewerRole = { role: string; departmentId: number | null };

/** Người xem có phạm vi toàn Phân hiệu (Admin, Ban Giám đốc, Thư ký) */
export function isWholeBranchViewer(roles: ViewerRole[] | undefined) {
  return (roles ?? []).some((r) => ["admin", "bgd", "pgd", "tkph", "theo_doi"].includes(r.role));
}

/**
 * Trạng thái hiển thị cho người xem: Trưởng phòng thấy trạng thái PHẦN VIỆC của phòng mình;
 * lãnh đạo / Thư ký thấy trạng thái chung của cả việc.
 */
export function viewerStatus(task: TaskLike, roles: ViewerRole[] | undefined): TaskStatus {
  if (task.level !== "branch" || isWholeBranchViewer(roles)) return task.status;
  const mine = new Set((roles ?? []).map((r) => r.departmentId).filter((x): x is number => x != null));
  const own = (task.departments ?? []).filter((d) => mine.has(d.id) && d.status);
  return own.length ? deriveStatus(own.map((d) => d.status!)) : task.status;
}

/** "1/2 phòng xong" cho việc liên phòng (null nếu không phải liên phòng) */
export function deptProgress(task: TaskLike): { done: number; total: number } | null {
  const ds = task.departments ?? [];
  if (task.level !== "branch" || ds.length < 2) return null;
  return { done: ds.filter((d) => d.status === "done").length, total: ds.length };
}

export const STATUS_VN: Record<TaskStatus, string> = { todo: "Cần làm", in_progress: "Đang thực hiện", done: "Hoàn thành" };
