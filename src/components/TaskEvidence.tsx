"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Paperclip, FileText, Image as ImageIcon, Download, Trash2, Loader2, X, ClipboardCheck } from "lucide-react";
import { formatSize } from "./MeetingFiles";
import { formatDateTime } from "./ui";

type EvFile = { id: number; originalName: string; mimeType: string; size: number };
type Evidence = {
  id: number;
  note: string | null;
  createdAt: string;
  userId: string | null;
  userName: string | null;
  departmentCode: string | null;
  files: EvFile[];
};

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp";
const MAX_FILE = 20 * 1024 * 1024; // mỗi file
const ALLOWED_EXT = ACCEPT.split(",");
const MAX_TOTAL = 24 * 1024 * 1024; // giới hạn mỗi lần gửi (máy chủ nhận tối đa 25 MB / lần)

/** Mục "Minh chứng" trong khung chi tiết công việc: ghi chú + file đính kèm (biên bản, ảnh, văn bản…). */
export function TaskEvidence({
  taskId,
  canAdd,
  myUserId,
  privileged,
  onCountChange,
}: {
  taskId: number;
  canAdd: boolean;
  myUserId?: string;
  privileged: boolean; // Thư ký / Quản trị: xoá được minh chứng của người khác
  onCountChange?: (n: number) => void;
}) {
  const [items, setItems] = useState<Evidence[] | null>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    fetch(`/api/tasks/${taskId}/evidence`)
      .then((r) => (r.ok ? r.json() : { evidence: [] }))
      .then((d) => {
        setItems(d.evidence ?? []);
        onCountChange?.((d.evidence ?? []).length);
      })
      .catch(() => setItems([]));
  }, [taskId, onCountChange]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const all = Array.from(list); // chép ra trước khi xoá giá trị ô chọn file (FileList là đối tượng "sống")
    const ext = (f: File) => (f.name.match(/\.[^.]+$/)?.[0] ?? "").toLowerCase();
    const empty = all.filter((f) => f.size === 0);
    const badType = all.filter((f) => f.size > 0 && !ALLOWED_EXT.includes(ext(f)));
    const tooBig = all.filter((f) => f.size > MAX_FILE && ALLOWED_EXT.includes(ext(f)));
    const picked = all.filter((f) => f.size > 0 && f.size <= MAX_FILE && ALLOWED_EXT.includes(ext(f)));
    const room = 10 - files.length;
    const msgs: string[] = [];
    if (empty.length) msgs.push(`Bỏ qua file rỗng: ${empty.map((f) => f.name).join(", ")}.`);
    if (badType.length) msgs.push(`Không nhận loại file: ${badType.map((f) => f.name).join(", ")} (chỉ PDF, Word, Excel, PowerPoint, ảnh).`);
    if (tooBig.length) msgs.push(`File quá 20 MB: ${tooBig.map((f) => f.name).join(", ")}.`);
    if (picked.length > room) msgs.push(`Mỗi lần nộp tối đa 10 file — đã bỏ ${picked.length - room} file thừa.`);
    setError(msgs.length ? msgs.join(" ") : null);
    setFiles((f) => [...f, ...picked].slice(0, 10));
    if (inputRef.current) inputRef.current.value = "";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!note.trim() && files.length === 0) return setError("Nhập ghi chú hoặc chọn ít nhất 1 file.");
    const total = files.reduce((a, f) => a + f.size, 0);
    if (total > MAX_TOTAL) return setError("Tổng dung lượng các file vượt 24 MB — hãy nộp thành nhiều lần.");
    const form = new FormData();
    form.append("note", note.trim());
    files.forEach((f) => form.append("file", f));
    setBusy(true);
    const res = await fetch(`/api/tasks/${taskId}/evidence`, { method: "POST", body: form }).catch(() => null);
    setBusy(false);
    if (!res) return setError("Không kết nối được máy chủ");
    if (res.status === 413) return setError("File quá lớn so với giới hạn của máy chủ");
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Không thể lưu minh chứng");
    setNote("");
    setFiles([]);
    setOpen(false);
    load();
  }

  async function remove(ev: Evidence) {
    if (!window.confirm("Xoá minh chứng này (cả ghi chú và file đính kèm)?")) return;
    const res = await fetch(`/api/task-evidence/${ev.id}`, { method: "DELETE" });
    if (!res.ok) setError((await res.json().catch(() => ({}))).error ?? "Không thể xoá");
    load();
  }

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-muted">
          <ClipboardCheck className="h-4 w-4" /> Minh chứng
          {items && <span className="tabular-nums">({items.length})</span>}
        </h3>
        {canAdd && !open && (
          <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary btn-sm">
            <Paperclip className="h-3.5 w-3.5" /> Thêm minh chứng
          </button>
        )}
      </div>

      {canAdd && open && (
        <form onSubmit={submit} className="mb-3 space-y-2.5 rounded-lg border border-line bg-background p-3">
          <label htmlFor={`ev-note-${taskId}`} className="sr-only">Ghi chú minh chứng</label>
          <textarea
            id={`ev-note-${taskId}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="Ghi chú: đã làm gì, kết quả, số văn bản, ngày thực hiện…"
            className="field resize-y bg-white"
          />
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map((f, i) => (
                <li key={i} className="flex items-center gap-2 rounded-md bg-white px-2.5 py-1.5 text-[13px]">
                  {f.type.startsWith("image/") ? <ImageIcon className="h-4 w-4 shrink-0 text-muted" /> : <FileText className="h-4 w-4 shrink-0 text-muted" />}
                  <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
                  <span className="shrink-0 text-xs text-muted">{formatSize(f.size)}</span>
                  <button type="button" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label={`Bỏ ${f.name}`} className="text-slate-400 hover:text-overdue">
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input ref={inputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => addFiles(e.target.files)} />
            <button type="button" onClick={() => inputRef.current?.click()} className="btn btn-secondary btn-sm" disabled={files.length >= 10}>
              <Paperclip className="h-3.5 w-3.5" /> Chọn file / ảnh
            </button>
            <span className="text-xs text-muted">PDF, Word, Excel, PowerPoint, ảnh · tối đa 10 file</span>
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={() => { setOpen(false); setError(null); setFiles([]); setNote(""); }} className="btn btn-secondary btn-sm" disabled={busy}>
                Huỷ
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || (!note.trim() && files.length === 0)}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Lưu minh chứng
              </button>
            </div>
          </div>
        </form>
      )}

      {error && <p className="mb-2 rounded-md bg-red-50 px-3 py-2 text-[13px] text-overdue">{error}</p>}

      {items === null ? (
        <div className="h-14 animate-pulse rounded-lg bg-slate-100" />
      ) : items.length === 0 ? (
        !open && (
          <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-sm text-muted">
            Chưa có minh chứng.{canAdd ? " Bấm “Thêm minh chứng” để ghi chú hoặc tải lên biên bản, ảnh, văn bản." : ""}
          </p>
        )
      ) : (
        <ul className="space-y-2.5">
          {items.map((ev) => (
            <li key={ev.id} className="rounded-lg border border-line px-3 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs text-muted">
                  <b className="font-semibold text-ink">{ev.userName ?? "Người dùng"}</b>
                  {ev.departmentCode && <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-ink">{ev.departmentCode}</span>}
                  <span className="ml-1.5">{formatDateTime(ev.createdAt)}</span>
                </p>
                {(ev.userId === myUserId || privileged) && (
                  <button type="button" onClick={() => remove(ev)} aria-label="Xoá minh chứng" title="Xoá minh chứng" className="shrink-0 text-slate-400 hover:text-overdue">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              {ev.note && <p className="mt-1 whitespace-pre-line text-sm text-ink">{ev.note}</p>}
              {ev.files.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {ev.files.map((f) => (
                    <li key={f.id} className="flex items-center gap-2 rounded-md bg-background px-2.5 py-1.5 text-[13px]">
                      {f.mimeType.startsWith("image/") ? <ImageIcon className="h-4 w-4 shrink-0 text-muted" /> : <FileText className="h-4 w-4 shrink-0 text-muted" />}
                      <a href={`/api/task-evidence-files/${f.id}`} target="_blank" rel="noopener" className="min-w-0 flex-1 truncate font-medium text-ink hover:text-red-700 hover:underline" title="Mở xem">
                        {f.originalName}
                      </a>
                      <span className="shrink-0 text-xs text-muted">{formatSize(f.size)}</span>
                      <a href={`/api/task-evidence-files/${f.id}?download=1`} aria-label={`Tải về ${f.originalName}`} title="Tải về" className="shrink-0 text-slate-400 hover:text-ink">
                        <Download className="h-4 w-4" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
