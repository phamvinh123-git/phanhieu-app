/**
 * BẢNG PHÂN QUYỀN (RBAC) — nguồn duy nhất cho toàn hệ thống.
 *
 * Mọi kiểm tra quyền trên server (API routes) và mọi hiển thị menu trên
 * sidebar đều đọc từ đây, để tài liệu và code không bao giờ lệch nhau.
 *
 * Phiên bản rút gọn: chỉ còn 4 vai trò (đã bỏ Thư ký phòng, Trưởng nhóm,
 * Chuyên viên). Trưởng phòng giờ tự chia nhỏ & tự quản lý toàn bộ công
 * việc của phòng mình bằng Kanban cấp Phòng, không cần bước duyệt nữa vì
 * không còn ai nộp việc lên để chờ duyệt.
 */

export const ROLE_CODES = ["admin", "bgd", "pgd", "tkph", "theo_doi", "truong_phong"] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

export const ROLE_LABELS: Record<RoleCode, string> = {
  admin: "Quản trị hệ thống",
  bgd: "Giám đốc",
  pgd: "Phó Giám đốc",
  tkph: "Thư ký Phân Hiệu",
  theo_doi: "Theo dõi (chỉ xem)",
  truong_phong: "Trưởng phòng",
};

/** Nhãn vai trò, có tiền tố "Quyền" khi giữ quyền tạm thời. */
export function roleLabel(role: RoleCode, acting?: boolean | null): string {
  if (!acting) return ROLE_LABELS[role];
  if (role === "bgd") return "Quyền Giám đốc";
  if (role === "pgd") return "Quyền Phó Giám đốc";
  if (role === "theo_doi") return "Theo dõi (chỉ xem, có thời hạn)";
  return `Quyền ${ROLE_LABELS[role]}`;
}

// Vai trò có gắn phạm vi (scope) theo phòng hay không.
export const ROLE_SCOPE: Record<RoleCode, "none" | "department"> = {
  admin: "none",
  bgd: "none",
  pgd: "none",
  tkph: "none",
  theo_doi: "none",
  truong_phong: "department",
};

export const MODULE_CODES = [
  "users", // Quản lý người dùng & phân quyền
  "meetings", // Biên bản họp chủ chốt
  "branch_tasks", // Nhiệm vụ cấp Phân Hiệu
  "department_tasks", // Nhiệm vụ cấp Phòng
  "reports", // Báo cáo & thống kê
  "schedule", // Lịch làm việc Ban Giám đốc
] as const;

export type ModuleCode = (typeof MODULE_CODES)[number];

export type Action = "create" | "view" | "assign" | "update_status" | "comment";

export const MODULE_LABELS: Record<ModuleCode, string> = {
  users: "Quản lý người dùng & phân quyền",
  meetings: "Biên bản họp chủ chốt",
  branch_tasks: "Nhiệm vụ cấp Phân Hiệu",
  department_tasks: "Nhiệm vụ cấp Phòng",
  reports: "Báo cáo & thống kê",
  schedule: "Lịch làm việc Ban Giám đốc",
};

/**
 * Ma trận quyền: role -> module -> danh sách action được phép.
 * "view" luôn ngầm định là "view trong phạm vi của mình" (xem code
 * scope-resolver trong lib/permissions.ts để biết phạm vi cụ thể).
 */
export const PERMISSION_MATRIX: Record<RoleCode, Record<ModuleCode, Action[]>> = {
  admin: {
    users: ["create", "view", "assign"],
    meetings: ["view"],
    branch_tasks: ["view"],
    department_tasks: ["view"],
    reports: ["view"],
    schedule: ["view"],
  },
  bgd: {
    users: [],
    meetings: ["view", "comment"],
    branch_tasks: ["view", "comment"],
    department_tasks: ["view"],
    reports: ["view"],
    schedule: ["view", "create"],
  },
  // Phó Giám đốc: như Giám đốc về công việc/biên bản/báo cáo; Lịch làm việc chỉ thấy lịch các Phó Giám đốc
  pgd: {
    users: [],
    meetings: ["view", "comment"],
    branch_tasks: ["view", "comment"],
    department_tasks: ["view"],
    reports: ["view"],
    schedule: ["view", "create"],
  },
  tkph: {
    users: [],
    meetings: ["create", "view", "comment"],
    branch_tasks: ["create", "view", "assign", "comment"],
    department_tasks: ["view"],
    reports: ["view"],
    schedule: [],
  },
  // Theo dõi: xem công việc, tiến độ, biên bản, báo cáo của TẤT CẢ các phòng — chỉ xem,
  // không đổi trạng thái, không giao/sửa việc, không nhắc, không bình luận.
  theo_doi: {
    users: [],
    meetings: ["view"],
    branch_tasks: ["view"],
    department_tasks: ["view"],
    reports: ["view"],
    schedule: [],
  },
  truong_phong: {
    users: [],
    // Chỉ xem biên bản (và file gốc) của các cuộc họp có giao việc cho Phòng mình
    meetings: ["view"],
    branch_tasks: ["view", "update_status", "comment"],
    department_tasks: ["create", "view", "assign", "update_status", "comment"],
    reports: ["view"],
    schedule: [],
  },
};

export function can(role: RoleCode, moduleCode: ModuleCode, action: Action): boolean {
  return PERMISSION_MATRIX[role]?.[moduleCode]?.includes(action) ?? false;
}

