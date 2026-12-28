import {
  pgTable,
  pgEnum,
  serial,
  text,
  varchar,
  boolean,
  timestamp,
  integer,
  uuid,
  date,
  index,
  uniqueIndex,
  jsonb,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

// 4 vai trò của hệ thống. Một người dùng có thể sở hữu NHIỀU dòng trong
// user_roles (ví dụ vừa là Trưởng phòng A, vừa hỗ trợ như Trưởng phòng B).
export const roleCodeEnum = pgEnum("role_code", [
  "admin", // Quản trị hệ thống
  "bgd", // Giám đốc
  "pgd", // Phó Giám đốc
  "tkph", // Thư ký Phân Hiệu
  "theo_doi", // Theo dõi: xem công việc & tiến độ của mọi phòng, chỉ xem
  "truong_phong", // Trưởng phòng
]);

export const taskLevelEnum = pgEnum("task_level", [
  "branch", // Nhiệm vụ cấp Phân Hiệu (từ biên bản họp, TKPH giao cho Phòng)
  "department", // Nhiệm vụ cấp Phòng (Trưởng phòng tự chia nhỏ & tự quản lý)
]);

export const taskStatusEnum = pgEnum("task_status", [
  "todo", // Cần làm
  "in_progress", // Đang thực hiện
  "done", // Hoàn thành
]);

export const priorityEnum = pgEnum("priority", ["low", "normal", "high", "urgent"]);

export const meetingStatusEnum = pgEnum("meeting_status", ["draft", "reviewed"]);

// ---------------------------------------------------------------------------
// Cơ cấu tổ chức
// ---------------------------------------------------------------------------

export const departments = pgTable("departments", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 32 }).notNull().unique(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Người dùng & phân quyền
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  fullName: text("full_name").notNull(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  phone: varchar("phone", { length: 32 }),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Một dòng = một "vai trò trong một phạm vi" của một người.
// - admin, bgd, tkph: departmentId = null (phạm vi toàn Phân Hiệu)
// - truong_phong: departmentId bắt buộc (phạm vi 1 phòng cụ thể)
export const userRoles = pgTable("user_roles", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  role: roleCodeEnum("role").notNull(),
  departmentId: integer("department_id").references(() => departments.id, {
    onDelete: "cascade",
  }),
  // "Quyền" (giữ quyền tạm thời, vd. Quyền Trưởng phòng)
  acting: boolean("acting").default(false).notNull(),
  // Hiệu lực đến hết ngày này (null = không thời hạn). Hết hạn → vai trò mất tác
  // dụng; nếu người đó không còn vai trò nào khác thì tài khoản tự bị tạm khoá.
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Biên bản họp chủ chốt
// ---------------------------------------------------------------------------

export const meetings = pgTable("meetings", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  meetingDate: timestamp("meeting_date").notNull(),
  content: text("content"), // nội dung / trích yếu biên bản
  status: meetingStatusEnum("status").default("draft").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Công việc (2 cấp, phân rã dạng cây qua parentTaskId)
// ---------------------------------------------------------------------------

export const tasks = pgTable("tasks", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  // "Rõ sản phẩm": sản phẩm / đầu ra cần có khi hoàn thành (văn bản, báo cáo, biên bản…)
  expectedOutput: text("expected_output"),
  level: taskLevelEnum("level").notNull(),
  status: taskStatusEnum("status").default("todo").notNull(),
  priority: priorityEnum("priority").default("normal").notNull(),

  parentTaskId: integer("parent_task_id"),
  meetingId: integer("meeting_id").references(() => meetings.id, {
    onDelete: "set null",
  }),

  // Nhiệm vụ cấp Phòng luôn gắn với đúng 1 Phòng (cột này bắt buộc ở cấp đó).
  // Nhiệm vụ cấp Phân Hiệu có thể liên quan NHIỀU Phòng cùng lúc — phạm vi
  // thật sự của nó nằm ở bảng task_departments bên dưới; cột này để trống
  // (null) đối với nhiệm vụ cấp Phân Hiệu.
  departmentId: integer("department_id").references(() => departments.id, {
    onDelete: "cascade",
  }),

  createdBy: uuid("created_by").references(() => users.id),
  dueDate: timestamp("due_date"),
  // Giám đốc xét duyệt việc đã Hoàn thành (dựa trên minh chứng). Bị xoá khi việc rời trạng thái Hoàn thành.
  approvedAt: timestamp("approved_at"),
  approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
  // Phó Giám đốc nhận việc (Thư ký chọn khi việc thuộc Ban Giám đốc) + trạng thái phần việc của PGĐ
  assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
  assigneeStatus: taskStatusEnum("assignee_status"),
  assigneePrevStatus: taskStatusEnum("assignee_prev_status"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Nhiệm vụ cấp Phân Hiệu <-> Phòng ban liên quan (nhiều-nhiều). Một nhiệm vụ
// gắn với nhiều Phòng nghĩa là các Phòng đó CÙNG phối hợp thực hiện — mọi
// Trưởng phòng liên quan đều thấy chung 1 thẻ việc trong Kanban của mình,
// dùng chung 1 trạng thái, và ai cũng có thể cập nhật/bình luận.
export const taskDepartments = pgTable("task_departments", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id")
    .references(() => tasks.id, { onDelete: "cascade" })
    .notNull(),
  departmentId: integer("department_id")
    .references(() => departments.id, { onDelete: "cascade" })
    .notNull(),
  // Việc liên phòng: mỗi phòng tự đánh dấu phần của mình. Trạng thái chung của
  // nhiệm vụ (tasks.status) được suy ra: tất cả xong = Hoàn thành, chưa ai bắt đầu = Cần làm.
  status: taskStatusEnum("status").default("todo").notNull(),
  prevStatus: taskStatusEnum("prev_status"), // để "Mở lại" về đúng trạng thái trước của phòng
  statusUpdatedAt: timestamp("status_updated_at"),
  // Rõ trách nhiệm: đúng 1 phòng CHỦ TRÌ, các phòng còn lại PHỐI HỢP.
  // Dữ liệu cũ chưa đánh dấu: phòng được gắn đầu tiên (id nhỏ nhất) được coi là chủ trì.
  isLead: boolean("is_lead").default(false).notNull(),
});

export const taskComments = pgTable("task_comments", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id")
    .references(() => tasks.id, { onDelete: "cascade" })
    .notNull(),
  userId: uuid("user_id").references(() => users.id),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const taskStatusHistory = pgTable("task_status_history", {
  id: serial("id").primaryKey(),
  taskId: integer("task_id")
    .references(() => tasks.id, { onDelete: "cascade" })
    .notNull(),
  fromStatus: taskStatusEnum("from_status"),
  toStatus: taskStatusEnum("to_status").notNull(),
  changedBy: uuid("changed_by").references(() => users.id),
  changedAt: timestamp("changed_at").defaultNow().notNull(),
});

// File biên bản gốc đính kèm (PDF, Word, ảnh scan) — lưu trên ổ đĩa máy chủ
// (thư mục UPLOAD_DIR), bảng này chỉ giữ thông tin file.
// Minh chứng của nhiệm vụ: ghi chú + file đính kèm (biên bản, ảnh, văn bản…)
export const taskEvidence = pgTable(
  "task_evidence",
  {
    id: serial("id").primaryKey(),
    taskId: integer("task_id")
      .references(() => tasks.id, { onDelete: "cascade" })
      .notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    // Phòng của người nộp (nếu thuộc một phòng tham gia việc) — để biết minh chứng của phòng nào
    departmentId: integer("department_id").references(() => departments.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("task_evidence_task_idx").on(t.taskId)]
);

export const taskEvidenceFiles = pgTable("task_evidence_files", {
  id: serial("id").primaryKey(),
  evidenceId: integer("evidence_id")
    .references(() => taskEvidence.id, { onDelete: "cascade" })
    .notNull(),
  originalName: text("original_name").notNull(),
  storedName: varchar("stored_name", { length: 120 }).notNull().unique(),
  mimeType: varchar("mime_type", { length: 120 }).notNull(),
  size: integer("size").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const meetingFiles = pgTable("meeting_files", {
  id: serial("id").primaryKey(),
  meetingId: integer("meeting_id")
    .references(() => meetings.id, { onDelete: "cascade" })
    .notNull(),
  originalName: text("original_name").notNull(),
  storedName: varchar("stored_name", { length: 120 }).notNull().unique(),
  mimeType: varchar("mime_type", { length: 120 }).notNull(),
  size: integer("size").notNull(),
  uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Thông báo trong app (chuông ở thanh trên cùng)
// ---------------------------------------------------------------------------

export const notificationTypeEnum = pgEnum("notification_type", [
  "comment", // có trao đổi / bình luận mới ở nhiệm vụ liên quan
  "assigned", // nhiệm vụ mới được giao cho Phòng
  "due_soon", // còn ≤ 3 ngày đến hạn
  "overdue", // đã quá hạn
  "reminder", // lãnh đạo / Thư ký bấm "Nhắc" một nhiệm vụ
  "digest", // bản tin tuần (sáng thứ Hai)
]);

export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    type: notificationTypeEnum("type").notNull(),
    taskId: integer("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    message: text("message").notNull(),
    // Khoá chống trùng (vd. "due:12:2026-09-07" — mỗi nhiệm vụ nhắc 1 lần/ngày)
    dedupeKey: varchar("dedupe_key", { length: 120 }),
    readAt: timestamp("read_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("notifications_user_dedupe_idx").on(t.userId, t.dedupeKey),
    index("notifications_user_created_idx").on(t.userId, t.createdAt),
  ]
);

// ---------------------------------------------------------------------------
// Lịch làm việc Ban Giám đốc — mỗi thành viên BGĐ tự nhập lịch của mình,
// cả Ban (và Quản trị) xem chung để tránh chồng chéo.
// ---------------------------------------------------------------------------

// Nối Google Calendar: mỗi thành viên BGĐ dán "Địa chỉ bí mật ở định dạng iCal" của lịch mình;
// máy chủ tự đọc (khoảng 15 phút/lần) và chép sự kiện vào work_schedules (chỉ đọc, một chiều).
export const calendarFeeds = pgTable(
  "calendar_feeds",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    url: text("url").notNull(), // bí mật — không trả về đầy đủ cho giao diện
    label: varchar("label", { length: 120 }),
    lastSyncAt: timestamp("last_sync_at"),
    lastOkAt: timestamp("last_ok_at"),
    lastError: text("last_error"),
    lastCount: integer("last_count"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("calendar_feeds_user_idx").on(t.userId)]
);

export const workSchedules = pgTable(
  "work_schedules",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id")
      .references(() => users.id, { onDelete: "cascade" })
      .notNull(),
    day: date("day", { mode: "string" }).notNull(), // yyyy-mm-dd
    startTime: varchar("start_time", { length: 5 }).notNull(), // HH:MM
    endTime: varchar("end_time", { length: 5 }).notNull(),
    title: text("title").notNull(),
    location: text("location"),
    note: text("note"),
    allDay: boolean("all_day").default(false).notNull(),
    // Lịch lấy từ Google Calendar (null = nhập tay). Xoá nguồn thì xoá luôn các lịch đã chép.
    feedId: integer("feed_id").references(() => calendarFeeds.id, { onDelete: "cascade" }),
    externalUid: text("external_uid"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [index("work_schedules_day_idx").on(t.day, t.userId), index("work_schedules_feed_idx").on(t.feedId, t.day)]
);

// ---------------------------------------------------------------------------
// Lịch sử truy vết (audit log) — ai làm gì, lúc nào, từ đâu. Chỉ admin xem.
// Lưu cả tên người thao tác tại thời điểm đó để vẫn đọc được nếu tài khoản bị xoá.
// ---------------------------------------------------------------------------

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorName: text("actor_name"),
    action: varchar("action", { length: 48 }).notNull(),
    entityType: varchar("entity_type", { length: 24 }),
    entityId: varchar("entity_id", { length: 64 }),
    summary: text("summary").notNull(),
    meta: jsonb("meta"),
    ip: varchar("ip", { length: 64 }),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("audit_logs_created_idx").on(t.createdAt),
    index("audit_logs_actor_idx").on(t.actorId, t.createdAt),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
  ]
);

// ---------------------------------------------------------------------------
// Relations (giúp query bằng drizzle relational API)
// ---------------------------------------------------------------------------

export const departmentsRelations = relations(departments, ({ many }) => ({
  tasks: many(tasks),
  roles: many(userRoles),
}));

export const usersRelations = relations(users, ({ many }) => ({
  roles: many(userRoles),
}));

export const userRolesRelations = relations(userRoles, ({ one }) => ({
  user: one(users, { fields: [userRoles.userId], references: [users.id] }),
  department: one(departments, {
    fields: [userRoles.departmentId],
    references: [departments.id],
  }),
}));

export const taskDepartmentsRelations = relations(taskDepartments, ({ one }) => ({
  task: one(tasks, { fields: [taskDepartments.taskId], references: [tasks.id] }),
  department: one(departments, {
    fields: [taskDepartments.departmentId],
    references: [departments.id],
  }),
}));

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  department: one(departments, {
    fields: [tasks.departmentId],
    references: [departments.id],
  }),
  taskDepartments: many(taskDepartments),
  meeting: one(meetings, { fields: [tasks.meetingId], references: [meetings.id] }),
  comments: many(taskComments),
}));

export const meetingsRelations = relations(meetings, ({ many }) => ({
  tasks: many(tasks),
}));
