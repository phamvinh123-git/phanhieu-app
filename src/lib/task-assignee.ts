import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { userRoles, users } from "@/db/schema";
import { roleIsActive } from "./role-expiry";

/**
 * Phó Giám đốc nhận việc: khi việc thuộc Ban Giám đốc, Thư ký chọn đích danh
 * một Phó Giám đốc nhận việc. PGĐ tự cập nhật phần việc của mình, nộp minh chứng.
 */
export async function listDeputies(): Promise<{ id: string; fullName: string }[]> {
  const rows = await db
    .selectDistinct({ id: users.id, fullName: users.fullName })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(eq(userRoles.role, "pgd"), eq(users.isActive, true), roleIsActive()));
  return rows.sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));
}

/** Chuẩn hoá giá trị assigneeId gửi lên: undefined = không đổi, null = bỏ, string = PGĐ hợp lệ. Ném lỗi nếu sai. */
export async function parseAssignee(v: unknown): Promise<string | null | undefined> {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const id = String(v);
  const ok = (await listDeputies()).some((d) => d.id === id);
  if (!ok) throw new Error("Người nhận việc phải là Phó Giám đốc đang hoạt động");
  return id;
}