/** Sidebar: mục menu do mỗi vai trò "mở khoá". Người có nhiều vai trò sẽ
 * thấy HỢP (union) các mục bên dưới, gộp theo route để không lặp lại. */
export type NavItem = {
  href: string;
  label: string;
  icon: string; // tên icon lucide-react
  module: ModuleCode;
};

/** Kanban cấp Phòng (Trưởng phòng tự chia việc) — CHƯA triển khai: tắt thì ẩn
 *  khỏi menu, Tổng quan, Báo cáo, thông báo; trang chuyển về Nhiệm vụ Phân hiệu.
 *  Bật lại bằng cách đổi thành true. */
export const DEPARTMENT_KANBAN_ENABLED = false;

export const ROLE_NAV_ITEMS: Record<RoleCode, NavItem[]> = {
  admin: [
    { href: "/dashboard/weekly", label: "Bản tin tuần", icon: "Newspaper", module: "reports" },
    { href: "/dashboard/branch-tasks", label: "Tiến độ Phân Hiệu", icon: "Building2", module: "branch_tasks" },
    { href: "/dashboard/leadership-tasks", label: "Nhiệm vụ Ban Giám đốc", icon: "UserCheck", module: "branch_tasks" },
    { href: "/dashboard/meetings", label: "Biên bản họp", icon: "FileText", module: "meetings" },
    { href: "/dashboard/reports", label: "Báo cáo tổng thể", icon: "BarChart3", module: "reports" },
    { href: "/dashboard/schedule", label: "Lịch làm việc BGĐ", icon: "CalendarDays", module: "schedule" },
    { href: "/dashboard/admin/users", label: "Quản lý người dùng", icon: "Users", module: "users" },
    { href: "/dashboard/admin/audit", label: "Lịch sử truy vết", icon: "History", module: "users" },
  ],
  bgd: [
    { href: "/dashboard/weekly", label: "Bản tin tuần", icon: "Newspaper", module: "reports" },
    { href: "/dashboard/branch-tasks", label: "Tiến độ Phân Hiệu", icon: "Building2", module: "branch_tasks" },
    { href: "/dashboard/leadership-tasks", label: "Nhiệm vụ Ban Giám đốc", icon: "UserCheck", module: "branch_tasks" },
    { href: "/dashboard/meetings", label: "Biên bản họp", icon: "FileText", module: "meetings" },
    { href: "/dashboard/reports", label: "Báo cáo & thống kê", icon: "BarChart3", module: "reports" },
    { href: "/dashboard/schedule", label: "Lịch làm việc BGĐ", icon: "CalendarDays", module: "schedule" },
  ],
  pgd: [
    { href: "/dashboard/weekly", label: "Bản tin tuần", icon: "Newspaper", module: "reports" },
    { href: "/dashboard/branch-tasks", label: "Tiến độ Phân Hiệu", icon: "Building2", module: "branch_tasks" },
    { href: "/dashboard/leadership-tasks", label: "Nhiệm vụ Ban Giám đốc", icon: "UserCheck", module: "branch_tasks" },
    { href: "/dashboard/meetings", label: "Biên bản họp", icon: "FileText", module: "meetings" },
    { href: "/dashboard/reports", label: "Báo cáo & thống kê", icon: "BarChart3", module: "reports" },
    { href: "/dashboard/schedule", label: "Lịch làm việc BGĐ", icon: "CalendarDays", module: "schedule" },
  ],
  tkph: [
    { href: "/dashboard/weekly", label: "Bản tin tuần", icon: "Newspaper", module: "reports" },
    { href: "/dashboard/meetings", label: "Biên bản họp", icon: "FileText", module: "meetings" },
    { href: "/dashboard/branch-tasks", label: "Phân bổ cấp Phân Hiệu", icon: "Building2", module: "branch_tasks" },
    { href: "/dashboard/leadership-tasks", label: "Nhiệm vụ Ban Giám đốc", icon: "UserCheck", module: "branch_tasks" },
    { href: "/dashboard/reports", label: "Báo cáo & thống kê", icon: "BarChart3", module: "reports" },
  ],
  theo_doi: [
    { href: "/dashboard/weekly", label: "Bản tin tuần", icon: "Newspaper", module: "reports" },
    { href: "/dashboard/branch-tasks", label: "Tiến độ Phân Hiệu", icon: "Building2", module: "branch_tasks" },
    { href: "/dashboard/leadership-tasks", label: "Nhiệm vụ Ban Giám đốc", icon: "UserCheck", module: "branch_tasks" },
    { href: "/dashboard/meetings", label: "Biên bản họp", icon: "FileText", module: "meetings" },
    { href: "/dashboard/reports", label: "Báo cáo & thống kê", icon: "BarChart3", module: "reports" },
  ],
  truong_phong: [
    { href: "/dashboard/weekly", label: "Bản tin tuần", icon: "Newspaper", module: "reports" },
    { href: "/dashboard/branch-tasks", label: "Nhiệm vụ Phân Hiệu giao", icon: "Building2", module: "branch_tasks" },
    { href: "/dashboard/meetings", label: "Biên bản họp", icon: "FileText", module: "meetings" },
    ...(DEPARTMENT_KANBAN_ENABLED
      ? [{ href: "/dashboard/department-tasks", label: "Kanban cấp Phòng", icon: "KanbanSquare", module: "department_tasks" as const }]
      : []),
    { href: "/dashboard/reports", label: "Báo cáo & thống kê", icon: "BarChart3", module: "reports" },
  ],
};
