import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { users, userRoles } from "@/db/schema";
import { and, eq, ne, sql } from "drizzle-orm";
import { hashPassword } from "@/lib/auth";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { hasAction } from "@/lib/permissions";
import { ROLE_CODES, ROLE_SCOPE } from "@/lib/rbac-config";
import { parseExpiry, todayVN } from "@/lib/role-expiry";
import { audit } from "@/lib/audit";

/**
 * Admin sửa phân quyền của một tài khoản đã có: thay TOÀN BỘ danh sách vai
 * trò bằng danh sách mới được gửi lên (đơn giản & không sợ lệch trạng thái
 * so với việc thêm/xoá từng dòng). Có thể kèm khoá/mở tài khoản.
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!isSession(session)) return session;
  if (!hasAction(session, "users", "assign")) return jsonError("Không có quyền", 403);

  const { id } = await params;
  const [target] = await db.select().from(users).where(eq(users.id, id));
  if (!target) return jsonError("Không tìm thấy tài khoản", 404);

  const body = await req.json().catch(() => null);
  if (body?.isActive === false && id === session.userId) {
    return jsonError("Không thể tự tạm khoá tài khoản của chính mình");
  }
  const roleAssignments = Array.isArray(body?.roles) ? body.roles : null;

  // ---- Thông tin cá nhân: họ tên, email đăng nhập, số điện thoại; đặt lại mật khẩu ----
  const info: Partial<typeof users.$inferInsert> = {};
  if (typeof body?.fullName === "string") {
    const v = body.fullName.trim().replace(/\s+/g, " ");
    if (!v) return jsonError("Họ tên không được để trống");
    if (v.length > 120) return jsonError("Họ tên quá dài");
    if (v !== target.fullName) info.fullName = v;
  }
  if (typeof body?.email === "string") {
    const v = body.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return jsonError("Email không hợp lệ");
    if (v !== target.email.toLowerCase()) {
      const [dup] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(sql`lower(${users.email}) = ${v}`, ne(users.id, id)));
      if (dup) return jsonError("Email này đã được dùng cho tài khoản khác");
      info.email = v;
    }
  }
  if (typeof body?.phone === "string") {
    const v = body.phone.trim();
    if (v && !/^[0-9+().\s-]{8,20}$/.test(v)) return jsonError("Số điện thoại không hợp lệ");
    if ((v || null) !== target.phone) info.phone = v || null;
  }
  let passwordReset = false;
  if (typeof body?.newPassword === "string" && body.newPassword) {
    if (body.newPassword.length < 8) return jsonError("Mật khẩu mới phải có ít nhất 8 ký tự");
    info.passwordHash = await hashPassword(body.newPassword);
    passwordReset = true;
  }

  if (roleAssignments) {
    if (roleAssignments.length === 0) return jsonError("Phải giữ ít nhất 1 vai trò");
    for (const ra of roleAssignments) {
      if (!ROLE_CODES.includes(ra.role)) return jsonError(`Vai trò không hợp lệ: ${ra.role}`);
      const scopeKind = ROLE_SCOPE[ra.role as (typeof ROLE_CODES)[number]];
      if (scopeKind === "department" && !ra.departmentId) {
        return jsonError(`Vai trò ${ra.role} cần chọn phòng ban`);
      }
      try {
        ra.expiresAt = parseExpiry(ra.expiresAt);
      } catch (e) {
        return jsonError((e as Error).message);
      }
    }
  }

  // Mở khoá: phải còn ít nhất 1 vai trò hiệu lực (chưa hết thời hạn)
  if (body?.isActive === true) {
    const today = new Date(`${todayVN()}T00:00:00Z`);
    const list: { expiresAt: Date | null }[] =
      roleAssignments ?? (await db.select().from(userRoles).where(eq(userRoles.userId, id)));
    if (!list.some((r) => !r.expiresAt || r.expiresAt >= today)) {
      return jsonError("Mọi vai trò của tài khoản này đã hết thời hạn — vào Sửa phân quyền để gia hạn trước khi mở khoá.");
    }
  }

  await db.transaction(async (tx) => {
    if (Object.keys(info).length) await tx.update(users).set(info).where(eq(users.id, id));
    if (typeof body?.isActive === "boolean") {
      await tx.update(users).set({ isActive: body.isActive }).where(eq(users.id, id));
    }
    if (roleAssignments) {
      await tx.delete(userRoles).where(eq(userRoles.userId, id));
      await tx.insert(userRoles).values(
        roleAssignments.map((ra: { role: string; departmentId?: number; acting?: boolean; expiresAt: Date | null }) => ({
          userId: id,
          role: ra.role as (typeof ROLE_CODES)[number],
          departmentId: ra.departmentId ?? null,
          acting: Boolean(ra.acting),
          expiresAt: ra.expiresAt,
        }))
      );
    }
  });

  const FIELD_VN: Record<string, string> = { fullName: "họ tên", email: "email", phone: "số điện thoại" };
  const changed = Object.keys(info).filter((k) => k !== "passwordHash");
  if (changed.length) {
    const meta: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of changed) meta[k] = { from: target[k as keyof typeof target], to: info[k as keyof typeof info] };
    await audit(session, "user.update_info", `Sửa ${changed.map((k) => FIELD_VN[k]).join(", ")} của ${target.fullName}`, { entityId: id, meta });
  }
  if (passwordReset) {
    await audit(session, "user.reset_password", `Đặt lại mật khẩu cho ${info.fullName ?? target.fullName}`, { entityId: id });
  }
  if (typeof body?.isActive === "boolean" && body.isActive !== target.isActive) {
    await audit(session, body.isActive ? "user.unlock" : "user.lock", `${body.isActive ? "Mở khoá" : "Tạm khoá"} tài khoản ${target.fullName}`, {
      entityId: id,
    });
  }
  if (roleAssignments) {
    await audit(
      session,
      "user.roles",
      `Cập nhật phân quyền ${target.fullName}: ${roleAssignments
        .map((r: { role: string; acting?: boolean; expiresAt: Date | null }) =>
          `${r.acting ? "Quyền " : ""}${r.role}${r.expiresAt ? ` đến ${r.expiresAt.toISOString().slice(0, 10).split("-").reverse().join("/")}` : ""}`
        )
        .join(", ")}`,
      { entityId: id, meta: { roles: roleAssignments } }
    );
  }
  const [updatedUser] = await db.select().from(users).where(eq(users.id, id));
  const roles = await db.select().from(userRoles).where(eq(userRoles.userId, id));
  const { passwordHash: _omit, ...safeUser } = updatedUser;

  return NextResponse.json({ user: { ...safeUser, roles } });
}
