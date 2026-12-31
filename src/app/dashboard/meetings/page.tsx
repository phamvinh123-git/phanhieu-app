"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Plus,
  X,
  CheckCircle2,
  Wand2,
  ArrowLeft,
  Send,
  Trash2,
  AlertTriangle,
  FileText,
  CalendarDays,
  Search,
  Eye,
  Paperclip,
  ClipboardCheck,
  Pencil,
  RotateCcw,
  Loader2,
} from "lucide-react";
import Link from "next/link";
import { MeetingFiles, uploadMeetingFiles, FILE_ACCEPT, formatSize } from "@/components/MeetingFiles";
import { useMe } from "@/components/MeProvider";
import { LeadPicker } from "@/components/LeadPicker";
import { ModalShell } from "@/components/ModalShell";
import { can, type RoleCode } from "@/lib/rbac-config";
import { PageHeader, EmptyState, formatDate } from "@/components/ui";

type Meeting = {
  id: number;
  title: string;
  meetingDate: string;
  content: string | null;
  status: "draft" | "reviewed";
  fileCount?: number;
};

type Department = { id: number; name: string; code: string };
type MeetingProgress = { total: number; done: number; inProgress: number; todo: number; overdue: number };

/** Thanh tiến độ thực hiện kết luận của một cuộc họp. */
function ProgressCell({ p }: { p?: MeetingProgress }) {
  if (!p || p.total === 0) return <span className="text-xs text-muted">—</span>;
  const pct = Math.round((p.done / p.total) * 100);
  return (
    <div className="w-[150px]">
      <div className="flex items-baseline gap-1.5 whitespace-nowrap text-xs tabular-nums">
        <span className="font-medium text-ink">
          {p.done}/{p.total} xong
        </span>
        {p.overdue > 0 && <span className="font-medium text-overdue">· {p.overdue} quá hạn</span>}
      </div>
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className="h-full bg-done" style={{ width: `${pct}%` }} />
        <div className="h-full bg-progress" style={{ width: `${(p.inProgress / p.total) * 100}%` }} />
      </div>
    </div>
  );
}

