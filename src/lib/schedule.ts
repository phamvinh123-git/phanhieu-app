import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { departments, userRoles, users, workSchedules } from "@/db/schema";
import { roleIsActive } from "./role-expiry";
import type { SessionPayload } from "./auth";

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Phòng có Trưởng phòng được xem lịch Ban Giám đốc (Tổ chức – Hành chính – Quản trị) */
export const SCHEDULE_VIEWER_DEPT_CODE = "TCHCQT";

/**
 * Xem lịch: Giám đốc, Phó Giám đốc, Quản trị, và Trưởng phòng TCHCQT (theo chức vụ, không theo tên người).
 * Nhập/sửa lịch của chính mình: Giám đốc, Phó Giám đốc.
 */
export async function canViewSchedule(s: SessionPayload) {
  if (s.roles.some((r) => r.role === "bgd" || r.role === "pgd" || r.role === "admin")) return true;
  const tpDepts = s.roles.filter((r) => r.role === "truong_phong" && r.departmentId != null).map((r) => r.departmentId!);
  if (!tpDepts.length) return false;
  const [d] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, SCHEDULE_VIEWER_DEPT_CODE));
  return !!d && tpDepts.includes(d.id);
}
export const canEditSchedule = (s: SessionPayload) => s.roles.some((r) => r.role === "bgd" || r.role === "pgd");

/**
 * Người chỉ có vai trò Phó Giám đốc (không là Giám đốc/Quản trị/Trưởng phòng TCHCQT) chỉ thấy lịch
 * của các Phó Giám đốc — không thấy lịch của Giám đốc.
 */
export async function onlyDeputyView(s: SessionPayload) {
  if (!s.roles.some((r) => r.role === "pgd")) return false;
  if (s.roles.some((r) => r.role === "bgd" || r.role === "admin")) return false;
  const tpDepts = s.roles.filter((r) => r.role === "truong_phong" && r.departmentId != null).map((r) => r.departmentId!);
  if (tpDepts.length) {
    const [d] = await db.select({ id: departments.id }).from(departments).where(eq(departments.code, SCHEDULE_VIEWER_DEPT_CODE));
    if (d && tpDepts.includes(d.id)) return false;
  }
  return true;
}

/** Thành viên Ban Giám đốc đang hoạt động (cột của bảng lịch): Giám đốc trước, rồi các Phó Giám đốc */
export async function scheduleMembers(deputiesOnly = false) {
  const rows = await db
    .select({ id: users.id, fullName: users.fullName, role: userRoles.role })
    .from(userRoles)
    .innerJoin(users, eq(users.id, userRoles.userId))
    .where(and(inArray(userRoles.role, deputiesOnly ? ["pgd"] : ["bgd", "pgd"]), eq(users.isActive, true), roleIsActive()));
  const byId = new Map<string, { id: string; fullName: string; position: "Giám đốc" | "Phó Giám đốc" }>();
  for (const r of rows) {
    const cur = byId.get(r.id);
    if (!cur || r.role === "bgd") byId.set(r.id, { id: r.id, fullName: r.fullName, position: r.role === "bgd" ? "Giám đốc" : "Phó Giám đốc" });
  }
  return [...byId.values()].sort(
    (a, b) => (a.position === b.position ? a.fullName.localeCompare(b.fullName, "vi") : a.position === "Giám đốc" ? -1 : 1)
  );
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
      allDay: workSchedules.allDay,
      fromGoogle: sql<boolean>`${workSchedules.feedId} is not null`,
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
  return same.filter((x) => x.id !== exceptId && !x.allDay && x.startTime < endTime && startTime < x.endTime);
}

export const vnDay = (d: string) => d.split("-").reverse().join("/");
