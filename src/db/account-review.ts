/**
 * Rà soát toàn bộ tài khoản — CHỈ ĐỌC, không thay đổi dữ liệu.
 *
 * Chạy trên máy chủ:
 *   cd /opt/phanhieu-app && npx tsx src/db/account-review.ts
 *
 * In ra: danh sách tài khoản (vai trò, phòng, trạng thái, hạn quyền, lần đăng nhập
 * gần nhất), tình trạng từng phòng (có/thiếu trưởng phòng) và các vấn đề cần xử lý
 * (mật khẩu mặc định/dễ đoán, quyền sắp hết hạn, tài khoản không có vai trò…).
 * Không bao giờ in mật khẩu.
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { db } from "./index";
import { users, userRoles, departments, auditLogs } from "./schema";
import { ROLE_LABELS, type RoleCode } from "../lib/rbac-config";

const WEAK_PASSWORDS = [
  ...[2024, 2025, 2026, 2027].map((y) => `Phanhieu@${y}`),
  "123456",
  "12345678",
  "123456789",
  "Admin@123",
  "admin123",
  "password",
];

const vnDate = (d: Date | null | undefined) =>
  d
    ? new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" }).format(d)
    : "";
const vnDateTime = (d: Date | null | undefined) =>
  d
    ? `${vnDate(d)} ${new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }).format(d)}`
    : "";
const todayStart = new Date(
  `${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date())}T00:00:00+07:00`
);
const daysUntil = (d: Date) => Math.round((d.getTime() - todayStart.getTime()) / 86400000);

async function main() {
  const allUsers = await db.select().from(users);
  const allRoles = await db.select().from(userRoles);
  const depts = await db.select().from(departments);
  const deptById = new Map(depts.map((d) => [d.id, d]));

  // Lần đăng nhập gần nhất (Lịch sử truy vết chỉ có từ khi tính năng này được bật)
  const lastLogins = await db
    .select({ actorId: auditLogs.actorId, at: sql<Date>`max(${auditLogs.createdAt})` })
    .from(auditLogs)
    .where(sql`${auditLogs.action} = 'auth.login'`)
    .groupBy(auditLogs.actorId);
  const lastLoginBy = new Map(lastLogins.map((l) => [l.actorId, l.at ? new Date(l.at) : null]));
  const [{ auditSince }] = await db.select({ auditSince: sql<Date | null>`min(${auditLogs.createdAt})` }).from(auditLogs);

  const issues: string[] = [];
  const rows = [];

  for (const u of allUsers.sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"))) {
    const roles = allRoles.filter((r) => r.userId === u.id);
    const flags: string[] = [];

    // Mật khẩu mặc định / dễ đoán (chỉ so khớp, không in mật khẩu)
    let weak = false;
    for (const pw of WEAK_PASSWORDS) {
      if (await bcrypt.compare(pw, u.passwordHash)) {
        weak = true;
        break;
      }
    }
    if (weak && u.isActive) flags.push("MẬT KHẨU MẶC ĐỊNH/DỄ ĐOÁN");

    const roleText = roles.length
      ? roles
          .map((r) => {
            const dept = r.departmentId ? deptById.get(r.departmentId)?.code ?? `#${r.departmentId}` : "";
            const expired = r.expiresAt && r.expiresAt < todayStart;
            const exp = r.expiresAt ? ` đến ${vnDate(r.expiresAt)}${expired ? " (ĐÃ HẾT HẠN)" : ""}` : "";
            if (r.expiresAt && !expired && daysUntil(r.expiresAt) <= 14 && u.isActive) {
              flags.push(`quyền hết hạn sau ${daysUntil(r.expiresAt)} ngày`);
            }
            return `${r.acting ? "Quyền " : ""}${ROLE_LABELS[r.role as RoleCode] ?? r.role}${dept ? ` ${dept}` : ""}${exp}`;
          })
          .join("; ")
      : "(không có vai trò)";
    if (!roles.length) flags.push("không có vai trò");

    const last = lastLoginBy.get(u.id) ?? null;
    rows.push({ u, roleText, last, flags });
    if (flags.length) issues.push(`- ${u.fullName} <${u.email}>: ${flags.join(", ")}`);
  }

  // Email trùng (khác hoa/thường)
  const byEmail = new Map<string, string[]>();
  for (const u of allUsers) byEmail.set(u.email.toLowerCase(), [...(byEmail.get(u.email.toLowerCase()) ?? []), u.fullName]);
  for (const [email, names] of byEmail) if (names.length > 1) issues.push(`- Email trùng ${email}: ${names.join(", ")}`);

  // ---------------------------------------------------------------- In báo cáo
  const active = allUsers.filter((u) => u.isActive).length;
  console.log("\n================ RÀ SOÁT TÀI KHOẢN PHÂN HIỆU ================");
  console.log(`Thời điểm: ${vnDateTime(new Date())}`);
  console.log(`Tổng số tài khoản: ${allUsers.length} — đang hoạt động: ${active}, tạm khoá: ${allUsers.length - active}`);
  const byRole = new Map<string, number>();
  for (const r of allRoles) {
    const u = allUsers.find((x) => x.id === r.userId);
    if (!u?.isActive) continue;
    byRole.set(r.role, (byRole.get(r.role) ?? 0) + 1);
  }
  console.log(
    "Theo vai trò (tài khoản đang hoạt động): " +
      [...byRole.entries()].map(([k, v]) => `${ROLE_LABELS[k as RoleCode] ?? k}: ${v}`).join(" · ")
  );

  console.log("\n---------------- DANH SÁCH TÀI KHOẢN ----------------");
  rows.forEach(({ u, roleText, last, flags }, i) => {
    console.log(`\n${String(i + 1).padStart(2, " ")}. ${u.fullName}  <${u.email}>${u.phone ? `  ☎ ${u.phone}` : ""}`);
    console.log(`    Trạng thái : ${u.isActive ? "Hoạt động" : "TẠM KHOÁ"}   ·   Tạo ngày ${vnDate(u.createdAt)}`);
    console.log(`    Vai trò    : ${roleText}`);
    console.log(`    Đăng nhập  : ${last ? vnDateTime(last) : "chưa ghi nhận"}`);
    if (flags.length) console.log(`    ⚠ Cần xử lý: ${flags.join(", ")}`);
  });

  console.log("\n---------------- THEO PHÒNG / ĐƠN VỊ ----------------");
  for (const d of depts.sort((a, b) => a.code.localeCompare(b.code))) {
    const heads = allRoles
      .filter((r) => r.role === "truong_phong" && r.departmentId === d.id && (!r.expiresAt || r.expiresAt >= todayStart))
      .map((r) => ({ r, u: allUsers.find((x) => x.id === r.userId) }))
      .filter((x) => x.u?.isActive);
    const names = heads.map((h) => `${h.r.acting ? "Quyền TP " : ""}${h.u!.fullName}`).join(", ");
    console.log(`${d.code.padEnd(8)} ${d.name}`);
    console.log(`         → ${names || "⚠ CHƯA CÓ TRƯỞNG PHÒNG ĐANG HOẠT ĐỘNG (phòng này không ai nhận / cập nhật việc)"}`);
    if (!heads.length) issues.push(`- Phòng ${d.code} (${d.name}) chưa có Trưởng phòng đang hoạt động`);
  }

  console.log("\n---------------- VẤN ĐỀ CẦN XỬ LÝ ----------------");
  console.log(issues.length ? issues.join("\n") : "Không phát hiện vấn đề.");
  console.log(
    `\nGhi chú: "Đăng nhập" lấy từ Lịch sử truy vết${auditSince ? `, có dữ liệu từ ${vnDateTime(new Date(auditSince))}` : " (chưa có dữ liệu)"}; trước thời điểm đó hiển thị "chưa ghi nhận".`
  );
  console.log("Script chỉ đọc dữ liệu, không thay đổi gì.\n");
  process.exit(0);
}

main().catch((e) => {
  console.error("Lỗi khi rà soát:", e);
  process.exit(1);
});
