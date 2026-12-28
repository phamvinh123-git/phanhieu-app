"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Link2, Loader2, RefreshCw, Trash2, X, AlertTriangle } from "lucide-react";
import { ModalShell } from "@/components/ModalShell";

type Feed = {
  id: number;
  label: string | null;
  calendar: string;
  lastSyncAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  lastCount: number | null;
};

const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit" });
const when = (iso: string | null) => {
  if (!iso) return "chưa";
  const d = new Date(iso);
  return `${hm.format(d)} ${dmFmt.format(d)}`; // 14:53 28/12
};

/** Nối / bỏ nối Google Calendar (địa chỉ iCal bí mật) và đồng bộ ngay */
export function CalendarFeedsModal({ onClose }: { onClose: (changed: boolean) => void }) {
  const [feeds, setFeeds] = useState<Feed[] | null>(null);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<"add" | "sync" | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const changed = useRef(false);

  useEffect(() => {
    fetch("/api/schedule/feeds")
      .then((r) => r.json())
      .then((d) => setFeeds(d.feeds ?? []))
      .catch(() => setError("Không tải được danh sách lịch đã nối"));
  }, []);

  async function add() {
    setBusy("add");
    setError(null);
    setNotice(null);
    const res = await fetch("/api/schedule/feeds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, label }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setError(d.error ?? "Không nối được");
    changed.current = true;
    setFeeds(d.feeds);
    setUrl("");
    setLabel("");
    setNotice(`Đã nối. Lấy được ${d.count} lịch (từ 30 ngày trước đến 6 tháng tới).`);
  }

  async function syncNow() {
    setBusy("sync");
    setError(null);
    setNotice(null);
    const res = await fetch("/api/schedule/feeds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sync: true }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) return setError(d.error ?? "Không đồng bộ được");
    changed.current = true;
    setFeeds(d.feeds);
    const results = (d.results ?? []) as { ok: boolean }[];
    setNotice(results.length ? (results.every((r) => r.ok) ? "Đã cập nhật lịch từ Google." : "Có lịch không đọc được — xem lỗi bên dưới.") : "Vừa mới cập nhật, chờ ít giây rồi thử lại.");
  }

  async function remove(id: number) {
    setBusy(id);
    setError(null);
    const res = await fetch(`/api/schedule/feeds/${id}`, { method: "DELETE" });
    setBusy(null);
    setConfirmId(null);
    if (!res.ok) return setError((await res.json().catch(() => ({}))).error ?? "Không bỏ nối được");
    changed.current = true;
    setFeeds((f) => (f ?? []).filter((x) => x.id !== id));
  }

  const close = () => busy === null && onClose(changed.current);

  return (
    <ModalShell onClose={close} maxWidth="max-w-lg">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-lg font-semibold text-ink">
          <Link2 className="h-5 w-5 text-red-700" /> Nối Google Calendar
        </h3>
        <button onClick={close} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100">
          <X className="h-5 w-5" />
        </button>
      </div>
      <p className="text-[13px] text-muted">
        Lịch trên Google Calendar của bạn tự chép sang đây khoảng 15 phút một lần (chỉ một chiều: Google → phần mềm). Muốn sửa, xoá thì sửa bên Google.
      </p>

      {/* Lịch đã nối */}
      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between">
          <p className="field-label !mb-0">Lịch đã nối</p>
          {!!feeds?.length && (
            <button onClick={syncNow} disabled={busy !== null} className="btn btn-secondary !h-8 !px-2.5 text-xs">
              {busy === "sync" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Đồng bộ ngay
            </button>
          )}
        </div>
        {feeds === null ? (
          <div className="h-12 animate-pulse rounded-lg bg-slate-100" />
        ) : feeds.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[13px] text-muted">Chưa nối lịch Google nào</p>
        ) : (
          <ul className="space-y-1.5">
            {feeds.map((f) => (
              <li key={f.id} className="rounded-lg border border-line px-3 py-2 text-[13px]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{f.label || f.calendar}</p>
                    {f.label && <p className="truncate text-xs text-muted">{f.calendar}</p>}
                    <p className="mt-0.5 text-xs text-muted">
                      {f.lastOkAt ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" /> Cập nhật lúc {when(f.lastOkAt)} · {f.lastCount ?? 0} lịch
                        </span>
                      ) : (
                        "Chưa đọc được lần nào"
                      )}
                    </p>
                    {f.lastError && (
                      <p className="mt-0.5 flex gap-1 text-xs text-[#B91C1C]">
                        <AlertTriangle className="mt-px h-3 w-3 shrink-0" /> Lần đọc gần nhất ({when(f.lastSyncAt)}) lỗi: {f.lastError}
                      </p>
                    )}
                  </div>
                  {confirmId === f.id ? (
                    <div className="flex shrink-0 gap-1">
                      <button onClick={() => remove(f.id)} disabled={busy !== null} className="btn btn-secondary !h-8 !px-2 text-xs text-red-600 hover:bg-red-50">
                        {busy === f.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Bỏ nối
                      </button>
                      <button onClick={() => setConfirmId(null)} className="btn btn-secondary !h-8 !px-2 text-xs">
                        Huỷ
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmId(f.id)}
                      aria-label={`Bỏ nối ${f.label || f.calendar}`}
                      title="Bỏ nối (xoá các lịch đã chép từ lịch này)"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                {confirmId === f.id && <p className="mt-1 text-xs text-[#B91C1C]">Bỏ nối sẽ xoá các lịch đã chép từ lịch này khỏi phần mềm (Google không bị ảnh hưởng).</p>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Thêm lịch */}
      <div className="mt-5 rounded-lg bg-slate-50 p-3">
        <p className="mb-1.5 text-[13px] font-semibold text-ink">Nối thêm lịch</p>
        <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-[12.5px] text-slate-600">
          <li>Mở <b>Google Calendar trên máy tính</b> (ứng dụng điện thoại không có mục này).</li>
          <li>Bấm ⚙️ <b>Cài đặt</b> → ở cột trái chọn tên lịch của bạn.</li>
          <li>Kéo xuống mục <b>Tích hợp lịch</b>, sao chép <b>“Địa chỉ bí mật ở định dạng iCal”</b>.</li>
          <li>Dán vào ô dưới đây rồi bấm <b>Nối lịch</b>.</li>
        </ol>
        <label htmlFor="cf-url" className="field-label">Địa chỉ bí mật iCal</label>
        <input
          id="cf-url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          className="field font-mono text-xs"
          placeholder="https://calendar.google.com/calendar/ical/.../private-.../basic.ics"
          autoComplete="off"
          spellCheck={false}
        />
        <label htmlFor="cf-label" className="field-label mt-2">Tên gợi nhớ (không bắt buộc)</label>
        <input id="cf-label" value={label} onChange={(e) => setLabel(e.target.value)} className="field" placeholder="Ví dụ: Lịch công tác" maxLength={120} />
        <p className="mt-2 text-xs text-muted">
          Địa chỉ này là bí mật: ai có nó đều xem được lịch. Không gửi qua Zalo/email. Nếu lỡ lộ, vào Google bấm <b>Đặt lại</b> rồi nối lại bằng địa chỉ mới.
        </p>
        <div className="mt-3 flex justify-end">
          <button onClick={add} disabled={busy !== null || !url.trim()} className="btn btn-primary">
            {busy === "add" && <Loader2 className="h-4 w-4 animate-spin" />}
            {busy === "add" ? "Đang đọc lịch..." : "Nối lịch"}
          </button>
        </div>
      </div>

      {notice && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">{error}</p>}
    </ModalShell>
  );
}
