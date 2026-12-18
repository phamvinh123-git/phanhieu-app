"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, CheckCircle2, Loader, AlertTriangle, CircleDashed, X, Download, ArrowUpDown, ArrowDown, ArrowUp, Table2, CircleAlert } from "lucide-react";
import { DEPARTMENT_KANBAN_ENABLED } from "@/lib/rbac-config";
import { useMe } from "@/components/MeProvider";
import { viewerStatus } from "@/lib/task-status";
import { PageHeader, KpiCard, EmptyState, isOverdue, formatDate, type TaskStatus } from "@/components/ui";

type Level = "branch" | "department";
type Dept = { id: number; name: string; code: string; status?: TaskStatus };
type Task = {
  id: number;
  title: string;
  level: Level;
  status: TaskStatus;
  dueDate: string | null;
  createdAt: string;
  departmentId: number | null;
  departments?: Dept[];
  approvedAt?: string | null;
};

const LEVEL_LABEL: Record<Level, string> = { branch: "Cấp Phân hiệu", department: "Cấp Phòng" };

/** Một dòng thống kê — MỖI VIỆC CHỈ ĐẾM MỘT LẦN: việc riêng tính cho phòng phụ trách, việc liên phòng gom vào một dòng riêng */
type StatRow = { total: number; todo: number; inProgress: number; done: number; overdue: number };
type DeptRow = StatRow & { id: number; code: string; name: string; jointTotal: number; jointOwnDone: number };
type DeptSortKey = "name" | "total" | "todo" | "inProgress" | "done" | "overdue" | "rate" | "joint";
const DEPT_COLS: { key: DeptSortKey; label: string }[] = [
  { key: "name", label: "Đơn vị" },
  { key: "total", label: "Số việc" },
  { key: "todo", label: "Cần làm" },
  { key: "inProgress", label: "Đang làm" },
  { key: "done", label: "Hoàn thành" },
  { key: "overdue", label: "Quá hạn" },
  { key: "rate", label: "Tỉ lệ HT" },
];
const emptyStat = (): StatRow => ({ total: 0, todo: 0, inProgress: 0, done: 0, overdue: 0 });
function addStat(e: StatRow, status: TaskStatus, dueDate: string | null) {
  e.total++;
  if (status === "todo") e.todo++;
  else if (status === "in_progress") e.inProgress++;
  else e.done++;
  if (isOverdue({ status, dueDate })) e.overdue++;
}
const pctOf = (x: StatRow) => (x.total ? Math.round((x.done / x.total) * 100) : 0);

/** Trạng thái phần việc của MỘT phòng trong nhiệm vụ (việc liên phòng: mỗi phòng một trạng thái) */
function deptStatusOf(t: Task, deptId: number): TaskStatus {
  if (t.level !== "branch") return t.status;
  return t.departments?.find((d) => d.id === deptId)?.status ?? t.status;
}

function deptIdsOf(t: Task) {
  return t.level === "department" ? (t.departmentId != null ? [t.departmentId] : []) : (t.departments ?? []).map((d) => d.id);
}

/** Dấu chấm than cạnh tiêu đề: di chuột (hoặc chạm trên điện thoại) để xem cách đọc số liệu */
function InfoTip({ items }: { items: React.ReactNode[] }) {
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const ref = useRef<HTMLSpanElement | null>(null);
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(360, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left - 8, window.innerWidth - width - 12));
    setPos({ top: r.bottom + 8, left, width });
  };
  const hide = () => setPos(null);
  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e.type === "pointerdown" && ref.current?.contains(e.target as Node)) return;
      setPos(null);
    };
    document.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);
  return (
    <span ref={ref} className="inline-flex" onMouseEnter={show} onMouseLeave={hide}>
      <button
        type="button"
        aria-label="Cách đọc số liệu"
        aria-expanded={!!pos}
        onClick={() => (pos ? hide() : show())}
        className={`flex h-5 w-5 items-center justify-center rounded-full transition-colors ${pos ? "text-red-600" : "text-slate-400 hover:text-red-600"}`}
      >
        <CircleAlert className="h-[18px] w-[18px]" />
      </button>
      {pos && (
        <span
          role="tooltip"
          style={{ position: "fixed", top: pos.top, left: pos.left, width: pos.width }}
          className="z-[60] block rounded-xl border border-line bg-white p-3.5 text-left text-xs font-normal leading-relaxed text-muted shadow-xl"
        >
          <span className="mb-1.5 block font-semibold text-ink">Cách đọc</span>
          <span className="block space-y-1">
            {items.map((it, i) => (
              <span key={i} className="flex gap-1.5">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                <span>{it}</span>
              </span>
            ))}
          </span>
        </span>
      )}
    </span>
  );
}

function daysLate(t: Task) {
  if (!t.dueDate) return 0;
  return Math.max(1, Math.floor((Date.now() - new Date(t.dueDate).getTime()) / 86400000));
}

