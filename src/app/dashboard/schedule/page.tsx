"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Printer, Trash2, X, MapPin, AlertTriangle, Loader2, ShieldAlert, Link2 } from "lucide-react";
import { CalendarFeedsModal } from "./CalendarFeeds";
import { useMe } from "@/components/MeProvider";
import { ModalShell } from "@/components/ModalShell";
import { PageHeader, EmptyState } from "@/components/ui";

type Member = { id: string; fullName: string; position?: string };
type Item = {
  id: number;
  userId: string;
  userName: string;
  day: string; // yyyy-mm-dd
  startTime: string;
  endTime: string;
  title: string;
  location: string | null;
  note: string | null;
  allDay?: boolean;
  fromGoogle?: boolean;
};
type Resp = { members: Member[]; items: Item[]; canEdit: boolean; me: string; deputiesOnly?: boolean };

const WEEKDAYS = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"];
const todayVN = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
function addDays(ymd: string, n: number) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function mondayOf(ymd: string) {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = CN
  return addDays(ymd, -((dow + 6) % 7));
}
const dm = (ymd: string) => `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}`;
const dmy = (ymd: string) => ymd.split("-").reverse().join("/");
const isMorning = (t: string) => t < "12:00";
const overlap = (a: Item, b: { startTime: string; endTime: string; allDay?: boolean }) =>
  !a.allDay && !b.allDay && a.startTime < b.endTime && b.startTime < a.endTime;
const timeLabel = (it: Item) => (it.allDay ? "Cả ngày" : `${it.startTime}–${it.endTime}`);

type Draft = { id?: number; day: string; startTime: string; endTime: string; title: string; location: string; note: string };

