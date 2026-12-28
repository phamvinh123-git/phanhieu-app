import ICAL from "ical.js";

/** Một dòng lịch (một ngày) lấy từ file iCal, theo giờ Việt Nam */
export type IcsEntry = {
  uid: string;
  day: string; // yyyy-mm-dd
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  allDay: boolean;
  title: string;
  location: string | null;
  note: string | null;
};

const TZ = "Asia/Ho_Chi_Minh";
const MAX_OCCURRENCES = 1500; // chặn sự kiện lặp vô hạn
const MAX_ENTRIES = 5000;

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
/** Date → { day: yyyy-mm-dd, time: HH:MM } theo giờ Việt Nam */
function vn(d: Date) {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
function addDay(ymd: string, n = 1) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const ymdOf = (t: ICAL.Time) =>
  `${String(t.year).padStart(4, "0")}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;

/** Giờ "trôi nổi" (không múi giờ) coi là giờ Việt Nam */
function toDate(t: ICAL.Time): Date {
  if (t.zone && t.zone.tzid === "floating") {
    return new Date(
      `${ymdOf(t)}T${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}:00+07:00`
    );
  }
  return t.toJSDate();
}

const clean = (s: unknown, max: number) => {
  const v = typeof s === "string" ? s.replace(/\r/g, "").trim() : "";
  return v ? v.slice(0, max) : null;
};

/**
 * Đọc nội dung file .ics (Google Calendar) và trả về các dòng lịch trong khoảng from..to (yyyy-mm-dd, tính cả hai đầu).
 * - Sự kiện lặp (RRULE, EXDATE, buổi bị sửa riêng) được trải ra từng lần.
 * - Sự kiện kéo dài nhiều ngày được tách theo từng ngày.
 * - Bỏ sự kiện đã huỷ và sự kiện không có tên.
 */
export function parseIcs(text: string, from: string, to: string): IcsEntry[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents("vtimezone")) {
    try {
      ICAL.TimezoneService.register(tz);
    } catch {
      /* múi giờ lỗi: bỏ qua, dùng UTC */
    }
  }

  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  for (const comp of root.getAllSubcomponents("vevent")) {
    const ev = new ICAL.Event(comp);
    if (!ev.uid || !ev.startDate) continue;
    if (ev.isRecurrenceException()) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) {
    const m = masters.get(ex.uid);
    if (m) m.relateException(ex);
    else masters.set(`${ex.uid}#${ex.recurrenceId?.toString()}`, ex); // buổi lẻ không có sự kiện gốc
  }

  const out: IcsEntry[] = [];
  const windowEnd = new Date(`${addDay(to)}T00:00:00+07:00`);
  const windowStart = new Date(`${from}T00:00:00+07:00`);

  const push = (uid: string, item: ICAL.Event, start: ICAL.Time, end: ICAL.Time | null) => {
    if (out.length >= MAX_ENTRIES) return;
    const status = String(item.component.getFirstPropertyValue("status") ?? "").toUpperCase();
    if (status === "CANCELLED") return;
    const title = clean(item.summary, 500);
    if (!title) return;
    const location = clean(item.location, 200);
    const note = clean(item.description, 1000);
    const base = { uid, title, location, note };

    if (start.isDate) {
      // Cả ngày: DTEND (nếu có) là ngày kết thúc không tính
      const s = ymdOf(start);
      let e = end && end.isDate ? ymdOf(end) : addDay(s);
      if (e <= s) e = addDay(s);
      for (let d = s < from ? from : s; d < e && d <= to; d = addDay(d)) {
        out.push({ ...base, day: d, startTime: "00:00", endTime: "23:59", allDay: true });
      }
      return;
    }
    const sd = toDate(start);
    const ed = end ? toDate(end) : sd;
    const a = vn(sd);
    const b = vn(ed > sd ? ed : sd);
    // Kết thúc đúng 00:00 hôm sau → coi như hết ngày trước
    const lastDay = b.time === "00:00" && b.day > a.day ? addDay(b.day, -1) : b.day;
    for (let d = a.day; d <= lastDay; d = addDay(d)) {
      if (d > to) break;
      if (d < from) continue;
      const st = d === a.day ? a.time : "00:00";
      const et = d === b.day ? b.time : "23:59";
      out.push({ ...base, day: d, startTime: st, endTime: et < st ? st : et, allDay: false });
    }
  };

  for (const [uid, ev] of masters) {
    const realUid = uid.split("#")[0];
    if (!ev.isRecurring()) {
      push(realUid, ev, ev.startDate, ev.endDate);
      continue;
    }
    const durMs = ev.endDate ? toDate(ev.endDate).getTime() - toDate(ev.startDate).getTime() : 0;
    const it = ev.iterator();
    let next: ICAL.Time | null;
    let n = 0;
    while ((next = it.next()) && n++ < MAX_OCCURRENCES) {
      const s = toDate(next);
      if (s >= windowEnd) break;
      // Bỏ qua các lần quá xa trước khoảng cần lấy (giữ lần kéo dài sang khoảng)
      if (s.getTime() + Math.max(durMs, 86_400_000) < windowStart.getTime()) continue;
      const det = ev.getOccurrenceDetails(next);
      push(realUid, det.item, det.startDate, det.endDate);
    }
  }
  return out.sort((x, y) => (x.day + x.startTime).localeCompare(y.day + y.startTime));
}

/**
 * Chỉ nhận địa chỉ iCal của Google Calendar (https://calendar.google.com/calendar/ical/...ics),
 * để máy chủ không bị dùng gọi tới địa chỉ khác.
 */
export function normalizeFeedUrl(raw: string): string | null {
  let s = raw.trim();
  if (s.startsWith("webcal://")) s = `https://${s.slice(9)}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "calendar.google.com" || u.port) return null;
  if (!/^\/calendar\/ical\/[^/]+\/[^/]+\/[^/]+\.ics$/.test(u.pathname)) return null;
  u.hash = "";
  return u.toString();
}

/** Che địa chỉ bí mật khi hiển thị: chỉ để lộ tên lịch (thường là email) */
export function maskFeedUrl(url: string) {
  const m = /\/calendar\/ical\/([^/]+)\//.exec(url);
  return m ? decodeURIComponent(m[1]) : "Google Calendar";
}
