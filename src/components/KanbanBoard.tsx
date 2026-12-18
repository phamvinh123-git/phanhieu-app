"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Plus, X, Clock, MessageSquare, Building2, Check, Inbox, Search, CalendarDays, FileText, Flag, Layers, Send, SlidersHorizontal, Paperclip, Package, UserCheck } from "lucide-react";
import { useMe } from "./MeProvider";
import { viewerStatus, deptProgress, isWholeBranchViewer, overallStatus } from "@/lib/task-status";
import { MeetingFiles } from "./MeetingFiles";
import { TaskEvidence } from "./TaskEvidence";
import { LeadPicker, leadText } from "./LeadPicker";
import { ModalShell } from "./ModalShell";
import { can, type ModuleCode, type RoleCode } from "@/lib/rbac-config";
import { PageHeader, StatusBadge, STATUS_META, PRIORITY_META, isOverdue, formatDate, formatDateTime } from "./ui";

type Level = "branch" | "department";

type Department = { id: number; name: string; code: string; status?: "todo" | "in_progress" | "done" };

type Task = {
  id: number;
  title: string;
  description: string | null;
  expectedOutput?: string | null; // "Rõ sản phẩm": sản phẩm / đầu ra cần có
  level: Level;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "normal" | "high" | "urgent";
  parentTaskId: number | null;
  departmentId: number | null; // dùng cho cấp Phòng
  departments?: Department[]; // dùng cho cấp Phân Hiệu (có thể nhiều Phòng)
  createdBy: string | null;
  dueDate: string | null;
  meetingId: number | null;
  createdAt: string;
  overallStatus?: "todo" | "in_progress" | "done"; // trạng thái chung của cả việc (status = trạng thái người xem thấy)
  evidenceCount?: number; // số lần nộp minh chứng
  approvedAt?: string | null; // Giám đốc đã duyệt hoàn thành
  approvedByName?: string | null;
  assigneeId?: string | null; // Phó Giám đốc nhận việc (Thư ký chọn khi việc liên quan Ban Giám đốc)
  assigneeStatus?: "todo" | "in_progress" | "done" | null; // phần việc của PGĐ
  assigneeName?: string | null;
};

type Deputy = { id: string; fullName: string };

type Meeting = { id: number; title: string; meetingDate: string };

function meetingLabel(m: Meeting) {
  return `${m.title} (${formatDate(m.meetingDate)})`;
}

const STATUS_COLUMNS: { key: Task["status"]; label: string; color: string; tint: string }[] = [
  { key: "todo", label: STATUS_META.todo.label, color: STATUS_META.todo.color, tint: "#FFF8EE" },
  { key: "in_progress", label: STATUS_META.in_progress.label, color: STATUS_META.in_progress.color, tint: "#F3F8FE" },
  { key: "done", label: STATUS_META.done.label, color: STATUS_META.done.color, tint: "#F2FBF6" },
];

const MODULE_BY_LEVEL: Record<Level, ModuleCode> = {
  branch: "branch_tasks",
  department: "department_tasks",
};

type QuickFilter = "" | "todo" | "in_progress" | "done" | "overdue" | "joint" | "mine";

const QUICK_FILTERS: { key: QuickFilter; label: string; color: string }[] = [
  { key: "", label: "Tất cả", color: "#B51F2E" },
  { key: "todo", label: "Cần làm", color: STATUS_META.todo.color },
  { key: "in_progress", label: "Đang thực hiện", color: STATUS_META.in_progress.color },
  { key: "done", label: "Hoàn thành", color: STATUS_META.done.color },
  { key: "overdue", label: "Quá hạn", color: "#DC3545" },
  { key: "joint", label: "Liên phòng", color: "#7C3AED" },
  { key: "mine", label: "Giao cho tôi", color: "#0E7490" },
];

function matchesQuick(t: Task, f: Exclude<QuickFilter, "">, myId?: string) {
  if (f === "overdue") return isOverdue(t);
  if (f === "mine") return !!myId && t.assigneeId === myId;
  if (f === "joint") return (t.departments?.length ?? 0) > 1;
  return t.status === f;
}