export default function MeetingsPage() {
  const { me } = useMe();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);
  const [showWizard, setShowWizard] = useState(false);
  const [viewing, setViewing] = useState<Meeting | null>(null);
  const [editingTasks, setEditingTasks] = useState<Meeting | null>(null);
  const [addingTo, setAddingTo] = useState<Meeting | null>(null); // bổ sung nhiệm vụ cho biên bản
  const [deleting, setDeleting] = useState<Meeting | null>(null);
  const [progress, setProgress] = useState<Record<number, MeetingProgress>>({});
  const [query, setQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const canCreate = (me?.roles.map((r) => r.role) as RoleCode[] | undefined)?.some((r) =>
    can(r, "meetings", "create")
  );

  function load() {
    fetch("/api/meetings/progress")
      .then((r) => (r.ok ? r.json() : { progress: {} }))
      .then((d) => setProgress(d.progress ?? {}))
      .catch(() => {});
    setLoading(true);
    fetch("/api/meetings")
      .then((r) => r.json())
      .then((d) => setMeetings(d.meetings ?? []))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function toggleReviewed(m: Meeting) {
    const next = m.status === "draft" ? "reviewed" : "draft";
    const res = await fetch(`/api/meetings/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    if (res.ok) load();
  }

  const q = query.trim().toLowerCase();
  const visible = meetings.filter((m) => {
    if (q && !m.title.toLowerCase().includes(q) && !(m.content ?? "").toLowerCase().includes(q)) return false;
    const d = m.meetingDate.slice(0, 10);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    if (statusFilter && m.status !== statusFilter) return false;
    return true;
  });

  return (
    <div>
      <PageHeader
        title="Biên bản họp"
        actions={
          canCreate && (
            <button onClick={() => setShowWizard(true)} className="btn btn-primary">
              <Plus className="h-4 w-4" /> Tạo biên bản
            </button>
          )
        }
      />

      <div className="todo-card overflow-hidden">
        <div className="grid grid-cols-1 gap-3 border-b border-line p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <label htmlFor="mt-search" className="field-label">Tìm kiếm</label>
            <Search className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-slate-400" />
            <input
              id="mt-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tên cuộc họp hoặc nội dung"
              className="field pl-9"
            />
          </div>
          <div>
            <label htmlFor="mt-from" className="field-label">Từ ngày</label>
            <input id="mt-from" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="field" />
          </div>
          <div>
            <label htmlFor="mt-to" className="field-label">Đến ngày</label>
            <input id="mt-to" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="field" />
          </div>
          <div>
            <label htmlFor="mt-status" className="field-label">Trạng thái</label>
            <select id="mt-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="field">
              <option value="">Tất cả</option>
              <option value="reviewed">Đã rà soát</option>
              <option value="draft">Nháp</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={meetings.length === 0 ? "Chưa có biên bản họp nào" : "Không có biên bản phù hợp"}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[860px]">
              <thead>
                <tr>
                  <th>Mã biên bản</th>
                  <th>Tên cuộc họp</th>
                  <th>Ngày họp</th>
                  <th>Thực hiện kết luận</th>
                  <th>Trạng thái</th>
                  <th className="text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((m) => (
                  <tr key={m.id}>
                    <td className="font-medium tabular-nums text-muted">BB-{String(m.id).padStart(3, "0")}</td>
                    <td className="max-w-[300px]">
                      <button
                        onClick={() => setViewing(m)}
                        className="block max-w-full truncate text-left font-medium text-ink hover:text-red-700"
                      >
                        {m.title}
                        {!!m.fileCount && (
                          <span className="ml-2 inline-flex items-center gap-0.5 align-middle text-xs font-normal text-muted" title={`${m.fileCount} file biên bản gốc`}>
                            <Paperclip className="h-3.5 w-3.5" />
                            {m.fileCount}
                          </span>
                        )}
                      </button>
                    </td>
                    <td className="tabular-nums text-muted">{formatDate(m.meetingDate)}</td>
                    <td>
                      <ProgressCell p={progress[m.id]} />
                    </td>
                    <td>
                      <span className={`badge ${m.status === "reviewed" ? "badge-done" : "badge-todo"}`}>
                        {m.status === "reviewed" ? "Đã rà soát" : "Nháp"}
                      </span>
                    </td>
                    <td className="text-right">
                      <div className="flex justify-end gap-2 whitespace-nowrap">
                        <button onClick={() => setViewing(m)} className="btn btn-secondary btn-sm">
                          <Eye className="h-3.5 w-3.5" /> Xem
                        </button>
                        {canCreate && (
                          <button onClick={() => setAddingTo(m)} title="Bổ sung nhiệm vụ cho biên bản này" className="btn btn-secondary btn-sm">
                            <Plus className="h-3.5 w-3.5" /> Bổ sung
                          </button>
                        )}
                        {canCreate && m.status === "draft" && (
                          <button onClick={() => setEditingTasks(m)} className="btn btn-primary btn-sm">
                            <Pencil className="h-3.5 w-3.5" /> Sửa đầu việc
                          </button>
                        )}
                        {canCreate && m.status === "draft" && (
                          <button
                            onClick={() => setDeleting(m)}
                            title="Xoá biên bản này"
                            aria-label="Xoá biên bản"
                            className="btn btn-secondary btn-sm !px-2 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canCreate && (
                          <button onClick={() => toggleReviewed(m)} className="btn btn-soft btn-sm">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {m.status === "reviewed" ? "Về nháp" : "Đã rà soát"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AnimatePresence>
        {viewing && (
          <ModalShell onClose={() => setViewing(null)} maxWidth="max-w-2xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-medium tabular-nums text-muted">BB-{String(viewing.id).padStart(3, "0")}</p>
                <h2 className="text-lg font-semibold text-ink">{viewing.title}</h2>
                <p className="mt-1 flex items-center gap-1.5 text-sm text-muted">
                  <CalendarDays className="h-4 w-4" /> Ngày họp {formatDate(viewing.meetingDate)}
                </p>
              </div>
              <button
                onClick={() => setViewing(null)}
                aria-label="Đóng"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {progress[viewing.id]?.total ? (
              <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-background p-3">
                <div className="min-w-[200px] flex-1">
                  <p className="mb-1 text-[13px] font-semibold text-muted">Tình hình thực hiện kết luận</p>
                  <ProgressCell p={progress[viewing.id]} />
                </div>
                <Link href={`/dashboard/meetings/${viewing.id}/report`} className="btn btn-primary btn-sm">
                  <ClipboardCheck className="h-4 w-4" /> Báo cáo thực hiện
                </Link>
              </div>
            ) : null}
            {canCreate && (
              <div className="mb-4 flex flex-wrap gap-2">
                <button
                  onClick={() => {
                    setAddingTo(viewing);
                    setViewing(null);
                  }}
                  className="btn btn-primary btn-sm"
                >
                  <Plus className="h-4 w-4" /> Bổ sung nhiệm vụ
                </button>
                {viewing.status === "draft" && (
                <button
                  onClick={() => {
                    setEditingTasks(viewing);
                    setViewing(null);
                  }}
                  className="btn btn-primary btn-sm"
                >
                  <Pencil className="h-4 w-4" /> Chỉnh sửa đầu công việc
                </button>
                )}
                {viewing.status === "draft" && (
                <button
                  onClick={() => {
                    setDeleting(viewing);
                    setViewing(null);
                  }}
                  className="btn btn-secondary btn-sm text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" /> Xoá biên bản
                </button>
                )}
              </div>
            )}
            <MeetingFiles meetingId={viewing.id} canEdit={Boolean(canCreate)} onChanged={load} />
            <h3 className="mb-2 text-[13px] font-semibold text-muted">Nội dung / kết luận</h3>
            {viewing.content ? (
              <p className="whitespace-pre-line rounded-lg bg-background p-4 text-sm leading-relaxed text-ink">{viewing.content}</p>
            ) : (
              <p className="text-sm text-muted">Biên bản không có nội dung.</p>
            )}
          </ModalShell>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {deleting && (
          <DeleteMeetingDialog
            meeting={deleting}
            taskCount={progress[deleting.id]?.total ?? 0}
            onClose={() => setDeleting(null)}
            onDeleted={() => {
              setDeleting(null);
              load();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {addingTo && (
          <MeetingTasksEditor
            meeting={addingTo}
            addOnly
            onClose={() => setAddingTo(null)}
            onSaved={() => {
              setAddingTo(null);
              load();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {editingTasks && (
          <MeetingTasksEditor
            meeting={editingTasks}
            onClose={() => setEditingTasks(null)}
            onSaved={() => {
              setEditingTasks(null);
              load();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showWizard && (
          <DispatchWizard
            onClose={() => setShowWizard(false)}
            onDone={() => {
              setShowWizard(false);
              load();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Wizard: soạn biên bản -> trích xuất nhiệm vụ -> rà soát -> gửi cho các Phòng
// ---------------------------------------------------------------------------

type ExtractedRow = {
  key: string;
  line: string;
  title: string;
  departmentIds: number[];
  priority: "low" | "normal" | "high" | "urgent";
  dueDate: string;
  autoDue: boolean; // hạn do hệ thống tự nhận diện
  source: "tag" | "mention" | "section";
  section?: string;
  leadId?: number; // phòng chủ trì (mặc định phòng đầu tiên)
  description: string; // ý chi tiết (các dòng "+" bên dưới trong biên bản)
  expectedOutput: string; // "Rõ sản phẩm": sản phẩm / đầu ra cần có
  assigneeId: string; // Phó Giám đốc nhận việc ("" = không)
  bgd: boolean; // việc của Ban Giám đốc (biên bản ghi "(BGĐ)"/"(PGĐ)" hoặc Thư ký bấm chọn BGĐ)
};

type Deputy = { id: string; fullName: string };

/** Nút "BGĐ" đặt cạnh các mã phòng: đánh dấu việc của Ban Giám đốc */
function BgdChip({ on, onToggle, motionTap = false }: { on: boolean; onToggle: () => void; motionTap?: boolean }) {
  const cls = `rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${on ? "bg-cyan-700 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`;
  return motionTap ? (
    <motion.button type="button" whileTap={{ scale: 0.92 }} onClick={onToggle} title="Việc của Ban Giám đốc — chọn Phó Giám đốc nhận việc" className={cls}>BGĐ</motion.button>
  ) : (
    <button type="button" onClick={onToggle} title="Việc của Ban Giám đốc — chọn Phó Giám đốc nhận việc" className={cls}>BGĐ</button>
  );
}

/** Ô chọn Phó Giám đốc nhận việc — chỉ hiện với việc của Ban Giám đốc */
function DeputySelect({ id, deputies, value, onChange }: { id: string; deputies: Deputy[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="shrink-0 text-xs font-medium text-cyan-800">PGĐ nhận việc</label>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={`field h-9 flex-1 text-[13px] ${value ? "border-cyan-300 bg-cyan-50" : "border-[#F5C27A] bg-[#FFF8EE]"}`}>
          <option value="">— Chọn Phó Giám đốc —</option>
        {deputies.map((u) => (
          <option key={u.id} value={u.id}>{u.fullName}</option>
        ))}
        </select>
      </div>
      {!value && <p className="mt-1 text-xs text-[#B45309]">Việc của Ban Giám đốc — chọn Phó Giám đốc nhận việc.</p>}
    </div>
  );
}

const norm = (x: string) => x.normalize("NFC").toLowerCase().replace(/\s+/g, " ");
/** Biên bản ghi rõ họ tên Phó Giám đốc trong dòng việc → chọn sẵn đồng chí đó */
function guessDeputy(text: string, deputies: Deputy[]) {
  const t = norm(text);
  // Bỏ học hàm/học vị đứng trước tên (TS., ThS., PGS.TS., BSCKII. …) — biên bản thường chỉ ghi họ tên
  const bare = (n: string) => norm(n).replace(/^(?:(?:pgs|gs|ts|ths|bs|bscki|bsckii|cn|ks|ds)\.\s*)+/, "").trim();
  return deputies.find((u) => bare(u.fullName).length > 3 && t.includes(bare(u.fullName)))?.id ?? "";
}

/** Phòng chủ trì thực tế của một dòng: phòng đã chọn nếu còn trong danh sách, nếu không thì phòng đầu tiên */
const effectiveLead = (r: { leadId?: number; departmentIds: number[] }) =>
  r.leadId && r.departmentIds.includes(r.leadId) ? r.leadId : r.departmentIds[0];

type SkippedLine = { line: string; reason: "no_tag" | "unmatched_codes" | "report"; unmatchedCodes?: string[] };

const inputCls = "field";

function DispatchWizard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [deputies, setDeputies] = useState<Deputy[]>([]);
  const [title, setTitle] = useState("");
  const [meetingDate, setMeetingDate] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date()));
  const [content, setContent] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [rows, setRows] = useState<ExtractedRow[]>([]);
  const [skipped, setSkipped] = useState<SkippedLine[]>([]);
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/org")
      .then((r) => r.json())
      .then((d) => {
        setDepartments(d.departments ?? []);
        setDeputies(d.deputies ?? []);
      });
  }, []);

  async function runExtract() {
    if (!content.trim()) {
      setError("Nhập nội dung biên bản trước đã.");
      return;
    }
    setExtracting(true);
    setError(null);
    const res = await fetch("/api/meetings/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, meetingDate }),
    });
    setExtracting(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Không thể trích xuất");
      return;
    }
    const data = await res.json();
    setRows(
      (
        data.tasks as {
          line: string;
          title: string;
          departmentIds: number[];
          dueDate: string | null;
          priority: ExtractedRow["priority"];
          source: ExtractedRow["source"];
          section?: string;
          description?: string;
          deputy?: boolean;
        }[]
      ).map((t, i) => ({
        key: `${i}-${t.line}`,
        line: t.line,
        title: t.title,
        departmentIds: t.departmentIds,
        priority: t.priority ?? "normal",
        dueDate: t.dueDate ?? "",
        autoDue: Boolean(t.dueDate),
        source: t.source ?? "tag",
        section: t.section,
        description: t.description ?? "",
        expectedOutput: "",
        assigneeId: t.deputy ? guessDeputy(`${t.line}\n${t.description ?? ""}`, deputies) : "",
        bgd: !!t.deputy,
      }))
    );
    setSkipped(data.skipped ?? []);
    setStep(2);
  }

  function updateRow(key: string, patch: Partial<ExtractedRow>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function toggleRowDept(key: string, deptId: number) {
    setRows((rs) =>
      rs.map((r) =>
        r.key === key
          ? {
              ...r,
              departmentIds: r.departmentIds.includes(deptId)
                ? r.departmentIds.filter((id) => id !== deptId)
                : [...r.departmentIds, deptId],
            }
          : r
      )
    );
  }

  function removeRow(key: string) {
    setRows((rs) => rs.filter((r) => r.key !== key));
  }

  async function dispatch() {
    setSending(true);
    setError(null);
    const res = await fetch("/api/meetings/dispatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        meetingDate,
        content,
        tasks: rows.map((r) => ({
          title: r.title,
          departmentIds: r.departmentIds,
          leadDepartmentId: effectiveLead(r),
          priority: r.priority,
          dueDate: r.dueDate || null,
          description: r.description.trim() || null,
          expectedOutput: r.expectedOutput.trim() || null,
          ...(r.assigneeId ? { assigneeId: r.assigneeId } : {}),
        })),
      }),
    });
    if (!res.ok) {
      setSending(false);
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Không thể gửi");
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (attachments.length && data?.meeting?.id) {
      const err = await uploadMeetingFiles(data.meeting.id, attachments);
      if (err) {
        setSending(false);
        window.alert(`Đã gửi nhiệm vụ nhưng chưa tải được file biên bản gốc: ${err}. Mở biên bản và tải lại file.`);
        onDone();
        return;
      }
    }
    setSending(false);
    onDone();
  }

  return (
    <ModalShell onClose={onClose} maxWidth="max-w-2xl">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-ink">
          {step === 1 ? "Soạn biên bản họp" : "Rà soát nhiệm vụ trích xuất được"}
        </h2>
        <button onClick={onClose} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Thanh tiến trình 2 bước */}
      <div className="mb-4 flex items-center gap-2">
        {[1, 2].map((s) => (
          <div key={s} className="flex flex-1 items-center gap-2">
            <div
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition-colors ${
                step >= s ? "bg-red-600 text-white" : "bg-slate-100 text-slate-400"
              }`}
            >
              {s}
            </div>
            {s === 1 && (
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-100">
                <motion.div
                  className="h-full bg-red-600"
                  initial={false}
                  animate={{ width: step === 2 ? "100%" : "0%" }}
                  transition={{ type: "spring", stiffness: 200, damping: 26 }}
                />
              </div>
            )}
          </div>
        ))}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {step === 1 && (
          <motion.div
            key="step1"
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">Tiêu đề cuộc họp</label>
                <input required value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className="field-label">Ngày họp</label>
                <input
                  type="date"
                  required
                  value={meetingDate}
                  onChange={(e) => setMeetingDate(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>
            <div>
              <label className="field-label">Nội dung biên bản</label>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={12}
                placeholder="Dán nội dung biên bản họp vào đây"
                className={`${inputCls} font-mono text-[13px]`}
              />
            </div>
            <div>
              <label htmlFor="mt-attach" className="field-label">
                File biên bản gốc (PDF, Word hoặc ảnh — tối đa 20 MB)
              </label>
              <input
                id="mt-attach"
                type="file"
                accept={FILE_ACCEPT}
                multiple
                onChange={(e) => setAttachments(Array.from(e.target.files ?? []))}
                className="block w-full text-sm text-muted file:mr-3 file:h-9 file:cursor-pointer file:rounded-lg file:border-0 file:bg-red-50 file:px-3 file:text-[13px] file:font-semibold file:text-red-700 hover:file:bg-red-100"
              />
              {attachments.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
                  {attachments.map((f, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <Paperclip className="h-3.5 w-3.5" /> {f.name} · {formatSize(f.size)}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <AnimatePresence>
              {error && (
                <motion.p
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]"
                >
                  {error}
                </motion.p>
              )}
            </AnimatePresence>

            <motion.button
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              onClick={runExtract}
              disabled={extracting || !title || !meetingDate}
              className="btn btn-primary w-full"
            >
              <Wand2 className={`h-4 w-4 ${extracting ? "animate-pulse" : ""}`} />
              {extracting ? "Đang trích xuất..." : "Trích xuất nhiệm vụ"}
            </motion.button>
          </motion.div>
        )}

        {step === 2 && (
          <motion.div
            key="step2"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 16 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="space-y-3"
          >
            <p className="text-sm text-muted">
              Trích xuất được <b className="text-ink">{rows.length}</b> nhiệm vụ
              {rows.length > 0 && (
                <>
                  {" "}· <b className="text-ink">{rows.filter((r) => r.dueDate).length}</b> có hạn hoàn thành
                </>
              )}
.
            </p>

            {skipped.some((s) => s.reason !== "report") && (
              <div className="rounded-lg border border-[#FDE3BF] bg-[#FFF4E5] p-3 text-xs text-[#B45309]">
                <p className="mb-1 flex items-center gap-1 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" /> {skipped.filter((s) => s.reason !== "report").length} dòng
                  không xác định được Phòng phụ trách
                </p>
                <ul className="list-inside list-disc space-y-0.5">
                  {skipped
                    .filter((s) => s.reason !== "report")
                    .map((s, i) => (
                      <li key={i}>
                        {s.line}
                        {s.reason === "unmatched_codes" && s.unmatchedCodes?.length
                          ? ` — mã không nhận diện được: ${s.unmatchedCodes.join(", ")}`
                          : ""}
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {skipped.some((s) => s.reason === "report") && (
              <details className="rounded-lg border border-line bg-background p-3 text-xs text-muted">
                <summary className="cursor-pointer font-medium text-ink">
                  {skipped.filter((s) => s.reason === "report").length} ý báo cáo việc đã thực hiện (không tạo nhiệm vụ)
                </summary>
                <ul className="mt-2 list-inside list-disc space-y-0.5">
                  {skipped
                    .filter((s) => s.reason === "report")
                    .map((s, i) => (
                      <li key={i}>{s.line}</li>
                    ))}
                </ul>
              </details>
            )}

            <div className="space-y-3">
              <AnimatePresence initial={false}>
                {rows.map((r, i) => (
                  <motion.div
                    key={r.key}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ delay: i * 0.03, type: "spring", stiffness: 340, damping: 30 }}
                    className={`rounded-lg border p-3 ${
                      (r.bgd ? !r.assigneeId : r.departmentIds.length === 0) ? "border-amber-300 bg-amber-50/40" : "border-line"
                    }`}
                  >
                    <div className="mb-2 flex items-start gap-2">
                      <span className="mt-2 w-6 shrink-0 text-right text-xs font-semibold tabular-nums text-muted">{i + 1}.</span>
                      <textarea
                        value={r.title}
                        onChange={(e) => updateRow(r.key, { title: e.target.value })}
                        rows={Math.min(5, Math.max(2, Math.ceil(r.title.length / 70)))}
                        aria-label="Tên nhiệm vụ"
                        className="field flex-1 resize-y text-[14px] leading-snug"
                      />
                      <button
                        onClick={() => removeRow(r.key)}
                        className="text-slate-300 transition-colors hover:text-red-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    {r.description ? (
                      <div className="mb-2">
                        <label className="mb-1 block text-xs font-medium text-muted" htmlFor={`desc-${r.key}`}>Ý chi tiết</label>
                        <textarea
                          id={`desc-${r.key}`}
                          value={r.description}
                          onChange={(e) => updateRow(r.key, { description: e.target.value })}
                          rows={Math.min(6, r.description.split("\n").length + 1)}
                          className="field w-full resize-y text-[13px] leading-snug"
                        />
                      </div>
                    ) : null}
                    <div className="mb-2">
                      <label className="mb-1 block text-xs font-medium text-muted" htmlFor={`out-${r.key}`}>
                        Sản phẩm / đầu ra <span className="font-normal">(khi hoàn thành phải có gì)</span>
                      </label>
                      <input
                        id={`out-${r.key}`}
                        value={r.expectedOutput}
                        onChange={(e) => updateRow(r.key, { expectedOutput: e.target.value })}
                        placeholder="Ví dụ: Quyết định ban hành quy chế; Biên bản bàn giao có chữ ký"
                        className="field h-9 text-[13px]"
                      />
                    </div>
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {departments.map((d) => (
                        <motion.button
                          key={d.id}
                          type="button"
                          whileTap={{ scale: 0.92 }}
                          onClick={() => toggleRowDept(r.key, d.id)}
                          className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                            r.departmentIds.includes(d.id)
                              ? "bg-red-600 text-white"
                              : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                          }`}
                        >
                          {d.code}
                        </motion.button>
                      ))}
                      {deputies.length > 0 && (
                        <BgdChip motionTap on={r.bgd} onToggle={() => updateRow(r.key, { bgd: !r.bgd, assigneeId: r.bgd ? "" : r.assigneeId })} />
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="sr-only" htmlFor={`prio-${r.key}`}>Mức ưu tiên</label>
                      <select
                        id={`prio-${r.key}`}
                        value={r.priority}
                        onChange={(e) => updateRow(r.key, { priority: e.target.value as ExtractedRow["priority"] })}
                        className="field h-9 text-[13px]"
                      >
                        <option value="low">Ưu tiên thấp</option>
                        <option value="normal">Ưu tiên bình thường</option>
                        <option value="high">Ưu tiên cao</option>
                        <option value="urgent">Khẩn cấp</option>
                      </select>
                      <div>
                        <label className="sr-only" htmlFor={`due-${r.key}`}>Hạn hoàn thành</label>
                        <input
                          id={`due-${r.key}`}
                          type="date"
                          value={r.dueDate}
                          onChange={(e) => updateRow(r.key, { dueDate: e.target.value, autoDue: false })}
                          className={`field h-9 text-[13px] ${r.dueDate ? "" : "border-[#F5C27A] bg-[#FFF8EE]"}`}
                        />
                      </div>
                    </div>
                    <p className={`mt-1.5 text-xs ${r.dueDate ? "text-done" : "text-[#B45309]"}`}>
                      {r.dueDate
                        ? r.autoDue
                          ? `Hạn tự nhận từ biên bản: ${r.dueDate.split("-").reverse().join("/")}`
                          : `Hạn: ${r.dueDate.split("-").reverse().join("/")}`
                        : "Chưa có hạn hoàn thành"}
                    </p>
                    {r.bgd && <DeputySelect id={`pgd-${r.key}`} deputies={deputies} value={r.assigneeId} onChange={(v) => updateRow(r.key, { assigneeId: v })} />}
                    <AnimatePresence>
                      {r.departmentIds.length === 0 && !r.bgd && (
                        <motion.p
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: "auto" }}
                          exit={{ opacity: 0, height: 0 }}
                          className="mt-1.5 text-xs text-red-500"
                        >
                          Chưa chọn Phòng (hoặc BGĐ) nào — chưa gửi được.
                        </motion.p>
                      )}
                    </AnimatePresence>
                    {r.departmentIds.length > 1 && (
                      <div className="mt-1.5">
                        <LeadPicker
                          id={`lead-${r.key}`}
                          depts={r.departmentIds.map((id) => departments.find((d) => d.id === id)!).filter(Boolean)}
                          value={effectiveLead(r)}
                          onChange={(id) => updateRow(r.key, { leadId: id })}
                          compact
                        />
                      </div>
                    )}
                  </motion.div>
                ))}
              </AnimatePresence>
              {rows.length === 0 && (
                <p className="rounded-lg bg-background p-4 text-center text-sm text-muted">
                  Không trích xuất được nhiệm vụ nào.
                </p>
              )}
            </div>

            <AnimatePresence>
              {error && (
                <motion.p
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]"
                >
                  {error}
                </motion.p>
              )}
            </AnimatePresence>

            {(() => {
              const noDeputy = rows.flatMap((r, i) => (r.bgd && !r.assigneeId ? [i + 1] : []));
              const noDept = rows.flatMap((r, i) => (!r.bgd && r.departmentIds.length === 0 ? [i + 1] : []));
              if (!noDeputy.length && !noDept.length) return null;
              return (
                <p role="status" className="rounded-lg bg-[#FFF8EE] px-3 py-2 text-[13px] text-[#92400E]">
                  Chưa gửi được:
                  {noDeputy.length > 0 && <> việc số {noDeputy.join(", ")} là việc Ban Giám đốc nhưng chưa chọn <b>Phó Giám đốc nhận việc</b>.</>}
                  {noDept.length > 0 && <> việc số {noDept.join(", ")} chưa chọn phòng.</>} Chọn xong (hoặc xoá việc đó) mới gửi được.
                </p>
              );
            })()}

            <div className="flex gap-2">
              <button
                onClick={() => setStep(1)}
                className="btn btn-secondary"
              >
                <ArrowLeft className="h-4 w-4" /> Quay lại sửa biên bản
              </button>
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                onClick={dispatch}
                disabled={sending || rows.some((r) => (r.bgd ? !r.assigneeId : r.departmentIds.length === 0))}
                className="btn btn-primary flex-1"
              >
                <Send className="h-4 w-4" />
                {sending ? "Đang gửi..." : `Gửi ${rows.length} nhiệm vụ cho các Phòng`}
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// Chỉnh sửa các đầu công việc của một biên bản đang ở trạng thái Nháp
// ---------------------------------------------------------------------------

