import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { taskDepartments } from "@/db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Rõ trách nhiệm: đặt phòng CHỦ TRÌ cho nhiệm vụ (các phòng còn lại là PHỐI HỢP).
 * leadId không thuộc danh sách phòng của việc → lấy phòng đầu tiên trong `deptIds`.
 */
export async function setTaskLead(tx: Tx | typeof db, taskId: number, deptIds: number[], leadId?: number | null) {
  if (!deptIds.length) return null;
  const lead = leadId && deptIds.includes(Number(leadId)) ? Number(leadId) : deptIds[0];
  await tx.update(taskDepartments).set({ isLead: false }).where(eq(taskDepartments.taskId, taskId));
  await tx
    .update(taskDepartments)
    .set({ isLead: true })
    .where(and(eq(taskDepartments.taskId, taskId), inArray(taskDepartments.departmentId, [lead])));
  return lead;
}