export function KanbanBoard({
  level,
  title,
  description,
  leadership = false,
}: {
  level: Level;
  title: string;
  description?: string;
  /** Trang "Nhiệm vụ Ban Giám đốc": chỉ việc có PGĐ nhận việc, lọc theo từng PGĐ */
  leadership?: boolean;
}) {
  const { me } = useMe();
  // rawTasks: dữ liệu gốc từ máy chủ (status = trạng thái chung).
  // tasks: theo góc nhìn người xem — Trưởng phòng thấy trạng thái PHẦN VIỆC của phòng mình.
  const [rawTasks, setRawTasks] = useState<Task[]>([]);
  // PGĐ nhận việc (không có quyền đổi trạng thái chung) thấy trạng thái PHẦN VIỆC của mình.
  const generalMove = (me?.roles ?? []).some(
    (r) => can(r.role as RoleCode, MODULE_BY_LEVEL[level], "update_status") || can(r.role as RoleCode, MODULE_BY_LEVEL[level], "create")
  );
  const myId = me?.user?.id;
  const tasks = useMemo(
    () =>
      rawTasks
        .filter((t) => !leadership || t.assigneeId)
        .map((t) => ({
          ...t,
          overallStatus: t.status,
          status: !generalMove && myId && t.assigneeId === myId ? t.assigneeStatus ?? "todo" : viewerStatus(t, me?.roles),
        })),
    [rawTasks, me, generalMove, myId, leadership]
  );
  // Lọc theo Phó Giám đốc (trang BGĐ). null = chưa chọn: PGĐ mặc định xem việc của mình.
  const isDeputy = (me?.roles ?? []).some((r) => r.role === "pgd");
  const [deputyPick, setDeputyPick] = useState<string | null>(null);
  const deputyFilter = leadership ? deputyPick ?? (isDeputy && myId ? myId : "") : "";
  const [deputies, setDeputies] = useState<Deputy[]>([]);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const [dragId, setDragId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<Task["status"] | null>(null);
  // Kéo-thả bằng ngón tay (điện thoại / máy tính bảng): nhấn giữ thẻ ~0,4s để nhấc lên
  const [touchDrag, setTouchDrag] = useState<{ task: Task; x: number; y: number } | null>(null);
  const [touchOver, setTouchOver] = useState<Task["status"] | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  // Bỏ tích "Hoàn thành" → hỏi xác nhận rồi đưa về trạng thái trước đó
  const [reopenTask, setReopenTask] = useState<Task | null>(null);
  const [reopening, setReopening] = useState(false);
  // Thông báo nhỏ sau khi đổi trạng thái: việc đã sang cột nào, có bị bộ lọc ẩn không
  const [notice, setNotice] = useState<{ text: string; hidden: boolean } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [visibleCol, setVisibleCol] = useState<Task["status"]>("todo");

  /** Điện thoại: các cột xếp ngang — trượt tới đúng cột */
  function scrollToColumn(status: Task["status"]) {
    const board = boardRef.current;
    if (!board || board.scrollWidth <= board.clientWidth + 4) return;
    const col = board.querySelector<HTMLElement>(`section[data-drop-status="${status}"]`);
    if (col) board.scrollTo({ left: col.offsetLeft - 12, behavior: "smooth" });
  }
  const [error, setError] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [includeNoDue, setIncludeNoDue] = useState(true);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [selectedMeetingId, setSelectedMeetingId] = useState("");
  const [query, setQuery] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [quick, setQuick] = useState<QuickFilter>("");

  // Mở thẳng một nhiệm vụ khi đến từ thông báo: /dashboard/...?task=ID
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const paramTaskId = Number(searchParams.get("task")) || null;
  const paramTask = paramTaskId ? tasks.find((t) => t.id === paramTaskId) ?? null : null;
  const shownTask = activeTask ?? paramTask;
  function closeTask() {
    setActiveTask(null);
    if (paramTaskId) router.replace(pathname, { scroll: false });
  }

  const moduleCode = MODULE_BY_LEVEL[level];
  const myRoleCodes = useMemo(() => (me?.roles.map((r) => r.role) ?? []) as RoleCode[], [me]);
  const canCreate = myRoleCodes.some((r) => can(r, moduleCode, "create"));
  // Người chỉ có quyền xem (Quản trị, Ban Giám đốc) không đổi trạng thái được
  const canMove = myRoleCodes.some((r) => can(r, moduleCode, "update_status") || can(r, moduleCode, "create"));
  const canAssign = myRoleCodes.some((r) => can(r, moduleCode, "assign"));
  /** Được đổi trạng thái việc này: có quyền chung, hoặc là PGĐ nhận việc. */
  const canMoveTask = (t: Task) => canMove || (level === "branch" && !!myId && t.assigneeId === myId);

  const loadTasks = useCallback(() => {
    setLoading(true);
    fetch(`/api/tasks?level=${level}`)
      .then((r) => r.json())
      .then((data) => setRawTasks(data.tasks ?? []))
      .finally(() => setLoading(false));
  }, [level]);

  useEffect(() => {
    loadTasks();
    fetch("/api/org")
      .then((r) => r.json())
      .then((data) => {
        setDepartments(data.departments ?? []);
        setDeputies(data.deputies ?? []);
      });
  }, [loadTasks]);

  // Chỉ nhiệm vụ cấp Phân Hiệu mới gắn với 1 cuộc họp cụ thể (được trích
  // xuất từ biên bản họp) — nhiệm vụ cấp Phòng không có mục lọc này. Một số
  // vai trò (Trưởng phòng) không có quyền xem "meetings" nên bỏ qua lỗi nếu
  // có, mục lọc sẽ tự ẩn khi danh sách cuộc họp rỗng.
  useEffect(() => {
    if (level !== "branch") return;
    fetch("/api/meetings")
      .then((r) => (r.ok ? r.json() : { meetings: [] }))
      .then((data) => setMeetings(data.meetings ?? []))
      .catch(() => setMeetings([]));
  }, [level]);

  const deptName = (id: number | null) => departments.find((d) => d.id === id)?.name ?? "";

  function deptBadge(t: Task) {
    if (level === "department") return deptName(t.departmentId);
    const pgd = t.assigneeId ? `PGĐ ${t.assigneeName ?? ""}`.trim() : "";
    let units = "";
    if (t.departments?.length === 1) units = t.departments[0].name;
    else if (t.departments && t.departments.length > 1) units = leadText(t.departments); // "Chủ trì: X · Phối hợp: Y, Z"
    return [pgd, units].filter(Boolean).join(" · ");
  }

  function cancelPress() {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    pressStart.current = null;
  }

  function onCardTouchStart(e: React.TouchEvent, t: Task) {
    if (!canMoveTask(t) || e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    cancelPress();
    pressStart.current = { x, y };
    pressTimer.current = setTimeout(() => {
      pressTimer.current = null;
      suppressClick.current = true;
      navigator.vibrate?.(15);
      setTouchDrag({ task: t, x, y });
      setTouchOver(null);
    }, 380);
  }

  function onCardTouchMove(e: React.TouchEvent) {
    // Ngón tay di chuyển trước khi đủ thời gian giữ → đang cuộn trang, không kéo
    const st = pressStart.current;
    if (!st || !pressTimer.current) return;
    const { clientX, clientY } = e.touches[0];
    if (Math.abs(clientX - st.x) > 10 || Math.abs(clientY - st.y) > 10) cancelPress();
  }

  // Khi đang kéo: chặn cuộn trang, cho thẻ đi theo ngón tay, thả vào cột / ô trạng thái
  const dragTaskId = touchDrag?.task.id;
  useEffect(() => {
    if (dragTaskId == null) return;
    const targetAt = (x: number, y: number) => {
      const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-status]");
      return (el?.dataset.dropStatus as Task["status"] | undefined) ?? null;
    };
    let over: Task["status"] | null = null;
    const move = (e: TouchEvent) => {
      e.preventDefault();
      const { clientX: x, clientY: y } = e.touches[0];
      over = targetAt(x, y);
      setTouchOver(over);
      setTouchDrag((d) => (d ? { ...d, x, y } : d));
    };
    const end = () => {
      const task = tasks.find((t) => t.id === dragTaskId);
      if (over && task && over !== task.status) updateStatus(dragTaskId, over);
      setTouchDrag(null);
      setTouchOver(null);
      // Bỏ qua cú "click" trình duyệt phát ra ngay sau khi nhấc tay
      setTimeout(() => (suppressClick.current = false), 400);
    };
    document.addEventListener("touchmove", move, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragTaskId]);

  function announceMove(task: Task, status: Task["status"], verb: string) {
    const hidden = !matchesFilters({ ...task, status });
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    const name = task.title.length > 60 ? `${task.title.slice(0, 60)}…` : task.title;
    setNotice({ text: `${verb} “${name}” → ${STATUS_META[status].label}`, hidden });
    if (!hidden) setTimeout(() => scrollToColumn(status), 150);
    noticeTimer.current = setTimeout(() => setNotice(null), hidden ? 9000 : 4500);
  }

  async function confirmReopen() {
    if (!reopenTask) return;
    setReopening(true);
    const res = await fetch(`/api/tasks/${reopenTask.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "reopen" }),
    });
    const data = await res.json().catch(() => ({}));
    setReopening(false);
    setReopenTask(null);
    if (res.ok && data.task) {
      const next = { ...reopenTask, ...data.task } as Task;
      setRawTasks((ts) => ts.map((t) => (t.id === next.id ? { ...t, ...data.task } : t)));
      announceMove(reopenTask, viewerStatus(next, me?.roles), "Đã mở lại");
    } else {
      setError(data.error ?? "Không thể mở lại công việc");
      setTimeout(() => setError(null), 3500);
    }
  }

  /** Đổi trạng thái hiển thị (Trưởng phòng: phần việc của phòng mình; Thư ký/lãnh đạo: cả việc) */
  function applyStatusLocally(t: Task, status: Task["status"]): Task {
    if (t.level !== "branch" || (!t.departments?.length && !t.assigneeId)) return { ...t, status };
    if (!generalMove && t.assigneeId === myId) {
      // PGĐ nhận việc: chỉ đổi phần việc của mình
      return { ...t, assigneeStatus: status, status: overallStatus((t.departments ?? []).map((d) => d.status ?? "todo"), { id: t.assigneeId!, status }) };
    }
    const whole = isWholeBranchViewer(me?.roles);
    const mine = new Set((me?.roles ?? []).map((r) => r.departmentId).filter((x): x is number => x != null));
    const departments = (t.departments ?? []).map((d) => (whole || mine.has(d.id) ? { ...d, status } : d));
    const assigneeStatus = t.assigneeId && whole ? status : t.assigneeStatus;
    return {
      ...t,
      departments,
      assigneeStatus,
      status: overallStatus(departments.map((d) => d.status ?? "todo"), { id: t.assigneeId ?? null, status: assigneeStatus ?? null }),
    };
  }

  async function updateStatus(taskId: number, status: Task["status"]) {
    const prev = rawTasks;
    setRawTasks((ts) => ts.map((t) => (t.id === taskId ? applyStatusLocally(t, status) : t)));
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const moved = tasks.find((t) => t.id === taskId);
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.task) setRawTasks((ts) => ts.map((t) => (t.id === taskId ? { ...t, ...data.task } : t)));
    }
    if (res.ok && moved && moved.status !== status) announceMove(moved, status, "Đã chuyển");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setRawTasks(prev);
      setError(data.error ?? "Không thể cập nhật trạng thái");
      setTimeout(() => setError(null), 3500);
    }
  }

  const dateFilterActive = Boolean(fromDate || toDate);
  const meetingFilterActive = level === "branch" && Boolean(selectedMeetingId);

  // Hai bộ lọc độc lập, kết hợp với nhau (AND): lọc theo cuộc họp gốc và
  // lọc theo khoảng hạn hoàn thành — mỗi bộ lọc có thể bật/tắt riêng.
  const matchesFilters = useCallback(
    (t: Task) => {
      const q = query.trim().toLowerCase();
      if (q && !t.title.toLowerCase().includes(q)) return false;
      if (quick && !matchesQuick(t, quick, me?.user?.id)) return false;
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (deptFilter) {
        const ids = level === "department" ? [t.departmentId] : (t.departments ?? []).map((d) => d.id);
        if (!ids.includes(Number(deptFilter))) return false;
      }
      if (deputyFilter && t.assigneeId !== deputyFilter) return false;
      if (meetingFilterActive && String(t.meetingId ?? "") !== selectedMeetingId) return false;
      if (dateFilterActive) {
        if (!t.dueDate) return includeNoDue;
        const d = t.dueDate.slice(0, 10);
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
      }
      return true;
    },
    [query, quick, priorityFilter, deptFilter, level, fromDate, toDate, includeNoDue, dateFilterActive, meetingFilterActive, selectedMeetingId, deputyFilter, myId]
  );
  const filteredTasks = useMemo(() => tasks.filter(matchesFilters), [tasks, matchesFilters]);

  const anyFilter = Boolean(query || quick || priorityFilter || deptFilter || dateFilterActive || meetingFilterActive || deputyFilter);

  function clearFilters() {
    setDeputyPick("");
    setQuick("");
    setQuery("");
    setPriorityFilter("");
    setDeptFilter("");
    setFromDate("");
    setToDate("");
    setSelectedMeetingId("");
  }

  const columns = useMemo(() => {
    const map: Record<Task["status"], Task[]> = { todo: [], in_progress: [], done: [] };
    for (const t of filteredTasks) map[t.status].push(t);
    return map;
  }, [filteredTasks]);

  return (
    <div>
      <PageHeader
        title={title}
        description={description}
        actions={
          canCreate && (
            <button onClick={() => setShowCreate(true)} className="btn btn-primary">
              <Plus className="h-4 w-4" /> Tạo công việc
            </button>
          )
        }
      />

      {leadership && deputies.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {deputies.map((u) => {
            const mine = tasks.filter((t) => t.assigneeId === u.id);
            const open = mine.filter((t) => (t.assigneeStatus ?? "todo") !== "done").length;
            const late = mine.filter((t) => (t.assigneeStatus ?? "todo") !== "done" && isOverdue(t)).length;
            const active = deputyFilter === u.id;
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => setDeputyPick(active ? "" : u.id)}
                aria-pressed={active}
                className={`todo-card flex flex-col items-start gap-1 p-4 text-left transition-colors ${active ? "ring-2 ring-cyan-600" : "hover:bg-slate-50"}`}
              >
                <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
                  <UserCheck className="h-4 w-4 text-cyan-700" /> {u.fullName}
                  {u.id === myId && <span className="text-xs font-normal text-muted">(tôi)</span>}
                </span>
                <span className="text-[13px] text-muted">
                  <b className="text-ink">{open}</b> việc đang làm · {mine.length - open} xong
                  {late > 0 && <b className="text-overdue"> · {late} quá hạn</b>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Bộ lọc */}
      <div className="todo-card mb-5 p-4">
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Lọc nhanh">
          {QUICK_FILTERS.filter((f) => (f.key !== "joint" || level === "branch") && (f.key !== "mine" || (!leadership && tasks.some((t) => myId && t.assigneeId === myId)))).map((f) => {
            const active = quick === f.key;
            const base = deputyFilter ? tasks.filter((t) => t.assigneeId === deputyFilter) : tasks; // trang BGĐ: đếm theo PGĐ đang chọn
            const count = f.key ? base.filter((t) => matchesQuick(t, f.key as Exclude<QuickFilter, "">, myId)).length : base.length;
            return (
              <button
                key={f.key || "all"}
                type="button"
                onClick={() => setQuick(f.key)}
                aria-pressed={active}
                className={`inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors ${
                  active ? "border-transparent text-white" : "border-line bg-white text-ink hover:bg-slate-50"
                }`}
                style={active ? { background: f.color } : undefined}
              >
                {!active && f.key && <span className="h-2 w-2 rounded-full" style={{ background: f.color }} />}
                {f.label}
                <span
                  className={`rounded-full px-1.5 text-xs tabular-nums ${active ? "bg-white/25 text-white" : "bg-slate-100 text-muted"}`}
                >
                  {loading ? "…" : count}
                </span>
              </button>
            );
          })}
        </div>
        <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 ${level === "branch" && meetings.length > 0 ? "xl:grid-cols-6" : "xl:grid-cols-5"}`}>
          <div className="relative sm:col-span-2 lg:col-span-1">
            <label htmlFor="kb-search" className="field-label">Tìm kiếm</label>
            <Search className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-slate-400" />
            <input
              id="kb-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tên công việc"
              className="field pl-9"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="btn btn-secondary sm:col-span-2 lg:hidden"
          >
            <SlidersHorizontal className="h-4 w-4" />
            {showFilters ? "Ẩn bộ lọc" : "Bộ lọc"}
          </button>
          <div className={`${showFilters ? "contents" : "hidden"} lg:contents`}>
          {leadership ? (
          <div>
            <label htmlFor="kb-deputy" className="field-label">Phó Giám đốc</label>
            <select id="kb-deputy" value={deputyFilter} onChange={(e) => setDeputyPick(e.target.value)} className="field">
              <option value="">Tất cả Ban Giám đốc</option>
              {deputies.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                  {u.id === myId ? " (tôi)" : ""}
                </option>
              ))}
            </select>
          </div>
          ) : (
          <div>
            <label htmlFor="kb-dept" className="field-label">Đơn vị</label>
            <select id="kb-dept" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="field">
              <option value="">Tất cả đơn vị</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          )}
          <div>
            <label htmlFor="kb-priority" className="field-label">Mức ưu tiên</label>
            <select id="kb-priority" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className="field">
              <option value="">Tất cả mức</option>
              {(Object.keys(PRIORITY_META) as Task["priority"][]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_META[p].label}
                </option>
              ))}
            </select>
          </div>
          {level === "branch" && meetings.length > 0 && (
            <div>
              <label htmlFor="kb-meeting" className="field-label">Cuộc họp</label>
              <select
                id="kb-meeting"
                value={selectedMeetingId}
                onChange={(e) => setSelectedMeetingId(e.target.value)}
                className="field"
              >
                <option value="">Tất cả cuộc họp</option>
                {meetings.map((m) => (
                  <option key={m.id} value={String(m.id)}>
                    {meetingLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="kb-from" className="field-label">Hạn từ ngày</label>
            <input id="kb-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="field" />
          </div>
          <div>
            <label htmlFor="kb-to" className="field-label">Hạn đến ngày</label>
            <input id="kb-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="field" />
          </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted">
          {dateFilterActive && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={includeNoDue} onChange={(e) => setIncludeNoDue(e.target.checked)} className="h-4 w-4" />
              Hiển thị cả công việc chưa có hạn
            </label>
          )}
          {anyFilter && (
            <>
              <span className="tabular-nums">
                Đang hiển thị {filteredTasks.length}/{tasks.length} công việc
              </span>
              <button onClick={clearFilters} className="btn btn-secondary btn-sm">
                <X className="h-3.5 w-3.5" /> Xoá bộ lọc
              </button>
            </>
          )}
        </div>
      </div>

      <AnimatePresence>
        {error && (
          <motion.p
            role="alert"
            initial={{ opacity: 0, y: -6, height: 0 }}
            animate={{ opacity: 1, y: 0, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mb-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]"
          >
            {error}
          </motion.p>
        )}
      </AnimatePresence>

      {/* Bảng Kanban: 3 cột trên desktop, cuộn ngang trên điện thoại */}
      {/* Điện thoại / máy tính bảng: thanh chuyển nhanh giữa các cột */}
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 lg:hidden" role="tablist" aria-label="Chuyển cột">
        {STATUS_COLUMNS.map((col) => {
          const active = visibleCol === col.key;
          return (
            <button
              key={col.key}
              role="tab"
              aria-selected={active}
              onClick={() => scrollToColumn(col.key)}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-1 py-2 text-[12px] font-semibold transition ${
                active ? "bg-white text-ink shadow-sm" : "text-muted"
              }`}
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: col.color }} />
              <span className="truncate">{col.key === "in_progress" ? "Đang làm" : col.label}</span>
              <span className="tabular-nums text-muted">{loading ? "…" : columns[col.key].length}</span>
            </button>
          );
        })}
      </div>

      <div
        ref={boardRef}
        onScroll={(e) => {
          // Cột nào đang chiếm phần lớn màn hình thì sáng lên ở thanh chuyển nhanh
          const board = e.currentTarget;
          let best: Task["status"] = "todo";
          let bestDist = Infinity;
          board.querySelectorAll<HTMLElement>("section[data-drop-status]").forEach((el) => {
            const d = Math.abs(el.offsetLeft - 12 - board.scrollLeft);
            if (d < bestDist) {
              bestDist = d;
              best = el.dataset.dropStatus as Task["status"];
            }
          });
          if (best !== visibleCol) setVisibleCol(best);
        }}
        className="thin-scrollbar relative -mx-3 flex snap-x snap-mandatory gap-4 overflow-x-auto px-3 pb-2 sm:mx-0 sm:px-0 lg:grid lg:grid-cols-3 lg:overflow-visible"
      >
        {STATUS_COLUMNS.map((col) => (
          <section
            key={col.key}
            aria-label={col.label}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverCol(col.key);
            }}
            onDragLeave={() => setDragOverCol((c) => (c === col.key ? null : c))}
            onDrop={() => {
              if (dragId != null) updateStatus(dragId, col.key);
              setDragId(null);
              setDragOverCol(null);
            }}
            data-drop-status={col.key}
            className={`flex w-[85vw] max-w-[380px] shrink-0 snap-start flex-col rounded-xl border bg-white sm:w-[340px] lg:w-auto lg:max-w-none ${
              dragOverCol === col.key || touchOver === col.key ? "border-red-300 ring-2 ring-red-100" : "border-line"
            }`}
          >
            <div
              className="flex items-center justify-between rounded-t-xl border-b border-line px-4 py-3"
              style={{ background: col.tint, boxShadow: `inset 0 3px 0 ${col.color}` }}
            >
              <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: col.color }} />
                {col.label}
              </h3>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold tabular-nums text-muted ring-1 ring-line">
                {loading ? "…" : columns[col.key].length}
              </span>
            </div>
            <div className="thin-scrollbar max-h-[68vh] min-h-[200px] flex-1 space-y-2.5 overflow-y-auto p-3">
              {loading ? (
                [0, 1].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100" />)
              ) : (
                <>
                  <AnimatePresence initial={false}>
                    {columns[col.key].map((t) => {
                      const overdue = isOverdue(t);
                      return (
                        <motion.article
                          key={t.id}
                          layout
                          initial={{ opacity: 0, scale: 0.97 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.97 }}
                          transition={{ type: "spring", stiffness: 380, damping: 30 }}
                          draggable={canMoveTask(t)}
                          onDragStart={() => setDragId(t.id)}
                          onTouchStart={(e) => onCardTouchStart(e, t)}
                          onTouchMove={onCardTouchMove}
                          onTouchEnd={cancelPress}
                          onTouchCancel={cancelPress}
                          onContextMenu={(e) => {
                            // Nhấn giữ trên điện thoại: không hiện menu của trình duyệt
                            if (canMoveTask(t) && (pressTimer.current || touchDrag)) e.preventDefault();
                          }}
                          onClick={() => {
                            if (suppressClick.current) return;
                            setActiveTask(t);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setActiveTask(t);
                            }
                          }}
                          tabIndex={0}
                          role="button"
                          aria-label={`Mở chi tiết: ${t.title}`}
                          className={`kanban-card group cursor-pointer rounded-lg border bg-white p-3 transition-colors hover:border-red-200 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-200 ${
                            touchDrag?.task.id === t.id ? "opacity-40" : ""
                          } ${
                            overdue ? "border-l-[3px] border-[#F5C2C7] border-l-overdue" : "border-line"
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            {canMoveTask(t) && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                if (t.status === "done") setReopenTask(t);
                                else updateStatus(t.id, "done");
                              }}
                              className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                                t.status === "done"
                                  ? "border-done bg-done text-white"
                                  : "border-slate-300 text-transparent hover:border-done"
                              }`}
                              aria-label={t.status === "done" ? "Đánh dấu chưa hoàn thành" : "Đánh dấu hoàn thành"}
                            >
                              {t.status === "done" && <Check className="h-3 w-3 animate-check-pop" strokeWidth={3} />}
                            </button>
                            )}
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-[15px] font-semibold leading-snug ${
                                  t.status === "done" ? "text-slate-400 line-through" : "text-ink"
                                }`}
                              >
                                {t.title}
                              </p>
                              {deptBadge(t) && (
                                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
                                  <Building2 className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">{deptBadge(t)}</span>
                                </p>
                              )}
                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                <span className={`badge ${PRIORITY_META[t.priority].cls}`}>
                                  <Flag className="h-3 w-3" />
                                  {PRIORITY_META[t.priority].label}
                                </span>
                                {t.dueDate && (
                                  <span className={`badge ${overdue ? "badge-overdue" : "badge-neutral"}`}>
                                    <Clock className="h-3 w-3" />
                                    {formatDate(t.dueDate)}
                                  </span>
                                )}
                                {overdue && <span className="badge badge-overdue">Quá hạn</span>}
                                {(t.overallStatus ?? t.status) === "done" && t.approvedAt && (
                                  <span className="badge badge-done" title={t.approvedByName ? `Đã duyệt bởi ${t.approvedByName}` : "Đã duyệt"}>
                                    <Check className="h-3 w-3" /> Đã duyệt
                                  </span>
                                )}
                                {(t.evidenceCount ?? 0) > 0 && (
                                  <span className="badge badge-done" title={`${t.evidenceCount} minh chứng`}>
                                    <Paperclip className="h-3 w-3" />
                                    {t.evidenceCount} minh chứng
                                  </span>
                                )}
                                {(() => {
                                  const pg = deptProgress(t);
                                  return pg ? (
                                    <span className="badge badge-progress" title={(t.departments ?? []).map((d) => `${d.code}: ${d.status === "done" ? "xong" : d.status === "in_progress" ? "đang làm" : "chưa làm"}`).join(" · ")}>
                                      Liên phòng · {pg.done}/{pg.total} phòng xong
                                    </span>
                                  ) : null;
                                })()}
                              </div>
                            </div>
                          </div>
                        </motion.article>
                      );
                    })}
                  </AnimatePresence>
                  {columns[col.key].length === 0 && (
                    <div className="flex flex-col items-center justify-center gap-2 py-10 text-slate-300">
                      <Inbox className="h-6 w-6" />
                      <p className="text-xs text-slate-400">{anyFilter ? "Không có việc khớp bộ lọc" : "Chưa có công việc"}</p>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        ))}
      </div>

      {/* Thông báo sau khi đổi trạng thái */}
      <AnimatePresence>
        {notice && !touchDrag && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            role="status"
            className="fixed inset-x-3 bottom-4 z-[85] mx-auto flex max-w-lg items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-[13px] text-white shadow-2xl sm:bottom-6"
          >
            <Check className="h-4 w-4 shrink-0 text-emerald-400" />
            <p className="min-w-0 flex-1">
              {notice.text}
              {notice.hidden && <span className="block text-amber-300">Việc này đang bị ẩn do bộ lọc đang bật.</span>}
            </p>
            {notice.hidden && (
              <button
                onClick={() => {
                  clearFilters();
                  setNotice(null);
                }}
                className="shrink-0 rounded-md bg-white/15 px-2.5 py-1.5 font-semibold hover:bg-white/25"
              >
                Bỏ lọc
              </button>
            )}
            <button onClick={() => setNotice(null)} aria-label="Đóng" className="shrink-0 text-white/60 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Kéo bằng ngón tay: thẻ "nổi" theo tay + 3 ô trạng thái lớn ở cuối màn hình */}
      <AnimatePresence>
        {touchDrag && (
          <>
            <div
              className="pointer-events-none fixed z-[90] w-[70vw] max-w-[300px] -translate-x-1/2 -translate-y-[120%] rotate-[-2deg] rounded-lg border border-red-200 bg-white p-3 shadow-2xl"
              style={{ left: touchDrag.x, top: touchDrag.y }}
            >
              <p className="line-clamp-2 text-[14px] font-semibold text-ink">{touchDrag.task.title}</p>
            </div>
            <motion.div
              initial={{ y: 120 }}
              animate={{ y: 0 }}
              exit={{ y: 120 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="fixed inset-x-0 bottom-0 z-[80] grid grid-cols-3 gap-2 border-t border-line bg-white/95 p-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(0,0,0,0.12)] backdrop-blur"
            >
              {STATUS_COLUMNS.map((col) => {
                const current = touchDrag.task.status === col.key;
                const over = touchOver === col.key;
                return (
                  <div
                    key={col.key}
                    data-drop-status={col.key}
                    className={`flex h-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-center text-[13px] font-semibold transition-all ${
                      over ? "scale-105 text-white" : current ? "opacity-40" : "text-ink"
                    }`}
                    style={{
                      borderColor: col.color,
                      background: over ? col.color : col.tint,
                    }}
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: over ? "#fff" : col.color }} />
                    {col.label}
                  </div>
                );
              })}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {reopenTask && (
          <ModalShell onClose={() => !reopening && setReopenTask(null)}>
            <h3 className="text-lg font-semibold text-ink">Mở lại công việc này?</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              <span className="font-medium text-ink">“{reopenTask.title}”</span> sẽ bỏ trạng thái Hoàn thành và quay về
              trạng thái trước khi hoàn thành (Cần làm hoặc Đang thực hiện).
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setReopenTask(null)} disabled={reopening} className="btn btn-secondary">
                Huỷ
              </button>
              <button type="button" onClick={confirmReopen} disabled={reopening} className="btn btn-primary">
                {reopening ? "Đang mở lại…" : "Mở lại"}
              </button>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showCreate && (
          <CreateTaskModal
            level={level}
            departments={departments}
            deputies={deputies}
            defaultBgd={leadership}
            myRoles={me?.roles ?? []}
            onClose={() => setShowCreate(false)}
            onCreated={() => {
              setShowCreate(false);
              loadTasks();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {shownTask && (
          <TaskDetailDrawer
            key={shownTask.id}
            task={tasks.find((t) => t.id === shownTask.id) ?? shownTask}
            deptName={deptName}
            onClose={closeTask}
            onChangeStatus={canMoveTask(shownTask) ? (status) => updateStatus(shownTask.id, status) : undefined}
            onReviewed={loadTasks}
            canAssign={canAssign}
            deputies={deputies}
            myAssigneePart={!generalMove && !!myId && shownTask.assigneeId === myId}
            onEvidenceCount={(n) => setRawTasks((ts) => ts.map((t) => (t.id === shownTask.id && t.evidenceCount !== n ? { ...t, evidenceCount: n } : t)))}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal: tạo công việc mới
// ---------------------------------------------------------------------------

function CreateTaskModal({
  level,
  departments,
  deputies,
  defaultBgd = false,
  myRoles,
  onClose,
  onCreated,
}: {
  level: Level;
  departments: Department[];
  deputies: Deputy[];
  defaultBgd?: boolean;
  myRoles: { role: RoleCode; departmentId: number | null }[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [expectedOutput, setExpectedOutput] = useState("");
  const [priority, setPriority] = useState<Task["priority"]>("normal");
  const [dueDate, setDueDate] = useState("");
  const [departmentId, setDepartmentId] = useState<number | "">("");
  const [departmentIds, setDepartmentIds] = useState<number[]>([]);
  const [leadId, setLeadId] = useState<number | null>(null);
  const [assigneeId, setAssigneeId] = useState("");
  const [isBgd, setIsBgd] = useState(defaultBgd); // việc của Ban Giám đốc → chọn PGĐ
  const canPickDeputy = level === "branch" && deputies.length > 0 && myRoles.some((r) => can(r.role, "branch_tasks", "assign"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const myDeptScopes = myRoles.filter((r) => r.departmentId != null).map((r) => r.departmentId!);

  function toggleDept(id: number) {
    setDepartmentIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body =
      level === "branch"
        ? { level, title, description, expectedOutput, priority, dueDate: dueDate || null, departmentIds, leadDepartmentId: leadId, ...(isBgd && assigneeId ? { assigneeId } : {}) }
        : { level, title, description, expectedOutput, priority, dueDate: dueDate || null, departmentId };
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Không thể tạo công việc");
      return;
    }
    onCreated();
  }

  return (
    <ModalShell onClose={onClose} maxWidth="max-w-lg">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-ink">Tạo công việc mới</h2>
        <button onClick={onClose} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="ct-title" className="field-label">Tên công việc <span className="text-red-600">*</span></label>
          <input id="ct-title" required value={title} onChange={(e) => setTitle(e.target.value)} className="field" />
        </div>
        <div>
          <label htmlFor="ct-desc" className="field-label">Mô tả</label>
          <textarea id="ct-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="field" />
        </div>
        <div>
          <label htmlFor="ct-output" className="field-label">Sản phẩm / đầu ra</label>
          <input
            id="ct-output"
            value={expectedOutput}
            onChange={(e) => setExpectedOutput(e.target.value)}
            placeholder="Khi hoàn thành phải có gì — ví dụ: Quyết định ban hành quy chế"
            className="field"
          />
        </div>

        {level === "branch" ? (
          <div>
            <span className="field-label">Giao cho Phòng (chọn nhiều nếu là việc phối hợp liên phòng)</span>
            <div className="thin-scrollbar max-h-40 space-y-0.5 overflow-y-auto rounded-lg border border-[#d0d5dd] p-1.5">
              {departments.map((d) => (
                <label key={d.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-red-50">
                  <input type="checkbox" checked={departmentIds.includes(d.id)} onChange={() => toggleDept(d.id)} className="h-4 w-4" />
                  {d.name}
                </label>
              ))}
            </div>
            {canPickDeputy && (
              <div className="mt-2">
                <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-[#d0d5dd] px-3.5 text-sm hover:bg-cyan-50">
                  <input
                    type="checkbox"
                    checked={isBgd}
                    onChange={(e) => {
                      setIsBgd(e.target.checked);
                      if (!e.target.checked) setAssigneeId("");
                    }}
                    className="h-4 w-4"
                  />
                  Việc của Ban Giám đốc
                </label>
                {isBgd && (
                  <div className="mt-2">
                    <label htmlFor="ct-assignee" className="field-label">Phó Giám đốc nhận việc <span className="text-red-600">*</span></label>
                    <select id="ct-assignee" required value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)} className="field">
                      <option value="">— Chọn Phó Giám đốc —</option>
                      {deputies.map((u) => (
                        <option key={u.id} value={u.id}>{u.fullName}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
            {departmentIds.length > 1 && (
              <div className="mt-2">
                <LeadPicker
                  id="ct-lead"
                  depts={departmentIds.map((id) => departments.find((d) => d.id === id)!).filter(Boolean)}
                  value={leadId}
                  onChange={setLeadId}
                />
              </div>
            )}
          </div>
        ) : (
          <div>
            <label htmlFor="ct-dept" className="field-label">Phòng <span className="text-red-600">*</span></label>
            <select id="ct-dept" required value={departmentId} onChange={(e) => setDepartmentId(Number(e.target.value))} className="field">
              <option value="">-- Chọn phòng --</option>
              {departments
                .filter((d) => myDeptScopes.length === 0 || myDeptScopes.includes(d.id))
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ct-priority" className="field-label">Mức độ ưu tiên</label>
            <select id="ct-priority" value={priority} onChange={(e) => setPriority(e.target.value as Task["priority"])} className="field">
              <option value="low">Thấp</option>
              <option value="normal">Bình thường</option>
              <option value="high">Cao</option>
              <option value="urgent">Khẩn cấp</option>
            </select>
          </div>
          <div>
            <label htmlFor="ct-due" className="field-label">Hạn hoàn thành</label>
            <input id="ct-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="field" />
          </div>
        </div>

        {error && <p role="alert" className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary">Huỷ</button>
          <button type="submit" disabled={saving} className="btn btn-primary">
            {saving ? "Đang lưu..." : "Tạo công việc"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// Drawer: chi tiết công việc + bình luận / báo cáo tiến độ
// (mở từ bên phải trên desktop, toàn màn hình trên điện thoại)
// ---------------------------------------------------------------------------

function TaskDetailDrawer({
  task,
  deptName,
  onClose,
  onChangeStatus,
  onEvidenceCount,
  onReviewed,
  canAssign,
  deputies = [],
  myAssigneePart = false,
}: {
  task: Task;
  deptName: (id: number | null) => string;
  onClose: () => void;
  onChangeStatus?: (status: Task["status"]) => void;
  onEvidenceCount?: (n: number) => void;
  onReviewed?: () => void;
  canAssign?: boolean;
  deputies?: Deputy[];
  myAssigneePart?: boolean;
}) {
  const [comments, setComments] = useState<{ id: number; content: string; userName: string | null; createdAt: string }[]>([]);
  const [content, setContent] = useState("");
  const [loadingComments, setLoadingComments] = useState(true);

  useEffect(() => {
    fetch(`/api/tasks/${task.id}/comments`)
      .then((r) => r.json())
      .then((d) => setComments(d.comments ?? []))
      .finally(() => setLoadingComments(false));
  }, [task.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submitComment(e: React.FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    const res = await fetch(`/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (res.ok) {
      const data = await res.json();
      setComments((c) => [...c, { ...data.comment, userName: "Bạn" }]);
      setContent("");
    }
  }

  const { me: viewer } = useMe();
  const viewOnly = (viewer?.roles ?? []).length > 0 && (viewer?.roles ?? []).every((r) => r.role === "theo_doi");
  const wholeViewer = isWholeBranchViewer(viewer?.roles);
  const joint = task.level === "branch" && (task.departments?.length ?? 0) > 1;
  const overdue = isOverdue(task);
  const units =
    task.level === "department"
      ? [deptName(task.departmentId)].filter(Boolean)
      : (task.departments ?? []).map((d) => d.name);
  const [leadSaving, setLeadSaving] = useState(false);
  const [outputDraft, setOutputDraft] = useState<string | null>(null); // null = không sửa
  const [outputSaving, setOutputSaving] = useState(false);
  async function saveOutput() {
    if (outputDraft === null) return;
    setOutputSaving(true);
    await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedOutput: outputDraft }),
    }).catch(() => null);
    setOutputSaving(false);
    setOutputDraft(null);
    onReviewed?.();
  }

  const [assigneeSaving, setAssigneeSaving] = useState(false);
  const [pickingDeputy, setPickingDeputy] = useState(false);
  const [assigneeError, setAssigneeError] = useState<string | null>(null);
  async function changeAssignee(id: string) {
    if (!id && !task.assigneeId) return setPickingDeputy(false);
    setAssigneeSaving(true);
    setAssigneeError(null);
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assigneeId: id || null }),
    }).catch(() => null);
    setAssigneeSaving(false);
    if (!res?.ok) setAssigneeError((await res?.json().catch(() => ({})))?.error ?? "Không lưu được");
    onReviewed?.();
  }

  async function changeLead(id: number) {
    setLeadSaving(true);
    await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadDepartmentId: id }),
    }).catch(() => null);
    setLeadSaving(false);
    onReviewed?.();
  }

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-50 bg-slate-900/30"
      />
      <motion.aside
        role="dialog"
        aria-modal="true"
        aria-label={`Chi tiết công việc ${task.title}`}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", stiffness: 380, damping: 38 }}
        className="fixed inset-y-0 right-0 z-50 flex w-full flex-col bg-white shadow-2xl sm:w-[520px]"
      >
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-snug text-ink">{task.title}</h2>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <StatusBadge status={task.status} />
              {overdue && <span className="badge badge-overdue">Quá hạn</span>}
              {(task.overallStatus ?? task.status) === "done" && task.approvedAt && (
                <span className="badge badge-done"><Check className="h-3 w-3" /> Đã duyệt</span>
              )}
              {((joint && !wholeViewer) || myAssigneePart) && task.overallStatus && task.overallStatus !== task.status && (
                <span className="badge badge-neutral">Cả việc: {STATUS_META[task.overallStatus].label}</span>
              )}
            </div>
          </div>
          <button onClick={onClose} aria-label="Đóng" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="thin-scrollbar flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* Cập nhật trạng thái — phương án thay cho kéo thả trên thiết bị cảm ứng */}
          {onChangeStatus && (
          <section>
            <h3 className="mb-2 text-[13px] font-semibold text-muted">
              {myAssigneePart
                ? "Cập nhật phần việc của đồng chí (Phó Giám đốc nhận việc)"
                : joint || (task.assigneeId && task.departments?.length)
                  ? wholeViewer
                    ? "Cập nhật trạng thái (áp dụng cho tất cả các phần việc)"
                    : "Cập nhật phần việc của phòng bạn"
                  : "Cập nhật trạng thái"}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {STATUS_COLUMNS.map((c) => {
                const active = task.status === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => !active && onChangeStatus?.(c.key)}
                    aria-pressed={active}
                    className={`flex h-10 items-center justify-center gap-1.5 rounded-lg border px-2 text-[13px] font-medium transition-colors ${
                      active ? "text-white" : "border-line bg-white text-ink hover:bg-slate-50"
                    }`}
                    style={active ? { background: c.color, borderColor: c.color } : undefined}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {c.label}
                  </button>
                );
              })}
            </div>
          </section>
          )}

          {task.level === "branch" && !task.assigneeId && !pickingDeputy && canAssign && deputies.length > 0 && (
            <button type="button" onClick={() => setPickingDeputy(true)} className="-mt-2 text-xs font-medium text-cyan-800 hover:underline">
              + Chuyển thành việc của Ban Giám đốc (chọn Phó Giám đốc)
            </button>
          )}
          {task.level === "branch" && (task.assigneeId || pickingDeputy) && (
            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-muted">
                <UserCheck className="h-3.5 w-3.5" /> Phó Giám đốc nhận việc
              </h3>
              {task.assigneeId ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-sm">
                  <span className="min-w-0 truncate font-medium text-ink">{task.assigneeName ?? "Phó Giám đốc"}</span>
                  <StatusBadge status={task.assigneeStatus ?? "todo"} />
                </div>
              ) : (
                <p className="text-sm text-muted">Chọn Phó Giám đốc nhận việc.</p>
              )}
              {canAssign && deputies.length > 0 && (
                <div className={`mt-2 ${assigneeSaving ? "pointer-events-none opacity-60" : ""}`}>
                  <label htmlFor={`dr-assignee-${task.id}`} className="sr-only">Chọn Phó Giám đốc nhận việc</label>
                  <select
                    id={`dr-assignee-${task.id}`}
                    value={task.assigneeId ?? ""}
                    onChange={(e) => changeAssignee(e.target.value)}
                    className="field h-9 text-sm"
                  >
                    <option value="">{task.assigneeId ? "— Bỏ, không phải việc Ban Giám đốc —" : "— Chọn Phó Giám đốc —"}</option>
                    {deputies.map((u) => (
                      <option key={u.id} value={u.id}>{u.fullName}</option>
                    ))}
                  </select>
                  {assigneeError && <p className="mt-1 text-xs text-overdue">{assigneeError}</p>}
                </div>
              )}
              {task.assigneeId && (task.departments?.length ?? 0) > 0 && (
                <p className="mt-1.5 text-xs text-muted">Việc chỉ Hoàn thành khi Phó Giám đốc và các phòng đều xong phần của mình.</p>
              )}
            </section>
          )}

          {joint && (
            <section>
              <h3 className="mb-2 text-[13px] font-semibold text-muted">
                Tiến độ từng phòng · {deptProgress(task)?.done}/{deptProgress(task)?.total} phòng xong
              </h3>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {(task.departments ?? []).map((d, i) => (
                  <li key={d.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate text-ink" title={d.name}>
                      <span className={`mr-1.5 rounded px-1.5 py-0.5 text-[11px] font-semibold ${i === 0 ? "bg-violet-100 text-violet-700" : "bg-slate-100 text-muted"}`}>
                        {i === 0 ? "Chủ trì" : "Phối hợp"}
                      </span>
                      <b>{d.code}</b> <span className="text-muted">· {d.name}</span>
                    </span>
                    <StatusBadge status={d.status ?? "todo"} />
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs text-muted">Việc chỉ chuyển sang Hoàn thành khi tất cả các phòng đã xong phần của mình.</p>
              {canAssign && (
                <div className={`mt-2 ${leadSaving ? "pointer-events-none opacity-60" : ""}`}>
                  <LeadPicker id={`dr-lead-${task.id}`} depts={task.departments ?? []} value={task.departments?.[0]?.id} onChange={changeLead} compact />
                </div>
              )}
            </section>
          )}

          <section>
            <h3 className="mb-2 text-[13px] font-semibold text-muted">Thông tin</h3>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-3 rounded-lg bg-background p-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted"><Building2 className="h-3.5 w-3.5" /> Đơn vị</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {joint ? (
                    <>
                      <span className="block"><span className="text-violet-700">Chủ trì:</span> {units[0]}</span>
                      <span className="block font-normal"><span className="font-medium text-muted">Phối hợp:</span> {units.slice(1).join(", ")}</span>
                    </>
                  ) : units.length ? (
                    units.join(", ")
                  ) : task.assigneeId ? (
                    "Không qua phòng (PGĐ nhận việc)"
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted"><CalendarDays className="h-3.5 w-3.5" /> Hạn hoàn thành</dt>
                <dd className={`mt-0.5 font-medium ${overdue ? "text-overdue" : "text-ink"}`}>{formatDate(task.dueDate) || "Chưa đặt hạn"}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted"><Flag className="h-3.5 w-3.5" /> Mức ưu tiên</dt>
                <dd className="mt-0.5"><span className={`badge ${PRIORITY_META[task.priority].cls}`}>{PRIORITY_META[task.priority].label}</span></dd>
              </div>
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-muted"><Layers className="h-3.5 w-3.5" /> Ngày tạo</dt>
                <dd className="mt-0.5 font-medium text-ink">{formatDate(task.createdAt)}</dd>
              </div>
              {task.meetingId && (
                <div className="sm:col-span-2">
                  <dt className="flex items-center gap-1.5 text-xs text-muted"><FileText className="h-3.5 w-3.5" /> Nguồn</dt>
                  <dd className="mt-0.5 font-medium text-ink">Trích xuất từ biên bản họp</dd>
                </div>
              )}
            </dl>
          </section>

          {task.level === "branch" && (task.expectedOutput || canAssign) && (
            <section>
              <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-muted">
                <Package className="h-3.5 w-3.5" /> Sản phẩm / đầu ra
                {canAssign && outputDraft === null && (
                  <button type="button" onClick={() => setOutputDraft(task.expectedOutput ?? "")} className="ml-auto text-xs font-medium text-red-700 hover:underline">
                    {task.expectedOutput ? "Sửa" : "Thêm"}
                  </button>
                )}
              </h3>
              {outputDraft !== null ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id={`dr-output-${task.id}`}
                    aria-label="Sản phẩm / đầu ra"
                    autoFocus
                    value={outputDraft}
                    onChange={(e) => setOutputDraft(e.target.value)}
                    placeholder="Khi hoàn thành phải có gì"
                    className="field h-9 flex-1 text-sm"
                  />
                  <div className="flex gap-2">
                    <button type="button" disabled={outputSaving} onClick={saveOutput} className="btn btn-primary btn-sm">
                      {outputSaving ? "Đang lưu..." : "Lưu"}
                    </button>
                    <button type="button" disabled={outputSaving} onClick={() => setOutputDraft(null)} className="btn btn-secondary btn-sm">Huỷ</button>
                  </div>
                </div>
              ) : task.expectedOutput ? (
                <p className="whitespace-pre-line rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink">{task.expectedOutput}</p>
              ) : (
                <p className="text-sm text-[#B45309]">Chưa nêu sản phẩm đầu ra.</p>
              )}
            </section>
          )}

          {task.meetingId && <MeetingFiles meetingId={task.meetingId} canEdit={false} />}

          {task.description && (
            <section>
              <h3 className="mb-2 text-[13px] font-semibold text-muted">Mô tả</h3>
              <p className="whitespace-pre-line text-sm leading-relaxed text-ink">{task.description}</p>
            </section>
          )}

          {(task.overallStatus ?? task.status) === "done" && (task.approvedAt || (viewer?.roles ?? []).some((r) => r.role === "bgd")) && (
            <ReviewPanel
              task={task}
              canReview={(viewer?.roles ?? []).some((r) => r.role === "bgd")}
              onDone={() => onReviewed?.()}
            />
          )}

          <TaskEvidence
            taskId={task.id}
            canAdd={!viewOnly}
            myUserId={viewer?.user?.id}
            privileged={(viewer?.roles ?? []).some((r) => r.role === "admin" || r.role === "tkph")}
            onCountChange={onEvidenceCount}
          />

          <section>
            <h3 className="mb-3 flex items-center gap-1.5 text-[13px] font-semibold text-muted">
              <MessageSquare className="h-4 w-4" /> Trao đổi / Báo cáo tiến độ
              {!loadingComments && <span className="tabular-nums">({comments.length})</span>}
            </h3>
            {loadingComments ? (
              <div className="h-16 animate-pulse rounded-lg bg-slate-100" />
            ) : comments.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-sm text-muted">Chưa có trao đổi nào.</p>
            ) : (
              <ul className="space-y-3">
                {comments.map((c) => (
                  <li key={c.id} className="flex gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50 text-xs font-semibold text-red-700">
                      {(c.userName ?? "?").trim().split(/\s+/).pop()?.[0]?.toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1 rounded-lg bg-background px-3 py-2">
                      <p className="text-xs font-semibold text-ink">
                        {c.userName ?? "Người dùng"}
                        {c.createdAt && <span className="ml-1.5 font-normal text-muted">{formatDateTime(c.createdAt)}</span>}
                      </p>
                      <p className="mt-0.5 whitespace-pre-line text-sm text-ink">{c.content}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {viewOnly ? (
          <p className="border-t border-line px-5 py-3 text-center text-xs text-muted">Tài khoản chỉ xem — không gửi bình luận.</p>
        ) : (
        <form onSubmit={submitComment} className="flex gap-2 border-t border-line px-5 py-3">
          <label htmlFor="td-comment" className="sr-only">Bình luận</label>
          <input
            id="td-comment"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Nhập báo cáo / bình luận..."
            className="field flex-1"
          />
          <button type="submit" disabled={!content.trim()} className="btn btn-primary" aria-label="Gửi bình luận">
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">Gửi</span>
          </button>
        </form>
        )}
      </motion.aside>
    </>
  );
}

// ---------------------------------------------------------------------------
// Xét duyệt của Giám đốc: việc đã Hoàn thành → xem minh chứng → Duyệt / Chưa đạt (trả về Đang thực hiện)
// ---------------------------------------------------------------------------
function ReviewPanel({ task, canReview, onDone }: { task: Task; canReview: boolean; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const depts = task.level === "branch" ? task.departments ?? [] : [];
  const [picked, setPicked] = useState<number[]>(() => depts.map((d) => d.id));
  const hasAssignee = task.level === "branch" && !!task.assigneeId;
  const [pickAssignee, setPickAssignee] = useState(true);
  const partCount = depts.length + (hasAssignee ? 1 : 0);
  const nothingPicked = partCount > 1 && picked.length === 0 && !(hasAssignee && pickAssignee);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/tasks/${task.id}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setError((await res?.json().catch(() => ({})))?.error ?? "Không thực hiện được");
    setRejecting(false);
    setReason("");
    onDone();
  }

  if (task.approvedAt) {
    return (
      <section className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-sm">
        <p className="flex items-center gap-1.5 font-semibold text-done">
          <Check className="h-4 w-4" /> Đã duyệt hoàn thành
        </p>
        <p className="mt-0.5 text-[13px] text-muted">
          {task.approvedByName ?? "Giám đốc"} · {formatDateTime(task.approvedAt)}
        </p>
        {canReview && !rejecting && (
          <button type="button" onClick={() => setRejecting(true)} className="mt-2 text-[13px] font-medium text-overdue hover:underline">
            Đánh giá lại: chưa đạt
          </button>
        )}
        {rejecting && rejectForm()}
      </section>
    );
  }

  function rejectForm() {
    return (
      <div className="mt-3 space-y-2.5 rounded-lg border border-line bg-white p-3">
        <label htmlFor={`rv-reason-${task.id}`} className="text-[13px] font-semibold text-ink">
          Lý do chưa đạt / yêu cầu bổ sung
        </label>
        <textarea
          id={`rv-reason-${task.id}`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          placeholder="Ví dụ: thiếu biên bản có chữ ký, cần bổ sung danh sách…"
          className="field resize-y"
        />
        {partCount > 1 && (
          <fieldset>
            <legend className="mb-1 text-[13px] font-semibold text-ink">{hasAssignee ? "Phần việc phải làm lại" : "Phòng phải làm lại"}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {hasAssignee && (
                <label className="flex items-center gap-1.5 text-[13px] text-ink">
                  <input type="checkbox" checked={pickAssignee} onChange={(e) => setPickAssignee(e.target.checked)} className="h-4 w-4 accent-red-700" />
                  PGĐ {task.assigneeName ?? ""}
                </label>
              )}
              {depts.map((d) => (
                <label key={d.id} className="flex items-center gap-1.5 text-[13px] text-ink">
                  <input
                    type="checkbox"
                    checked={picked.includes(d.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, d.id] : p.filter((x) => x !== d.id)))}
                    className="h-4 w-4 accent-red-700"
                  />
                  {d.code}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <p className="text-xs text-muted">Việc sẽ quay về <b className="text-ink">Đang thực hiện</b>; lý do được ghi vào mục Trao đổi và báo cho phòng.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setRejecting(false)} className="btn btn-secondary btn-sm" disabled={busy}>
            Huỷ
          </button>
          <button
            type="button"
            disabled={busy || !reason.trim() || nothingPicked}
            onClick={() =>
              send({
                decision: "reject",
                reason,
                departmentIds: picked,
                ...(hasAssignee ? { assignee: partCount > 1 ? pickAssignee : true } : {}),
              })
            }
            className="btn btn-sm bg-overdue text-white hover:opacity-90"
          >
            Trả về Đang thực hiện
          </button>
        </div>
        {error && <p className="text-[13px] text-overdue">{error}</p>}
      </div>
    );
  }

  return (
    <section className="rounded-lg border border-line bg-background px-4 py-3 text-sm">
      <p className="font-semibold text-ink">Xét duyệt hoàn thành</p>
      {task.expectedOutput && (
        <p className="mt-1 text-[13px] text-ink">
          <span className="font-medium text-muted">Sản phẩm cần có:</span> {task.expectedOutput}
        </p>
      )}
      <p className="mt-0.5 text-[13px] text-muted">
        {(task.evidenceCount ?? 0) > 0 ? `Có ${task.evidenceCount} minh chứng ở mục bên dưới.` : "Chưa có minh chứng nào."}
      </p>
      {canReview && !rejecting && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => send({ decision: "approve" })} className="btn btn-sm bg-done text-white hover:opacity-90">
            <Check className="h-3.5 w-3.5" /> Duyệt hoàn thành
          </button>
          <button type="button" disabled={busy} onClick={() => setRejecting(true)} className="btn btn-secondary btn-sm text-overdue">
            Chưa đạt — trả về Đang thực hiện
          </button>
        </div>
      )}
      {rejecting && rejectForm()}
      {error && !rejecting && <p className="mt-2 text-[13px] text-overdue">{error}</p>}
    </section>
  );
}