type EditRow = {
  key: string;
  id?: number; // không có = việc mới thêm
  title: string;
  departmentIds: number[];
  priority: "low" | "normal" | "high" | "urgent";
  dueDate: string;
  status?: "todo" | "in_progress" | "done";
  deleted?: boolean;
  leadId?: number;
  expectedOutput: string;
  assigneeId: string;
  bgd?: boolean; // việc của Ban Giám đốc → hiện ô chọn PGĐ
  orig?: { title: string; departmentIds: number[]; priority: string; dueDate: string; leadId?: number; expectedOutput: string; assigneeId: string };
};

const STATUS_VN: Record<string, string> = { todo: "Cần làm", in_progress: "Đang thực hiện", done: "Hoàn thành" };
const ymdVN = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(iso)) : "";
const sameIds = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Sửa đầu công việc của biên bản nháp; `addOnly` = chỉ bổ sung việc mới (dùng được cả với biên bản đã gửi). */
function MeetingTasksEditor({ meeting, addOnly = false, onClose, onSaved }: { meeting: Meeting; addOnly?: boolean; onClose: () => void; onSaved: () => void }) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [deputies, setDeputies] = useState<Deputy[]>([]);
  const [rows, setRows] = useState<EditRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      fetch("/api/org").then((r) => r.json()),
      fetch("/api/tasks?level=branch").then((r) => r.json()),
    ]).then(([o, t]) => {
      setDepartments(o.departments ?? []);
      setDeputies(o.deputies ?? []);
      type T = { id: number; title: string; expectedOutput?: string | null; assigneeId?: string | null; meetingId: number | null; priority: EditRow["priority"]; dueDate: string | null; status: EditRow["status"]; departments?: { id: number }[]; createdAt: string };
      const list = ((t.tasks ?? []) as T[])
        .filter((x) => x.meetingId === meeting.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
      setRows(
        list.map((x) => {
          const base = {
            title: x.title,
            departmentIds: (x.departments ?? []).map((d) => d.id),
            leadId: x.departments?.[0]?.id, // API trả phòng chủ trì đứng đầu
            priority: x.priority,
            dueDate: ymdVN(x.dueDate),
            expectedOutput: x.expectedOutput ?? "",
            assigneeId: x.assigneeId ?? "",
          };
          return { key: `t${x.id}`, id: x.id, status: x.status, ...base, bgd: !!x.assigneeId, orig: { ...base } } as EditRow;
        }).concat(addOnly ? [{ key: `n${Date.now()}`, title: "", departmentIds: [], priority: "normal", dueDate: "", expectedOutput: "", assigneeId: "" } as EditRow] : [])
      );
    });
  }, [meeting.id]);

  const update = (key: string, patch: Partial<EditRow>) =>
    setRows((rs) => (rs ?? []).map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const toggleDept = (key: string, id: number) =>
    setRows((rs) =>
      (rs ?? []).map((r) =>
        r.key === key
          ? { ...r, departmentIds: r.departmentIds.includes(id) ? r.departmentIds.filter((x) => x !== id) : [...r.departmentIds, id] }
          : r
      )
    );
  const addRow = () =>
    setRows((rs) => [
      ...(rs ?? []),
      { key: `n${Date.now()}`, title: "", departmentIds: [], priority: "normal", dueDate: "", expectedOutput: "", assigneeId: "" },
    ]);

  const changed = (r: EditRow) =>
    !!r.orig &&
    (r.title.trim() !== r.orig.title ||
      r.priority !== r.orig.priority ||
      r.dueDate !== r.orig.dueDate ||
      r.expectedOutput.trim() !== r.orig.expectedOutput ||
      r.assigneeId !== r.orig.assigneeId ||
      !sameIds(r.departmentIds, r.orig.departmentIds) ||
      (r.departmentIds.length > 1 && effectiveLead(r) !== r.orig.leadId));

  const live = (rows ?? []).filter((r) => !r.deleted);
  const pending = {
    edit: (rows ?? []).filter((r) => r.id && !r.deleted && changed(r)).length,
    del: (rows ?? []).filter((r) => r.id && r.deleted).length,
    add: (rows ?? []).filter((r) => !r.id && !r.deleted).length,
  };
  const invalid = live.some((r) => !r.title.trim() || (r.bgd ? !r.assigneeId : r.departmentIds.length === 0));

  // Xác nhận xoá ngay trong khung (không dùng hộp thoại của trình duyệt — có máy chặn
  // hộp thoại, khiến bấm Lưu mà không có gì xảy ra)
  const [confirmDel, setConfirmDel] = useState(false);
  // Chọn nhiều đầu việc để xoá cùng lúc
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const togglePick = (key: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const pickable = live.map((r) => r.key);
  const allPicked = pickable.length > 0 && pickable.every((k) => picked.has(k));
  function deletePicked() {
    setRows((rs) => (rs ?? []).filter((r) => r.id || !picked.has(r.key)).map((r) => (picked.has(r.key) ? { ...r, deleted: true } : r)));
    setPicked(new Set());
  }
  const deletedCount = (rows ?? []).filter((r) => r.id && r.deleted).length;
  const invalidCount = live.filter((r) => !r.title.trim() || (r.bgd ? !r.assigneeId : r.departmentIds.length === 0)).length;

  async function save(confirmed = false) {
    if (!rows) return;
    if (pending.del && !confirmed) {
      setConfirmDel(true);
      return;
    }
    setConfirmDel(false);
    setSaving(true);
    setError(null);
    const fail: string[] = [];
    const call = async (url: string, init: RequestInit, label: string) => {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      if (!res.ok) fail.push(`${label}: ${(await res.json().catch(() => ({}))).error ?? res.status}`);
    };
    for (const r of rows) {
      const name = r.title.trim() || "(chưa có tên)";
      if (r.id && r.deleted) await call(`/api/tasks/${r.id}`, { method: "DELETE" }, name);
      else if (r.id && changed(r)) {
        const body: Record<string, unknown> = {};
        if (r.title.trim() !== r.orig!.title) body.title = r.title.trim();
        if (r.priority !== r.orig!.priority) body.priority = r.priority;
        if (r.dueDate !== r.orig!.dueDate) body.dueDate = r.dueDate || null;
        if (r.expectedOutput.trim() !== r.orig!.expectedOutput) body.expectedOutput = r.expectedOutput.trim();
        if (r.assigneeId !== r.orig!.assigneeId) body.assigneeId = r.assigneeId || null;
        if (!sameIds(r.departmentIds, r.orig!.departmentIds)) body.departmentIds = r.departmentIds;
        if (r.departmentIds.length > 1 && effectiveLead(r) !== r.orig!.leadId) body.leadDepartmentId = effectiveLead(r);
        await call(`/api/tasks/${r.id}`, { method: "PATCH", body: JSON.stringify(body) }, name);
      } else if (!r.id && !r.deleted) {
        await call(
          "/api/tasks",
          {
            method: "POST",
            body: JSON.stringify({
              level: "branch",
              title: r.title.trim(),
              departmentIds: r.departmentIds,
              leadDepartmentId: effectiveLead(r),
              priority: r.priority,
              dueDate: r.dueDate || null,
              expectedOutput: r.expectedOutput.trim() || null,
              ...(r.assigneeId ? { assigneeId: r.assigneeId } : {}),
              meetingId: meeting.id,
            }),
          },
          name
        );
      }
    }
    setSaving(false);
    if (fail.length) setError(`Một số thay đổi chưa lưu được — ${fail.join("; ")}`);
    else onSaved();
  }

  const total = pending.edit + pending.del + pending.add;

  return (
    <ModalShell onClose={() => !saving && onClose()} maxWidth="max-w-3xl">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium tabular-nums text-muted">BB-{String(meeting.id).padStart(3, "0")} · {meeting.status === "draft" ? "Bản nháp" : "Đã rà soát"}</p>
          <h2 className="text-lg font-semibold text-ink">{addOnly ? "Bổ sung nhiệm vụ" : "Chỉnh sửa đầu công việc"}</h2>
          <p className="truncate text-sm text-muted">{meeting.title}</p>
        </div>
        <button onClick={onClose} disabled={saving} aria-label="Đóng" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600">
          <X className="h-5 w-5" />
        </button>
      </div>

      {rows === null ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      ) : (
        <>
          {addOnly ? (
            <>
              <p className="mb-3 text-sm text-muted">
                Nhập các nhiệm vụ bổ sung cho biên bản này. Phòng được giao sẽ nhận thông báo như khi giao việc từ biên bản.
              </p>
              {rows.some((r) => r.id) && (
                <details className="mb-3 rounded-lg border border-line bg-background px-3 py-2 text-sm">
                  <summary className="cursor-pointer font-medium text-ink">
                    Đã giao {rows.filter((r) => r.id).length} việc từ biên bản này
                  </summary>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-muted">
                    {rows.filter((r) => r.id).map((r) => (
                      <li key={r.key}>
                        {r.title}{" "}
                        <span className="font-medium text-ink">
                          ({r.departmentIds.map((id) => departments.find((d) => d.id === id)?.code ?? id).join(", ")})
                        </span>
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </>
          ) : (
          <>
          <p className="mb-3 text-sm text-muted">
            <b className="text-ink">{live.length}</b> đầu công việc. Sửa trực tiếp rồi bấm <b className="text-ink">Lưu thay đổi</b>; phòng được thêm mới sẽ nhận thông báo.
          </p>
          <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm shadow-sm">
            <label className="flex cursor-pointer items-center gap-2 font-medium text-ink">
              <input
                type="checkbox"
                checked={allPicked}
                onChange={() => setPicked(allPicked ? new Set() : new Set(pickable))}
                className="h-4 w-4 accent-red-700"
              />
              Chọn tất cả
            </label>
            {picked.size > 0 && <span className="text-muted">· Đã chọn {picked.size}</span>}
            <div className="ml-auto flex gap-2">
              {deletedCount > 0 && (
                <button
                  onClick={() => setRows((rs) => (rs ?? []).map((r) => (r.deleted ? { ...r, deleted: false } : r)))}
                  className="btn btn-secondary btn-sm"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Hoàn tác {deletedCount} việc xoá
                </button>
              )}
              <button
                onClick={deletePicked}
                disabled={picked.size === 0}
                className="btn btn-sm bg-red-600 text-white hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400"
              >
                <Trash2 className="h-3.5 w-3.5" /> Xoá {picked.size || ""} việc đã chọn
              </button>
            </div>
          </div>
          </>
          )}
          <div className="space-y-2.5">
            {rows.filter((r) => !addOnly || !r.id).map((r) => (
              <div
                key={r.key}
                className={`rounded-lg border p-3 ${
                  r.deleted ? "border-dashed border-red-200 bg-red-50/40" : !r.id ? "border-emerald-200 bg-emerald-50/30" : changed(r) ? "border-amber-300 bg-amber-50/30" : "border-line"
                }`}
              >
                {r.deleted ? (
                  <div className="flex items-center justify-between gap-3">
                    <p className="min-w-0 truncate text-sm text-muted line-through">{r.title}</p>
                    <button onClick={() => update(r.key, { deleted: false })} className="btn btn-secondary btn-sm shrink-0">
                      <RotateCcw className="h-3.5 w-3.5" /> Hoàn tác
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="mb-2 flex items-start gap-2">
                      {!addOnly && (
                        <input
                          type="checkbox"
                          checked={picked.has(r.key)}
                          onChange={() => togglePick(r.key)}
                          aria-label={`Chọn để xoá: ${r.title || "việc mới"}`}
                          className="mt-3 h-4 w-4 shrink-0 accent-red-700"
                        />
                      )}
                      <textarea
                        value={r.title}
                        onChange={(e) => update(r.key, { title: e.target.value })}
                        rows={Math.min(5, Math.max(2, Math.ceil(r.title.length / 80)))}
                        aria-label="Tên đầu công việc"
                        placeholder="Nhập tên đầu công việc"
                        className="field flex-1 resize-y text-[14px] leading-snug"
                      />
                      <button
                        onClick={() => (r.id ? update(r.key, { deleted: true }) : setRows((rs) => (rs ?? []).filter((x) => x.key !== r.key)))}
                        title="Xoá đầu công việc này"
                        aria-label="Xoá đầu công việc"
                        className="mt-1 text-slate-300 transition-colors hover:text-red-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mb-2">
                      <label className="mb-1 block text-xs font-medium text-muted" htmlFor={`eout-${r.key}`}>
                        Sản phẩm / đầu ra <span className="font-normal">(khi hoàn thành phải có gì)</span>
                      </label>
                      <input
                        id={`eout-${r.key}`}
                        value={r.expectedOutput}
                        onChange={(e) => update(r.key, { expectedOutput: e.target.value })}
                        placeholder="Ví dụ: Quyết định ban hành quy chế; Biên bản bàn giao có chữ ký"
                        className="field h-9 text-[13px]"
                      />
                    </div>
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {departments.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleDept(r.key, d.id)}
                          title={d.name}
                          className={`rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                            r.departmentIds.includes(d.id) ? "bg-red-600 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                          }`}
                        >
                          {d.code}
                        </button>
                      ))}
                      {deputies.length > 0 && (
                        <BgdChip on={!!r.bgd} onToggle={() => update(r.key, { bgd: !r.bgd, assigneeId: r.bgd ? "" : r.assigneeId })} />
                      )}
                    </div>
                    {r.bgd && (
                      <div className="mb-2">
                        <DeputySelect id={`epgd-${r.key}`} deputies={deputies} value={r.assigneeId} onChange={(v) => update(r.key, { assigneeId: v })} />
                      </div>
                    )}
                    {r.departmentIds.length > 1 && (
                      <div className="mb-2">
                        <LeadPicker
                          id={`elead-${r.key}`}
                          depts={r.departmentIds.map((id) => departments.find((d) => d.id === id)!).filter(Boolean)}
                          value={effectiveLead(r)}
                          onChange={(id) => update(r.key, { leadId: id })}
                          compact
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={r.priority}
                        onChange={(e) => update(r.key, { priority: e.target.value as EditRow["priority"] })}
                        aria-label="Mức ưu tiên"
                        className="field h-9 text-[13px]"
                      >
                        <option value="low">Ưu tiên thấp</option>
                        <option value="normal">Ưu tiên bình thường</option>
                        <option value="high">Ưu tiên cao</option>
                        <option value="urgent">Khẩn cấp</option>
                      </select>
                      <input
                        type="date"
                        value={r.dueDate}
                        onChange={(e) => update(r.key, { dueDate: e.target.value })}
                        aria-label="Hạn hoàn thành"
                        className={`field h-9 text-[13px] ${r.dueDate ? "" : "border-[#F5C27A] bg-[#FFF8EE]"}`}
                      />
                    </div>
                    <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs">
                      {!r.id && <span className="font-medium text-emerald-700">Việc mới</span>}
                      {r.id && changed(r) && <span className="font-medium text-amber-700">Đã sửa</span>}
                      {r.status && <span className="text-muted">Trạng thái: {STATUS_VN[r.status]}</span>}
                      {!r.dueDate && <span className="text-[#B45309]">Chưa có hạn hoàn thành</span>}
                      {r.departmentIds.length === 0 && !r.bgd && <span className="text-red-500">Chưa chọn phòng (hoặc BGĐ)</span>}
                    </p>
                  </>
                )}
              </div>
            ))}
          </div>
          <button onClick={addRow} className="btn btn-secondary mt-3 w-full border-dashed">
            <Plus className="h-4 w-4" /> {addOnly ? "Thêm nhiệm vụ khác" : "Thêm đầu công việc"}
          </button>

          {error && <p role="alert" className="mt-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">{error}</p>}

          <div className="sticky bottom-0 -mx-6 -mb-6 mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-white px-6 py-3">
          {confirmDel && pending.del > 0 && (
              <div role="alertdialog" aria-label="Xác nhận xoá" className="w-full rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm">
                <p className="font-semibold text-red-700">Xoá {pending.del} đầu công việc?</p>
                <p className="mt-0.5 text-[13px] text-ink">Trao đổi, minh chứng và lịch sử của các việc này cũng bị xoá, không hoàn tác được.</p>
                <div className="mt-2.5 flex gap-2">
                  <button onClick={() => save(true)} disabled={saving} className="btn btn-sm bg-red-600 text-white hover:bg-red-700">
                    <Trash2 className="h-3.5 w-3.5" /> Xoá và lưu
                  </button>
                  <button onClick={() => setConfirmDel(false)} disabled={saving} className="btn btn-secondary btn-sm">
                    Chưa xoá
                  </button>
                </div>
              </div>
            )}
            <p className="text-xs text-muted">
              {total === 0
                ? "Chưa có thay đổi"
                : [pending.edit && `${pending.edit} sửa`, pending.add && `${pending.add} thêm`, pending.del && `${pending.del} xoá`].filter(Boolean).join(" · ")}
              {invalidCount > 0 && (
                <span className="block font-medium text-red-600">
                  Còn {invalidCount} việc chưa có tên hoặc chưa chọn phòng (hoặc PGĐ) — sửa xong mới lưu được.
                </span>
              )}
            </p>
            <div className="flex gap-2">
              <button onClick={onClose} disabled={saving} className="btn btn-secondary">
                Huỷ
              </button>
              <button onClick={() => save()} disabled={saving || total === 0 || invalid} className="btn btn-primary">
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saving ? "Đang lưu..." : addOnly ? `Giao ${pending.add} nhiệm vụ bổ sung` : "Lưu thay đổi"}
              </button>
            </div>
          </div>
        </>
      )}
    </ModalShell>
  );
}

// ---------------------------------------------------------------------------
// Xác nhận xoá biên bản (chỉ biên bản Nháp)
// ---------------------------------------------------------------------------
function DeleteMeetingDialog({
  meeting,
  taskCount,
  onClose,
  onDeleted,
}: {
  meeting: Meeting;
  taskCount: number;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function confirmDelete() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/meetings/${meeting.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) onDeleted();
    else setError(data.error ?? "Không xoá được biên bản");
  }
  return (
    <ModalShell onClose={() => !busy && onClose()}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
          <Trash2 className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-ink">Xoá biên bản này?</h3>
          <p className="mt-1 text-sm font-medium text-ink">
            BB-{String(meeting.id).padStart(3, "0")} · {meeting.title}
          </p>
          <ul className="mt-3 space-y-1 text-sm text-muted">
            <li>
              • Xoá luôn <b className="text-ink">{taskCount}</b> đầu công việc đã giao từ biên bản này, kèm trao đổi và lịch sử của chúng.
            </li>
            {!!meeting.fileCount && (
              <li>
                • Xoá <b className="text-ink">{meeting.fileCount}</b> file biên bản gốc.
              </li>
            )}
            <li>• Không hoàn tác được. Thao tác được ghi vào Lịch sử truy vết.</li>
          </ul>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button onClick={onClose} disabled={busy} className="btn btn-secondary">
          Huỷ
        </button>
        <button onClick={confirmDelete} disabled={busy} className="btn btn-primary !bg-red-600 hover:!bg-red-700">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {busy ? "Đang xoá..." : "Xoá biên bản"}
        </button>
      </div>
    </ModalShell>
  );
}