export default function ReportsPage() {
  const { me } = useMe();
  const [levels, setLevels] = useState<Level[]>([]);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [depts, setDepts] = useState<Dept[]>([]);
  const [levelFilter, setLevelFilter] = useState<"" | Level>("");
  const [deptFilter, setDeptFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  useEffect(() => {
    // /api/reports/summary chỉ trả về các cấp người dùng được phép xem →
    // dùng nó để biết cần tải danh sách nhiệm vụ của cấp nào.
    Promise.all([
      fetch("/api/reports/summary").then((r) => r.json()),
      fetch("/api/org").then((r) => r.json()),
    ]).then(async ([s, o]) => {
      const allowed = Object.keys(s.summary ?? {}).filter(
        (k): k is Level => k === "branch" || (DEPARTMENT_KANBAN_ENABLED && k === "department")
      );
      setLevels(allowed);
      setDepts(o.departments ?? []);
      const lists = await Promise.all(
        allowed.map((l) =>
          fetch(`/api/tasks?level=${l}`)
            .then((r) => (r.ok ? r.json() : { tasks: [] }))
            .then((d) => (d.tasks ?? []) as Task[])
        )
      );
      setTasks(lists.flat());
    });
  }, []);

  // Lọc theo cấp / trạng thái / thời gian (chưa lọc theo đơn vị) — dùng cho bảng theo phòng
  const filteredAllDepts = useMemo(() => {
    // Trưởng phòng: trạng thái theo PHẦN VIỆC của phòng mình; lãnh đạo/Thư ký: trạng thái chung
    return (tasks ?? []).map((t) => ({ ...t, status: viewerStatus(t, me?.roles) })).filter((t) => {
      if (levelFilter && t.level !== levelFilter) return false;
      if (statusFilter === "overdue") {
        if (!isOverdue(t)) return false;
      } else if (statusFilter && t.status !== statusFilter) return false;
      if (fromDate || toDate) {
        if (!t.dueDate) return false;
        const d = t.dueDate.slice(0, 10);
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
      }
      return true;
    });
  }, [tasks, levelFilter, statusFilter, fromDate, toDate, me]);

  const filtered = useMemo(
    () => (deptFilter ? filteredAllDepts.filter((t) => deptIdsOf(t).includes(Number(deptFilter))) : filteredAllDepts),
    [filteredAllDepts, deptFilter]
  );

  // ---- Bảng thống kê theo từng phòng (mọi phòng, kể cả phòng chưa có việc) ----
  // Lãnh đạo / Thư ký / Admin: mọi phòng. Trưởng phòng: chỉ (các) phòng của mình.
  const ownDeptIds = useMemo(() => {
    const roles = me?.roles ?? [];
    if (roles.some((r) => ["admin", "bgd", "pgd", "tkph", "theo_doi"].includes(r.role))) return null;
    return new Set(roles.map((r) => r.departmentId).filter((x): x is number => x != null));
  }, [me]);
  const [sortKey, setSortKey] = useState<DeptSortKey>("total");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const deptTable = useMemo(() => {
    const rows = new Map<number, DeptRow>();
    for (const d of depts)
      if (!ownDeptIds || ownDeptIds.has(d.id)) rows.set(d.id, { id: d.id, code: d.code, name: d.name, ...emptyStat(), jointTotal: 0, jointOwnDone: 0 });
    const joint = emptyStat();
    const deputy = emptyStat(); // việc giao thẳng Phó Giám đốc, không qua phòng nào
    const all = emptyStat();
    for (const t of filteredAllDepts) {
      const ids = deptIdsOf(t);
      addStat(all, t.status, t.dueDate);
      if (ids.length > 1) {
        addStat(joint, t.status, t.dueDate); // việc liên phòng: đếm 1 lần ở dòng riêng
        for (const id of ids) {
          const e = rows.get(id);
          if (!e) continue;
          e.jointTotal++;
          if (deptStatusOf(t, id) === "done") e.jointOwnDone++;
        }
      } else if (ids.length === 1) {
        const e = rows.get(ids[0]);
        if (e) addStat(e, t.status, t.dueDate);
      } else {
        addStat(deputy, t.status, t.dueDate);
      }
    }
    const list = [...rows.values()];
    const val = (x: DeptRow) =>
      sortKey === "rate" ? (x.total ? x.done / x.total : -1) : sortKey === "name" ? x.code : sortKey === "joint" ? x.jointTotal : x[sortKey];
    list.sort((a, b) => {
      const va = val(a), vb = val(b);
      const c = typeof va === "string" ? va.localeCompare(vb as string, "vi") : (va as number) - (vb as number);
      return (sortDir === "asc" ? c : -c) || a.code.localeCompare(b.code);
    });
    return { list, joint, deputy, all };
  }, [filteredAllDepts, depts, sortKey, sortDir, ownDeptIds]);

  function toggleSort(k: DeptSortKey) {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir(k === "name" ? "asc" : "desc");
    }
  }

  function exportDeptCsv() {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Mã", "Đơn vị", "Số việc", "Cần làm", "Đang thực hiện", "Hoàn thành", "Quá hạn", "Tỉ lệ hoàn thành (%)", "Việc liên phòng tham gia", "Đã xong phần mình (liên phòng)"];
    const line = (x: StatRow, code: string, name: string, extra: (number | string)[] = ["", ""]) =>
      [code, name, x.total, x.todo, x.inProgress, x.done, x.overdue, pctOf(x), ...extra];
    const range = fromDate || toDate ? ` (hạn ${fromDate || "…"} → ${toDate || "…"})` : "";
    const lines = [
      [`Thống kê công việc của đơn vị${range} — xuất ngày ${new Date().toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })} — mỗi việc chỉ tính một lần`].map(esc).join(","),
      head.map(esc).join(","),
      ...deptTable.list.map((x) => line(x, x.code, x.name, [x.jointTotal, x.jointOwnDone]).map(esc).join(",")),
      line(deptTable.joint, "", "Việc liên phòng (nhiều phòng cùng làm)").map(esc).join(","),
      ...(deptTable.deputy.total ? [line(deptTable.deputy, "", "Việc giao Phó Giám đốc (không qua phòng)").map(esc).join(",")] : []),
      line(deptTable.all, "", "Tổng cộng").map(esc).join(","),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "thong-ke-theo-phong.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const anyFilter = Boolean(levelFilter || deptFilter || statusFilter || fromDate || toDate);

  const stats = useMemo(() => {
    const overdue = filtered.filter(isOverdue).sort((a, b) => daysLate(b) - daysLate(a));
    return {
      total: filtered.length,
      done: filtered.filter((t) => t.status === "done").length,
      approved: filtered.filter((t) => t.status === "done" && t.approvedAt).length,
      inProgress: filtered.filter((t) => t.status === "in_progress").length,
      todo: filtered.filter((t) => t.status === "todo").length,
      overdue,
    };
  }, [filtered]);

  const loading = tasks === null;
  // Phòng chủ trì đứng đầu (API trả về theo thứ tự đó)
  const deptName = (t: Task) => {
    const codes = deptIdsOf(t)
      .map((id) => depts.find((d) => d.id === id)?.code)
      .filter(Boolean);
    return codes.length > 1 ? `${codes[0]} (chủ trì), ${codes.slice(1).join(", ")}` : codes.join(", ");
  };

  return (
    <div>
      <PageHeader
        title="Báo cáo thống kê"
      />

      {/* Bộ lọc */}
      <div className="todo-card mb-5 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {levels.length > 1 && (
            <div>
              <label htmlFor="rp-level" className="field-label">Cấp nhiệm vụ</label>
              <select id="rp-level" value={levelFilter} onChange={(e) => setLevelFilter(e.target.value as "" | Level)} className="field">
                <option value="">Tất cả</option>
                {levels.map((l) => (
                  <option key={l} value={l}>{LEVEL_LABEL[l]}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label htmlFor="rp-dept" className="field-label">Đơn vị</label>
            <select id="rp-dept" value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="field">
              <option value="">Tất cả đơn vị</option>
              {depts.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rp-status" className="field-label">Trạng thái</label>
            <select id="rp-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="field">
              <option value="">Tất cả</option>
              <option value="todo">Cần làm</option>
              <option value="in_progress">Đang thực hiện</option>
              <option value="done">Hoàn thành</option>
              <option value="overdue">Quá hạn</option>
            </select>
          </div>
          <div>
            <label htmlFor="rp-from" className="field-label">Hạn từ ngày</label>
            <input id="rp-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="field" />
          </div>
          <div>
            <label htmlFor="rp-to" className="field-label">Hạn đến ngày</label>
            <input id="rp-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="field" />
          </div>
        </div>
        {anyFilter && (
          <div className="mt-3 flex items-center gap-3 text-[13px] text-muted">
            <span className="tabular-nums">{filtered.length}/{tasks?.length ?? 0} công việc</span>
            <button
              onClick={() => {
                setLevelFilter("");
                setDeptFilter("");
                setStatusFilter("");
                setFromDate("");
                setToDate("");
              }}
              className="btn btn-secondary btn-sm"
            >
              <X className="h-3.5 w-3.5" /> Xoá bộ lọc
            </button>
          </div>
        )}
      </div>

      {/* KPI — mỗi ô một nghĩa: Tổng = Cần làm + Đang thực hiện + Hoàn thành; Quá hạn là phần chưa xong đã qua hạn */}
      <div className="grid auto-rows-fr grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4 xl:grid-cols-5">
        <div className="col-span-2 sm:col-span-4 xl:col-span-1 [&>div]:h-full">
          <KpiCard
            label="Tổng số nhiệm vụ"
            value={loading ? "–" : stats.total}
            icon={ClipboardList}
            tone="brand"
            hint="Cần làm + Đang thực hiện + Hoàn thành"
          />
        </div>
        <KpiCard
          label="Cần làm"
          value={loading ? "–" : stats.todo}
          icon={CircleDashed}
          tone="todo"
          hint={stats.total ? `${Math.round((stats.todo / stats.total) * 100)}% tổng số` : undefined}
        />
        <KpiCard
          label="Đang thực hiện"
          value={loading ? "–" : stats.inProgress}
          icon={Loader}
          tone="progress"
          hint={
            stats.total
              ? `${Math.round((stats.inProgress / stats.total) * 100)}% tổng số`
              : undefined
          }
        />
        <KpiCard
          label="Hoàn thành"
          value={loading ? "–" : stats.done}
          icon={CheckCircle2}
          tone="done"
          hint={
            stats.total
              ? `${Math.round((stats.done / stats.total) * 100)}% tổng số · GĐ đã duyệt ${stats.approved}`
              : undefined
          }
        />
        <div className="[&>div]:h-full">
          <KpiCard
            label="Quá hạn"
            value={loading ? "–" : stats.overdue.length}
            icon={AlertTriangle}
            tone="overdue"
            hint="Qua hạn, chưa xong"
          />
        </div>
      </div>

      {/* Bảng thống kê theo từng phòng — mỗi việc chỉ tính một lần, cộng các dòng = các ô phía trên */}
      <section className="todo-card mt-5 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex items-center gap-2">
            <Table2 className="h-[18px] w-[18px] shrink-0 text-red-700" />
            <div>
              <h2 className="flex items-center gap-1.5 text-[17px] font-semibold text-ink">
                {ownDeptIds ? "Tiến độ của phòng" : "Tiến độ của từng phòng"}{" "}
                <InfoTip
                  items={[
                    ownDeptIds ? <>Phạm vi: chỉ các việc giao cho <b className="text-ink">phòng của bạn</b>.</> : <>Phạm vi: toàn bộ việc của Phân hiệu (mọi phòng).</>,
                    <><b className="text-ink">Mỗi việc chỉ tính một lần.</b> Việc riêng tính cho phòng phụ trách; việc nhiều phòng cùng làm gom vào dòng <b className="text-ink">Việc liên phòng</b>.</>,
                    <>Dòng <b className="text-ink">Tổng cộng</b> = cộng các dòng trên = đúng các ô số liệu đầu trang.</>,
                    <>Cột <b className="text-ink">Liên phòng</b> của mỗi phòng: phòng đã xong phần mình ở bao nhiêu việc liên phòng (ví dụ 3/8 = tham gia 8 việc, đã xong phần mình 3 việc).</>,
                    <>Bấm tiêu đề cột để sắp xếp; bấm vào một phòng để lọc cả trang theo phòng đó.</>,
                  ]}
                />
              </h2>
              <p className="mt-0.5 text-[12.5px] text-muted">Mỗi việc chỉ tính một lần — cộng các dòng ra đúng các ô phía trên.</p>
            </div>
          </div>
          <button onClick={exportDeptCsv} disabled={loading} className="btn btn-secondary btn-sm">
            <Download className="h-3.5 w-3.5" /> Xuất Excel
          </button>
        </div>
        {loading ? (
          <div className="mx-5 mb-5 h-48 animate-pulse rounded-lg bg-slate-100" />
        ) : (
          <>
            {/* Điện thoại / màn hẹp: mỗi phòng một thẻ */}
            <ul className="divide-y divide-line border-t border-line lg:hidden">
              {[
                ...deptTable.list.map((x) => ({ kind: "dept" as const, x })),
                ...(deptTable.joint.total ? [{ kind: "joint" as const, x: deptTable.joint }] : []),
                ...(deptTable.deputy.total ? [{ kind: "deputy" as const, x: deptTable.deputy }] : []),
                { kind: "all" as const, x: deptTable.all },
              ].map((r) => {
                const x = r.x;
                const d = r.kind === "dept" ? (r.x as DeptRow) : null;
                const selected = d ? deptFilter === String(d.id) : false;
                const body = (
                  <>
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="flex min-w-0 items-baseline gap-2">
                        {d ? (
                          <>
                            <span className="shrink-0 font-semibold text-ink">{d.code}</span>
                            <span className="min-w-0 truncate text-xs text-muted">{d.name}</span>
                          </>
                        ) : (
                          <span className="font-semibold text-ink">{r.kind === "joint" ? "Việc liên phòng (nhiều phòng cùng làm)" : r.kind === "deputy" ? "Việc giao Phó Giám đốc (không qua phòng)" : "Tổng cộng"}</span>
                        )}
                      </p>
                      <p className="shrink-0 text-[13px] text-muted">
                        <b className="text-[17px] tabular-nums text-ink">{x.total}</b> việc
                      </p>
                    </div>
                    {x.total > 0 && (
                      <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-slate-200/70">
                        <div className="h-full bg-done" style={{ width: `${(x.done / x.total) * 100}%` }} />
                        <div className="h-full bg-progress" style={{ width: `${(x.inProgress / x.total) * 100}%` }} />
                      </div>
                    )}
                    <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] tabular-nums text-muted">
                      <span>Cần làm {x.todo}</span>
                      <span className="text-progress">Đang làm {x.inProgress}</span>
                      <span className="text-done">Hoàn thành {x.done} ({pctOf(x)}%)</span>
                      {x.overdue > 0 && <span className="font-semibold text-overdue">Quá hạn {x.overdue}</span>}
                    </p>
                    {d && d.jointTotal > 0 && (
                      <p className="mt-0.5 text-[12px] text-muted">
                        Liên phòng: đã xong phần mình <b className="tabular-nums text-ink">{d.jointOwnDone}/{d.jointTotal}</b> việc
                      </p>
                    )}
                  </>
                );
                return (
                  <li key={d ? d.id : r.kind} className={r.kind === "all" ? "bg-slate-50" : r.kind !== "dept" ? "bg-slate-50/50" : ""}>
                    {d ? (
                      <button
                        onClick={() => setDeptFilter(selected ? "" : String(d.id))}
                        className={`block w-full px-5 py-3 text-left ${selected ? "bg-red-50/70" : "active:bg-slate-50"}`}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="px-5 py-3">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>

            {/* Máy tính: bảng vừa khung, không phải kéo ngang */}
            <table className="data-table hidden w-full table-fixed lg:table [&_td]:!px-2.5 [&_th]:!px-2.5 [&_td:first-child]:!pl-5 [&_th:first-child]:!pl-5 [&_td:last-child]:!pr-5 [&_th:last-child]:!pr-5">
              <colgroup>
                <col />
                <col className="w-[72px]" />
                <col className="w-[78px]" />
                <col className="w-[82px]" />
                <col className="w-[96px]" />
                <col className="w-[74px]" />
                <col className="w-[130px]" />
                <col className="w-[96px]" />
              </colgroup>
              <thead>
                <tr>
                  {[...DEPT_COLS, { key: "joint" as const, label: "Liên phòng" }].map((c) => {
                    const active = sortKey === c.key;
                    const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
                    return (
                      <th key={c.key} className={c.key === "name" ? "" : "!text-right"} title={c.key === "joint" ? "Đã xong phần mình / số việc liên phòng tham gia" : undefined}>
                        <button
                          onClick={() => toggleSort(c.key)}
                          className={`inline-flex items-center gap-1 whitespace-nowrap ${active ? "text-ink" : ""}`}
                        >
                          {c.label}
                          <Icon className={`h-3 w-3 ${active ? "text-red-700" : "text-slate-300"}`} />
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {deptTable.list.map((x) => {
                  const pct = pctOf(x);
                  const selected = deptFilter === String(x.id);
                  return (
                    <tr
                      key={x.id}
                      onClick={() => setDeptFilter(selected ? "" : String(x.id))}
                      className={`cursor-pointer ${selected ? "bg-red-50/70" : ""}`}
                      title={selected ? "Bỏ lọc theo phòng này" : "Lọc cả trang theo phòng này"}
                    >
                      <td className="min-w-0">
                        <p className="font-semibold text-ink">{x.code}</p>
                        <p className="truncate text-xs text-muted" title={x.name}>{x.name}</p>
                      </td>
                      <td className="text-right font-semibold tabular-nums text-ink">{x.total || "–"}</td>
                      <td className="text-right tabular-nums text-muted">{x.todo || "–"}</td>
                      <td className="text-right tabular-nums text-progress">{x.inProgress || "–"}</td>
                      <td className="text-right tabular-nums text-done">{x.done || "–"}</td>
                      <td className={`text-right tabular-nums ${x.overdue ? "font-semibold text-overdue" : "text-muted"}`}>{x.overdue || "–"}</td>
                      <td>
                        {x.total ? (
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-100">
                              <div className="h-full rounded-full bg-done" style={{ width: `${pct}%` }} />
                            </div>
                            <span className="w-9 text-right text-[13px] font-medium tabular-nums text-ink">{pct}%</span>
                          </div>
                        ) : (
                          <p className="text-right text-muted">–</p>
                        )}
                      </td>
                      <td className="text-right tabular-nums text-muted">{x.jointTotal ? <><b className="text-ink">{x.jointOwnDone}</b>/{x.jointTotal}</> : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {deptTable.joint.total > 0 && (
                  <tr className="border-t-2 border-line">
                    <td className="font-medium text-ink">
                      Việc liên phòng
                      <p className="truncate text-xs font-normal text-muted">Nhiều phòng cùng làm — tính 1 lần</p>
                    </td>
                    <td className="text-right font-semibold tabular-nums text-ink">{deptTable.joint.total}</td>
                    <td className="text-right tabular-nums text-muted">{deptTable.joint.todo || "–"}</td>
                    <td className="text-right tabular-nums text-progress">{deptTable.joint.inProgress || "–"}</td>
                    <td className="text-right tabular-nums text-done">{deptTable.joint.done || "–"}</td>
                    <td className={`text-right tabular-nums ${deptTable.joint.overdue ? "font-semibold text-overdue" : "text-muted"}`}>{deptTable.joint.overdue || "–"}</td>
                    <td className="text-right text-[13px] font-medium tabular-nums text-ink">{pctOf(deptTable.joint)}%</td>
                    <td />
                  </tr>
                )}
                {deptTable.deputy.total > 0 && (
                  <tr className="border-t border-line">
                    <td className="font-medium text-ink">
                      Việc giao PGĐ
                      <p className="truncate text-xs font-normal text-muted">Phó Giám đốc nhận, không qua phòng</p>
                    </td>
                    <td className="text-right font-semibold tabular-nums text-ink">{deptTable.deputy.total}</td>
                    <td className="text-right tabular-nums text-muted">{deptTable.deputy.todo || "–"}</td>
                    <td className="text-right tabular-nums text-progress">{deptTable.deputy.inProgress || "–"}</td>
                    <td className="text-right tabular-nums text-done">{deptTable.deputy.done || "–"}</td>
                    <td className={`text-right tabular-nums ${deptTable.deputy.overdue ? "font-semibold text-overdue" : "text-muted"}`}>{deptTable.deputy.overdue || "–"}</td>
                    <td className="text-right text-[13px] font-medium tabular-nums text-ink">{pctOf(deptTable.deputy)}%</td>
                    <td />
                  </tr>
                )}
                <tr className="border-t-2 border-line bg-slate-50 font-semibold">
                  <td className="text-ink">Tổng cộng</td>
                  <td className="text-right tabular-nums text-ink">{deptTable.all.total}</td>
                  <td className="text-right tabular-nums">{deptTable.all.todo}</td>
                  <td className="text-right tabular-nums text-progress">{deptTable.all.inProgress}</td>
                  <td className="text-right tabular-nums text-done">{deptTable.all.done}</td>
                  <td className="text-right tabular-nums text-overdue">{deptTable.all.overdue}</td>
                  <td className="text-right tabular-nums text-ink">{pctOf(deptTable.all)}%</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </>
        )}
      </section>

      {/* Tổng hợp theo tuần / tháng / năm: kỳ đó đề ra bao nhiêu việc, hoàn thành bao nhiêu */}
      <PeriodSummary
        tasks={filtered}
        loading={loading}
        scopeNote={ownDeptIds ? <>Phạm vi: chỉ các việc giao cho <b className="text-ink">phòng của bạn</b>.</> : <>Phạm vi: toàn bộ việc của Phân hiệu (mọi phòng).</>}
      />
      {/* Danh sách quá hạn */}
      <section className="todo-card mt-5 overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-4">
          <AlertTriangle className="h-[18px] w-[18px] text-overdue" />
          <h2 className="flex items-center gap-1.5 text-[17px] font-semibold text-ink">Công việc quá hạn <InfoTip items={[ownDeptIds ? <>Phạm vi: chỉ các việc giao cho <b className="text-ink">phòng của bạn</b>.</> : <>Phạm vi: toàn bộ việc của Phân hiệu (mọi phòng).</>,<>Việc đã qua hạn mà chưa hoàn thành, xếp theo số ngày quá hạn (nhiều nhất trước).</>]} /></h2>
          {!loading && <span className="badge badge-overdue tabular-nums">{stats.overdue.length}</span>}
        </div>
        {loading ? (
          <div className="mx-5 mb-5 h-24 animate-pulse rounded-lg bg-slate-100" />
        ) : stats.overdue.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Không có công việc quá hạn" />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[620px]">
              <thead>
                <tr>
                  <th>Công việc</th>
                  <th>Đơn vị phụ trách</th>
                  <th>Hạn</th>
                  <th className="text-right">Số ngày quá hạn</th>
                </tr>
              </thead>
              <tbody>
                {stats.overdue.map((t) => (
                  <tr key={t.id}>
                    <td className="max-w-[360px]">
                      <p className="truncate font-medium text-ink">{t.title}</p>
                    </td>
                    <td className="text-muted">{deptName(t) || "—"}</td>
                    <td className="tabular-nums text-muted">{formatDate(t.dueDate)}</td>
                    <td className="text-right font-semibold tabular-nums text-overdue">{daysLate(t)} ngày</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ Tổng hợp theo kỳ (tuần / tháng / năm)
type PeriodMode = "week" | "month" | "year";
const VN_DAY_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
/** yyyy-mm-dd theo giờ Việt Nam */
const vnDayKey = (d: Date | string) => VN_DAY_FMT.format(typeof d === "string" ? new Date(d) : d);
/** Cộng ngày cho chuỗi yyyy-mm-dd (tính theo UTC để không lệch múi giờ) */
function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Thứ Hai của tuần chứa ngày `day` */
function mondayOf(day: string) {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = CN
  return addDays(day, -((wd + 6) % 7));
}
const dm = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const WEEKDAY = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6", "Thứ 7", "Chủ nhật"];

type Bucket = { key: string; label: string; sub?: string; from: string; to: string };

function bucketsOf(mode: PeriodMode, week: string, month: string, year: number): { buckets: Bucket[]; title: string } {
  if (mode === "week") {
    const buckets = WEEKDAY.map((label, i) => {
      const d = addDays(week, i);
      return { key: d, label, sub: dm(d), from: d, to: d };
    });
    return { buckets, title: `Tuần ${dm(week)} – ${dm(addDays(week, 6))}/${addDays(week, 6).slice(0, 4)}` };
  }
  if (mode === "month") {
    const [y, m] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const buckets: Bucket[] = [];
    for (let s = 1, i = 1; s <= last; s += 7, i++) {
      const e = Math.min(s + 6, last);
      const from = `${month}-${String(s).padStart(2, "0")}`;
      const to = `${month}-${String(e).padStart(2, "0")}`;
      buckets.push({ key: from, label: `Tuần ${i}`, sub: `${dm(from)} – ${dm(to)}`, from, to });
    }
    return { buckets, title: `Tháng ${m}/${y}` };
  }
  const buckets = Array.from({ length: 12 }, (_, i) => {
    const mm = String(i + 1).padStart(2, "0");
    const last = new Date(Date.UTC(year, i + 1, 0)).getUTCDate();
    return { key: mm, label: `Tháng ${i + 1}`, from: `${year}-${mm}-01`, to: `${year}-${mm}-${last}` };
  });
  return { buckets, title: `Năm ${year}` };
}

function PeriodSummary({ tasks, loading, scopeNote }: { tasks: Task[]; loading: boolean; scopeNote: React.ReactNode }) {
  const today = vnDayKey(new Date());
  const [mode, setMode] = useState<PeriodMode>("month");
  const [week, setWeek] = useState(() => mondayOf(today));
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [year, setYear] = useState(() => Number(today.slice(0, 4)));

  const years = useMemo(() => {
    const ys = new Set<number>([Number(today.slice(0, 4))]);
    for (const t of tasks) ys.add(Number(vnDayKey(t.createdAt).slice(0, 4)));
    return [...ys].sort((a, b) => b - a);
  }, [tasks, today]);

  const { buckets, title } = bucketsOf(mode, week, month, year);
  const data = useMemo(() => {
    const days = tasks.map((t) => ({ day: vnDayKey(t.createdAt), done: t.status === "done" }));
    return buckets.map((b) => {
      const inB = days.filter((d) => d.day >= b.from && d.day <= b.to);
      return { ...b, total: inB.length, done: inB.filter((d) => d.done).length };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, mode, week, month, year]);
  const max = Math.max(1, ...data.map((d) => d.total));
  const tot = data.reduce((a, d) => ({ total: a.total + d.total, done: a.done + d.done }), { total: 0, done: 0 });
  const pct = tot.total ? Math.round((tot.done / tot.total) * 100) : 0;

  function shift(n: number) {
    if (mode === "week") setWeek((w) => addDays(w, 7 * n));
    else if (mode === "month") {
      const [y, m] = month.split("-").map(Number);
      const d = new Date(Date.UTC(y, m - 1 + n, 1));
      setMonth(d.toISOString().slice(0, 7));
    } else setYear((y) => y + n);
  }
  const isCurrent =
    mode === "week" ? week === mondayOf(today) : mode === "month" ? month === today.slice(0, 7) : year === Number(today.slice(0, 4));
  const unit = mode === "week" ? "ngày" : mode === "month" ? "tuần" : "tháng";
  const [selY, selM] = month.split("-").map(Number);

  return (
    <section className="todo-card mt-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-[17px] font-semibold text-ink">
            Tổng hợp theo {mode === "week" ? "tuần" : mode === "month" ? "tháng" : "năm"}{" "}
            <InfoTip
              items={[
                scopeNote,
                <>Chọn <b className="text-ink">Tuần</b> (xem từng ngày), <b className="text-ink">Tháng</b> (xem từng tuần trong tháng) hoặc <b className="text-ink">Năm</b> (xem 12 tháng); dùng mũi tên ‹ › hoặc ô chọn để đổi kỳ.</>,
                <><b className="text-ink">Đề ra</b>: số việc được giao trong {unit} đó (theo ngày giao việc).</>,
                <><b className="text-ink">Hoàn thành</b>: trong số việc đề ra đó, bao nhiêu việc đã xong (việc liên phòng: mọi phòng đều xong).</>,
                <>Dòng <b className="text-ink">Tổng hợp chung</b> cộng toàn bộ kỳ đang xem, theo bộ lọc phía trên.</>,
              ]}
            />
          </h2>
          <div className="mt-1 flex flex-wrap gap-4 text-xs text-muted">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#94A3B8]" /> Đề ra</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-done" /> Hoàn thành</span>
          </div>
        </div>
        <div className="inline-flex rounded-lg bg-slate-100 p-1 text-[13px] font-medium" role="tablist">
          {([["week", "Tuần"], ["month", "Tháng"], ["year", "Năm"]] as const).map(([k, l]) => (
            <button
              key={k}
              role="tab"
              aria-selected={mode === k}
              onClick={() => setMode(k)}
              className={`rounded-md px-3.5 py-1.5 transition ${mode === k ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {/* Chọn kỳ */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button onClick={() => shift(-1)} className="btn btn-secondary btn-sm px-2.5" aria-label="Kỳ trước">‹</button>
        {mode === "week" && (
          <input
            type="date"
            aria-label="Chọn một ngày trong tuần"
            value={week}
            onChange={(e) => e.target.value && setWeek(mondayOf(e.target.value))}
            className="field !w-auto !py-1.5 text-[13px]"
          />
        )}
        {mode === "month" && (
          <>
            <select aria-label="Tháng" value={selM} onChange={(e) => setMonth(`${selY}-${String(e.target.value).padStart(2, "0")}`)} className="field !w-auto !py-1.5 text-[13px]">
              {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>Tháng {i + 1}</option>)}
            </select>
            <select aria-label="Năm" value={selY} onChange={(e) => setMonth(`${e.target.value}-${String(selM).padStart(2, "0")}`)} className="field !w-auto !py-1.5 text-[13px]">
              {[...new Set([...years, selY])].sort((a, b) => b - a).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </>
        )}
        {mode === "year" && (
          <select aria-label="Năm" value={year} onChange={(e) => setYear(Number(e.target.value))} className="field !w-auto !py-1.5 text-[13px]">
            {[...new Set([...years, year])].sort((a, b) => b - a).map((y) => <option key={y} value={y}>Năm {y}</option>)}
          </select>
        )}
        <button onClick={() => shift(1)} className="btn btn-secondary btn-sm px-2.5" aria-label="Kỳ sau">›</button>
        {!isCurrent && (
          <button
            onClick={() => {
              setWeek(mondayOf(today));
              setMonth(today.slice(0, 7));
              setYear(Number(today.slice(0, 4)));
            }}
            className="btn btn-secondary btn-sm"
          >
            {mode === "week" ? "Tuần này" : mode === "month" ? "Tháng này" : "Năm nay"}
          </button>
        )}
        <span className="ml-auto text-[13px] font-semibold text-ink">{title}</span>
      </div>

      {loading ? (
        <div className="mt-4 h-48 animate-pulse rounded-lg bg-slate-100" />
      ) : (
        <>
          <div className="thin-scrollbar mt-4 overflow-x-auto">
            <div className="flex min-w-full">
              {data.map((v) => (
                <div key={v.key} className={`flex flex-1 flex-col ${mode === "year" ? "min-w-[72px]" : mode === "week" ? "min-w-[76px]" : "min-w-[96px]"}`}>
                  <div className="flex items-end justify-center gap-1 border-b border-line" style={{ height: 200 }}>
                    {[
                      { n: v.total, cls: "bg-[#94A3B8]", label: "Đề ra" },
                      { n: v.done, cls: "bg-done", label: "Hoàn thành" },
                    ].map((bar) => (
                      <div key={bar.label} className="flex h-full w-6 flex-col items-center justify-end sm:w-7" title={`${bar.label}: ${bar.n} việc`}>
                        {v.total > 0 && <span className="mb-1 text-xs font-semibold tabular-nums text-ink">{bar.n}</span>}
                        <div className={`w-full rounded-t ${bar.cls}`} style={{ height: `${(bar.n / max) * 80}%`, minHeight: bar.n ? 3 : 0 }} />
                      </div>
                    ))}
                  </div>
                  <div className="px-1 pt-2 text-center">
                    <p className="whitespace-nowrap text-[13px] font-semibold text-ink">{v.label}</p>
                    {v.sub && <p className="whitespace-nowrap text-[11px] tabular-nums text-muted">{v.sub}</p>}
                    <p className="whitespace-nowrap text-xs tabular-nums text-muted">
                      {v.total ? (
                        <>
                          {v.done}/{v.total} · <b className={v.done === v.total ? "text-done" : "text-ink"}>{Math.round((v.done / v.total) * 100)}%</b>
                        </>
                      ) : (
                        "—"
                      )}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 rounded-lg bg-background px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-semibold text-ink">Tổng hợp chung · {title}</span>
              <span className="tabular-nums text-muted">
                Đề ra <b className="text-ink">{tot.total}</b> việc · Hoàn thành <b className="text-done">{tot.done}</b> việc · <b className="text-ink">{pct}%</b>
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-done" style={{ width: `${pct}%` }} />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