export default function SchedulePage() {
  const { me } = useMe();
  const allowed = me?.roles.some(
    (r) => r.role === "bgd" || r.role === "pgd" || r.role === "admin" || (r.role === "truong_phong" && r.departmentCode === "TCHCQT")
  );
  const [week, setWeek] = useState(() => mondayOf(todayVN()));
  const [data, setData] = useState<Resp | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const [feedsOpen, setFeedsOpen] = useState(false);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const key = `${days[0]}|${days[6]}`;
  const loading = loadedKey !== key;

  const load = useCallback(() => {
    fetch(`/api/schedule?from=${days[0]}&to=${days[6]}`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) setError(d.error ?? "Không tải được lịch");
        else {
          setError(null);
          setData(d);
        }
      })
      .catch(() => setError("Không tải được lịch"))
      .finally(() => setLoadedKey(`${days[0]}|${days[6]}`));
  }, [days]);

  useEffect(() => {
    if (me && allowed) load();
  }, [me, allowed, load]);

  // Cột: thành viên BGĐ (+ người có lịch trong tuần mà không còn trong danh sách)
  const members = useMemo(() => {
    const list = [...(data?.members ?? [])];
    for (const it of data?.items ?? []) if (!list.some((m) => m.id === it.userId)) list.push({ id: it.userId, fullName: it.userName });
    // người đang xem (nếu là thành viên) đứng đầu
    return list.sort((a, b) => (a.id === data?.me ? -1 : b.id === data?.me ? 1 : 0));
  }, [data]);

  const itemsOf = (userId: string, day: string) => (data?.items ?? []).filter((x) => x.userId === userId && x.day === day);
  const clashes = (it: Item) => (data?.items ?? []).some((x) => x.id !== it.id && x.userId === it.userId && x.day === it.day && overlap(x, it));
  const today = todayVN();

  if (me && !allowed) {
    return <EmptyState icon={ShieldAlert} title="Chỉ Ban Giám đốc, Trưởng phòng TCHCQT và Quản trị hệ thống xem được lịch làm việc này" />;
  }

  const openNew = (day = today >= days[0] && today <= days[6] ? today : days[0]) =>
    setDraft({ day, startTime: "07:30", endTime: "11:30", title: "", location: "", note: "" });

  const Entry = ({ it }: { it: Item }) => {
    const mine = it.userId === data?.me;
    const clash = clashes(it);
    return (
      <button
        type="button"
        onClick={() =>
          mine && data?.canEdit && !it.fromGoogle
            ? setDraft({ id: it.id, day: it.day, startTime: it.startTime, endTime: it.endTime, title: it.title, location: it.location ?? "", note: it.note ?? "" })
            : setViewing(it)
        }
        className={`block w-full rounded-md border px-2 py-1.5 text-left text-[12.5px] leading-snug transition-colors ${
          clash ? "border-[#F5C2C7] bg-[#FEF2F2]" : mine ? "border-red-100 bg-red-50/60 hover:bg-red-50" : "border-line bg-white hover:bg-slate-50"
        }`}
        title={mine && data?.canEdit && !it.fromGoogle ? "Bấm để sửa" : "Bấm để xem"}
      >
        <span className="flex items-center gap-1.5 font-semibold tabular-nums text-ink">
          {timeLabel(it)}
          {clash && <span className="font-medium text-overdue">· Trùng giờ</span>}
          {it.fromGoogle && (
            <span className="ml-auto rounded bg-sky-50 px-1 py-px text-[10.5px] font-medium text-sky-700" title="Lấy từ Google Calendar">
              Google
            </span>
          )}
        </span>
        <span className="block text-ink">{it.title}</span>
        {it.location && (
          <span className="mt-0.5 flex items-center gap-1 text-muted">
            <MapPin className="h-3 w-3 shrink-0" /> {it.location}
          </span>
        )}
      </button>
    );
  };

  return (
    <div>
      <PageHeader
        title="Lịch làm việc Ban Giám đốc"
        actions={
          <>
            <button onClick={() => window.print()} className="btn btn-secondary print:hidden">
              <Printer className="h-4 w-4" /> In lịch tuần
            </button>
            {data?.canEdit && (
              <button onClick={() => setFeedsOpen(true)} className="btn btn-secondary print:hidden">
                <Link2 className="h-4 w-4" /> Nối Google Calendar
              </button>
            )}
            {data?.canEdit && (
              <button onClick={() => openNew()} className="btn btn-primary print:hidden">
                <Plus className="h-4 w-4" /> Thêm lịch
              </button>
            )}
          </>
        }
      />

      {/* Chọn tuần */}
      <div className="todo-card mb-4 flex flex-wrap items-center justify-between gap-3 p-3 print:border-0 print:p-0 print:shadow-none">
        <div className="flex items-center gap-1.5 print:hidden">
          <button onClick={() => setWeek(addDays(week, -7))} className="btn btn-secondary !h-9 !px-2.5" aria-label="Tuần trước">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button onClick={() => setWeek(mondayOf(todayVN()))} className="btn btn-secondary !h-9" disabled={week === mondayOf(today)}>
            Tuần này
          </button>
          <button onClick={() => setWeek(addDays(week, 7))} className="btn btn-secondary !h-9 !px-2.5" aria-label="Tuần sau">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <p className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <CalendarDays className="h-4 w-4 text-red-700" />
          Tuần {dm(days[0])} – {dmy(days[6])}
        </p>
        <input
          type="date"
          value={week}
          onChange={(e) => e.target.value && setWeek(mondayOf(e.target.value))}
          className="field !h-9 !w-auto print:hidden"
          aria-label="Chọn ngày để xem tuần"
        />
      </div>

      {error && <p className="mb-4 rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">{error}</p>}

      {loading && !data ? (
        <div className="h-72 animate-pulse rounded-xl bg-slate-100" />
      ) : members.length === 0 ? (
        <EmptyState icon={CalendarDays} title="Chưa có thành viên Ban Giám đốc nào trong hệ thống" />
      ) : (
        <>
          {/* Máy tính: bảng ngày × người */}
          <div className={`todo-card hidden overflow-x-auto md:block print:block ${loading ? "opacity-60" : ""}`}>
            <table className="w-full min-w-[760px] border-collapse text-sm">
              <thead>
                <tr className="bg-[#f7f8fa] text-left text-[13px] text-[#475467]">
                  <th className="w-[130px] border-b border-line px-3 py-2.5 font-semibold">Ngày</th>
                  <th className="w-[64px] border-b border-line px-2 py-2.5 font-semibold">Buổi</th>
                  {members.map((m) => (
                    <th key={m.id} className="border-b border-l border-line px-3 py-2.5 font-semibold text-ink">
                      {m.fullName}
                      {m.id === data?.me && <span className="ml-1 font-normal text-muted">(bạn)</span>}
                      {m.position && <span className="block text-xs font-normal text-muted">{m.position}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {days.map((d, i) =>
                  (["Sáng", "Chiều"] as const).map((buoi, k) => (
                    <tr key={`${d}-${buoi}`} className={d === today ? "bg-red-50/30" : i >= 5 ? "bg-slate-50/50" : ""}>
                      {k === 0 && (
                        <td rowSpan={2} className="border-b border-line px-3 py-2 align-top">
                          <p className={`font-semibold ${d === today ? "text-red-700" : "text-ink"}`}>{WEEKDAYS[i]}</p>
                          <p className="text-xs tabular-nums text-muted">
                            {dmy(d)}
                            {d === today && " · Hôm nay"}
                          </p>
                          {data?.canEdit && (
                            <button onClick={() => openNew(d)} className="mt-1.5 text-xs font-medium text-red-700 hover:underline print:hidden">
                              + Thêm lịch
                            </button>
                          )}
                        </td>
                      )}
                      <td className={`px-2 py-2 align-top text-xs font-medium text-muted ${k === 1 ? "border-b border-line" : ""}`}>{buoi}</td>
                      {members.map((m) => {
                        const list = itemsOf(m.id, d).filter((x) => (k === 0 ? isMorning(x.startTime) : !isMorning(x.startTime)));
                        return (
                          <td key={m.id} className={`border-l border-line px-2 py-1.5 align-top ${k === 1 ? "border-b" : ""}`}>
                            {list.length ? (
                              <div className="space-y-1">{list.map((it) => <Entry key={it.id} it={it} />)}</div>
                            ) : (
                              <span className="text-xs text-slate-300">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Điện thoại: danh sách theo ngày */}
          <div className="space-y-3 md:hidden print:hidden">
            {days.map((d, i) => {
              const list = (data?.items ?? []).filter((x) => x.day === d);
              return (
                <section key={d} className={`todo-card p-3.5 ${d === today ? "ring-2 ring-red-100" : ""}`}>
                  <div className="mb-2 flex items-center justify-between">
                    <p className={`font-semibold ${d === today ? "text-red-700" : "text-ink"}`}>
                      {WEEKDAYS[i]} <span className="font-normal text-muted">· {dmy(d)}</span>
                    </p>
                    {data?.canEdit && (
                      <button onClick={() => openNew(d)} className="text-xs font-medium text-red-700">
                        + Thêm
                      </button>
                    )}
                  </div>
                  {list.length === 0 ? (
                    <p className="text-xs text-slate-400">Chưa có lịch</p>
                  ) : (
                    <div className="space-y-1.5">
                      {list.map((it) => (
                        <div key={it.id}>
                          <p className="mb-0.5 text-xs font-medium text-muted">
                            {it.userName} · {it.allDay ? "Cả ngày" : isMorning(it.startTime) ? "Sáng" : "Chiều"}
                          </p>
                          <Entry it={it} />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      <AnimatePresence>
        {draft && (
          <ScheduleForm
            draft={draft}
            items={data?.items ?? []}
            me={data?.me ?? ""}
            onClose={() => setDraft(null)}
            onSaved={() => {
              setDraft(null);
              load();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {feedsOpen && (
          <CalendarFeedsModal
            onClose={(changed) => {
              setFeedsOpen(false);
              if (changed) load();
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {viewing && (
          <ModalShell onClose={() => setViewing(null)}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-muted">{viewing.userName}</p>
                <h3 className="text-lg font-semibold text-ink">{viewing.title}</h3>
              </div>
              <button onClick={() => setViewing(null)} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <dl className="mt-3 space-y-1.5 text-sm">
              <div><dt className="inline text-muted">Thời gian: </dt><dd className="inline font-medium tabular-nums text-ink">{WEEKDAYS[(new Date(`${viewing.day}T00:00:00Z`).getUTCDay() + 6) % 7]} {dmy(viewing.day)}, {timeLabel(viewing)}</dd></div>
              {viewing.location && <div><dt className="inline text-muted">Địa điểm: </dt><dd className="inline text-ink">{viewing.location}</dd></div>}
              {viewing.note && <div><dt className="inline text-muted">Ghi chú: </dt><dd className="inline whitespace-pre-line text-ink">{viewing.note}</dd></div>}
            </dl>
            {viewing.fromGoogle && (
              <p className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-[13px] text-sky-800">
                Lịch này lấy từ Google Calendar{viewing.userId === data?.me ? " — muốn sửa hoặc xoá thì làm bên Google, phần mềm tự cập nhật sau ít phút." : "."}
              </p>
            )}
          </ModalShell>
        )}
      </AnimatePresence>
    </div>
  );
}

function ScheduleForm({
  draft,
  items,
  me,
  onClose,
  onSaved,
}: {
  draft: Draft;
  items: Item[];
  me: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState<Draft>(draft);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<Draft>) => setF((x) => ({ ...x, ...p }));

  // Lịch khác của chính mình trùng giờ (chỉ cảnh báo, vẫn cho lưu)
  const clash = items.filter(
    (x) => x.userId === me && x.id !== f.id && !x.allDay && x.day === f.day && f.startTime && f.endTime && x.startTime < f.endTime && f.startTime < x.endTime
  );
  // Thành viên khác cùng có lịch trong khung giờ này (để tránh chồng chéo)
  const others = items.filter(
    (x) => x.userId !== me && !x.allDay && x.day === f.day && f.startTime && f.endTime && x.startTime < f.endTime && f.startTime < x.endTime
  );

  async function save() {
    setSaving(true);
    setError(null);
    const res = await fetch(f.id ? `/api/schedule/${f.id}` : "/api/schedule", {
      method: f.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(f),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (res.ok) onSaved();
    else setError(data.error ?? "Không lưu được");
  }
  async function remove() {
    if (!f.id || !confirm("Xoá lịch này?")) return;
    setSaving(true);
    const res = await fetch(`/api/schedule/${f.id}`, { method: "DELETE" });
    setSaving(false);
    if (res.ok) onSaved();
    else setError((await res.json().catch(() => ({}))).error ?? "Không xoá được");
  }

  return (
    <ModalShell onClose={() => !saving && onClose()}>
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-lg font-semibold text-ink">{f.id ? "Sửa lịch làm việc" : "Thêm lịch làm việc"}</h3>
        <button onClick={onClose} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-3">
        <div>
          <label htmlFor="sc-day" className="field-label">Ngày</label>
          <input id="sc-day" type="date" value={f.day} onChange={(e) => set({ day: e.target.value })} className="field" />
        </div>
        <div>
          <span className="field-label">Thời gian</span>
          <div className="flex items-center gap-2">
            <input type="time" aria-label="Giờ bắt đầu" value={f.startTime} onChange={(e) => set({ startTime: e.target.value })} className="field" />
            <span className="text-muted">→</span>
            <input type="time" aria-label="Giờ kết thúc" value={f.endTime} onChange={(e) => set({ endTime: e.target.value })} className="field" />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {[
              ["Cả sáng", "07:30", "11:30"],
              ["Cả chiều", "13:30", "17:00"],
              ["Cả ngày", "07:30", "17:00"],
            ].map(([label, s, e]) => (
              <button key={label} type="button" onClick={() => set({ startTime: s, endTime: e })} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-200">
                {label} ({s}–{e})
              </button>
            ))}
          </div>
        </div>
        <div>
          <label htmlFor="sc-title" className="field-label">Nội dung công việc <span className="text-red-600">*</span></label>
          <textarea id="sc-title" rows={2} value={f.title} onChange={(e) => set({ title: e.target.value })} className="field" placeholder="Ví dụ: Họp giao ban với các phòng" />
        </div>
        <div>
          <label htmlFor="sc-loc" className="field-label">Địa điểm</label>
          <input id="sc-loc" value={f.location} onChange={(e) => set({ location: e.target.value })} className="field" placeholder="Ví dụ: Phòng họp tầng 3" />
        </div>
        <div>
          <label htmlFor="sc-note" className="field-label">Ghi chú / Thành phần</label>
          <textarea id="sc-note" rows={2} value={f.note} onChange={(e) => set({ note: e.target.value })} className="field" />
        </div>

        {clash.length > 0 && (
          <p className="flex gap-2 rounded-lg bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#B91C1C]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>Trùng giờ với lịch khác của bạn: {clash.map((c) => `${c.startTime}–${c.endTime} ${c.title}`).join("; ")}</span>
          </p>
        )}
        {others.length > 0 && (
          <p className="rounded-lg bg-[#FFF8EE] px-3 py-2 text-[13px] text-[#92400E]">
            Cùng khung giờ này: {others.map((o) => `${o.userName} (${o.startTime}–${o.endTime} ${o.title})`).join("; ")}
          </p>
        )}
        {error && <p role="alert" className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]">{error}</p>}
      </div>
      <div className="mt-5 flex items-center justify-between gap-2">
        {f.id ? (
          <button onClick={remove} disabled={saving} className="btn btn-secondary text-red-600 hover:bg-red-50">
            <Trash2 className="h-4 w-4" /> Xoá
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button onClick={onClose} disabled={saving} className="btn btn-secondary">Huỷ</button>
          <button onClick={save} disabled={saving || !f.title.trim() || !f.day} className="btn btn-primary">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? "Đang lưu..." : "Lưu"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
