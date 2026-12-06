import { and, asc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db";
import { departments, userRoles, users, workSchedules } from "@/db/schema";
import { roleIsActive } from "./role-expiry";
import type { SessionPayload } from "./auth";

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Phòng có Trưởng phòng được xem lịch Ban Giám đốc (Tổ chức – Hành chính – Quản trị) */
export const SCHEDULE_VIEWER_DEPT_CODE = "TCHCQT";

/**
 * Xem lịch: Ban Giám đốc, Quản trị, và Trưởng phòng TCHCQT (theo chức vụ, không theo tên người).
 * Nhập/sửa lịch của chính mình: Ban Giám đốc.
 */
export async function canViewSchedule(s: SessionPayload) {
  if (s.roles.some((r) => r.role === "bgd" || r.role === "admin")) return true;
  const tpDepts = s.roles.filter((r) => r.role === "truong_phong" && r.departmentId != null).map((r) => r.departmentId!);
  if (!tpDepts.length) return false;
  const [d] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, SCHEDULE_VIEWER_DEPT_CODE));
  return !!d && tpDepts.includes(d.id);
}
export const canEditSchedule = (s: SessionPayload) => s.roles.some((r) => r.role === "bgd");

/** Thành viên Ban Giám đốc đang hoạt động (cột của bảng lịch) */
export async function scheduleMembers() {
  const rows = await db
    .selectDistinct({ id: users.id, fullName: users.fullName })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(eq(userRoles.role, "bgd"), eq(users.isActive, true), roleIsActive()));
  return rows.sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));
}

export async function scheduleBetween(from: string, to: string) {
  return db
    .select({
      id: workSchedules.id,
      userId: workSchedules.userId,
      userName: users.fullName,
      day: workSchedules.day,
      startTime: workSchedules.startTime,
      endTime: workSchedules.endTime,
      title: workSchedules.title,
      location: workSchedules.location,
      note: workSchedules.note,
    })
    .from(workSchedules)
    .innerJoin(users, eq(users.id, workSchedules.userId))
    .where(and(gte(workSchedules.day, from), lte(workSchedules.day, to)))
    .orderBy(asc(workSchedules.day), asc(workSchedules.startTime));
}

/** Kiểm tra dữ liệu nhập; trả về thông báo lỗi hoặc giá trị đã chuẩn hoá */
export function parseScheduleBody(body: Record<string, unknown> | null) {
  const day = String(body?.day ?? "");
  const startTime = String(body?.startTime ?? "");
  const endTime = String(body?.endTime ?? "");
  const title = String(body?.title ?? "").trim();
  if (!DAY_RE.test(day) || isNaN(Date.parse(day))) return { error: "Ngày không hợp lệ" } as const;
  if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) return { error: "Giờ không hợp lệ (dạng HH:MM)" } as const;
  if (endTime <= startTime) return { error: "Giờ kết thúc phải sau giờ bắt đầu" } as const;
  if (!title) return { error: "Nhập nội dung công việc" } as const;
  const location = String(body?.location ?? "").trim() || null;
  const note = String(body?.note ?? "").trim() || null;
  return { value: { day, startTime, endTime, title: title.slice(0, 500), location: location?.slice(0, 200) ?? null, note: note?.slice(0, 1000) ?? null } } as const;
}

/** Lịch khác của cùng người bị trùng giờ trong cùng ngày */
export async function overlapsOf(userId: string, day: string, startTime: string, endTime: string, exceptId?: number) {
  const same = await db
    .select()
    .from(workSchedules)
    .where(and(eq(workSchedules.userId, userId), eq(workSchedules.day, day)));
  return same.filter((x) => x.id !== exceptId && x.startTime < endTime && startTime < x.endTime);
}

export const vnDay = (d: string) => d.split("-").reverse().join("/");
