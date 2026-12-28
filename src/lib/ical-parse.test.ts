import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, normalizeFeedUrl, maskFeedUrl } from "./ical-parse";

// Mẫu giống file "Địa chỉ bí mật ở định dạng iCal" của Google Calendar
const ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "X-WR-TIMEZONE:Asia/Ho_Chi_Minh",
  "BEGIN:VTIMEZONE",
  "TZID:Asia/Ho_Chi_Minh",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0700",
  "TZOFFSETTO:+0700",
  "TZNAME:GMT+7",
  "DTSTART:19700101T000000",
  "END:STANDARD",
  "END:VTIMEZONE",
  // Giao ban hằng tuần thứ Hai 8:30–9:30, bỏ buổi 14/12, buổi 28/12 dời sang 9:00–10:00
  "BEGIN:VEVENT",
  "DTSTART;TZID=Asia/Ho_Chi_Minh:20261207T083000",
  "DTEND;TZID=Asia/Ho_Chi_Minh:20261207T093000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO",
  "EXDATE;TZID=Asia/Ho_Chi_Minh:20261214T083000",
  "UID:giaoban@google.com",
  "SUMMARY:Giao ban PH",
  "LOCATION:Phòng họp T1.14",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART;TZID=Asia/Ho_Chi_Minh:20261228T090000",
  "DTEND;TZID=Asia/Ho_Chi_Minh:20261228T100000",
  "RECURRENCE-ID;TZID=Asia/Ho_Chi_Minh:20261228T083000",
  "UID:giaoban@google.com",
  "SUMMARY:Giao ban PH (dời giờ)",
  "END:VEVENT",
  // Giờ UTC: 07:00Z = 14:00 giờ VN
  "BEGIN:VEVENT",
  "DTSTART:20261221T070000Z",
  "DTEND:20261221T080000Z",
  "UID:ctdt@google.com",
  "SUMMARY:Họp ctđt bsyhdp",
  "END:VEVENT",
  // Cả ngày, 2 ngày (DTEND không tính)
  "BEGIN:VEVENT",
  "DTSTART;VALUE=DATE:20261221",
  "DTEND;VALUE=DATE:20261223",
  "UID:truong@google.com",
  "SUMMARY:Làm việc tại Trường",
  "END:VEVENT",
  // Qua nửa đêm
  "BEGIN:VEVENT",
  "DTSTART;TZID=Asia/Ho_Chi_Minh:20261222T220000",
  "DTEND;TZID=Asia/Ho_Chi_Minh:20261223T010000",
  "UID:dem@google.com",
  "SUMMARY:Trực đêm",
  "END:VEVENT",
  // Đã huỷ và không có tên → bỏ
  "BEGIN:VEVENT",
  "DTSTART:20261221T020000Z",
  "DTEND:20261221T030000Z",
  "UID:huy@google.com",
  "STATUS:CANCELLED",
  "SUMMARY:Đã huỷ",
  "END:VEVENT",
  "BEGIN:VEVENT",
  "DTSTART:20261221T030000Z",
  "DTEND:20261221T040000Z",
  "UID:notitle@google.com",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("đọc lịch Google: sự kiện lặp, bỏ buổi, dời giờ, giờ UTC, cả ngày, qua đêm", () => {
  const r = parseIcs(ICS, "2026-12-01", "2027-01-05");
  const giaoban = r.filter((x) => x.uid === "giaoban@google.com").map((x) => `${x.day} ${x.startTime}-${x.endTime} ${x.title}`);
  assert.deepEqual(giaoban, [
    "2026-12-07 08:30-09:30 Giao ban PH",
    "2026-12-21 08:30-09:30 Giao ban PH",
    "2026-12-28 09:00-10:00 Giao ban PH (dời giờ)",
    "2027-01-04 08:30-09:30 Giao ban PH",
  ]);
  assert.equal(r.find((x) => x.uid === "giaoban@google.com")?.location, "Phòng họp T1.14");
  const ct = r.find((x) => x.uid === "ctdt@google.com")!;
  assert.deepEqual([ct.day, ct.startTime, ct.endTime, ct.allDay], ["2026-12-21", "14:00", "15:00", false]);
  const allDay = r.filter((x) => x.uid === "truong@google.com");
  assert.deepEqual(allDay.map((x) => [x.day, x.allDay]), [["2026-12-21", true], ["2026-12-22", true]]);
  const dem = r.filter((x) => x.uid === "dem@google.com").map((x) => `${x.day} ${x.startTime}-${x.endTime}`);
  assert.deepEqual(dem, ["2026-12-22 22:00-23:59", "2026-12-23 00:00-01:00"]);
  assert.ok(!r.some((x) => x.uid === "huy@google.com" || x.uid === "notitle@google.com"));
});

test("chỉ lấy trong khoảng ngày cần", () => {
  const r = parseIcs(ICS, "2026-12-22", "2026-12-22");
  assert.deepEqual(r.map((x) => x.uid).sort(), ["dem@google.com", "truong@google.com"]);
});

test("chỉ nhận địa chỉ iCal của Google Calendar", () => {
  const ok = "https://calendar.google.com/calendar/ical/abc%40gmail.com/private-0123abcd/basic.ics";
  assert.equal(normalizeFeedUrl(` ${ok} `), ok);
  assert.equal(normalizeFeedUrl(ok.replace("https://", "webcal://")), ok);
  assert.equal(normalizeFeedUrl("http://calendar.google.com/calendar/ical/a/b/basic.ics"), null);
  assert.equal(normalizeFeedUrl("https://evil.example.com/calendar/ical/a/b/basic.ics"), null);
  assert.equal(normalizeFeedUrl("https://calendar.google.com.evil.com/calendar/ical/a/b/basic.ics"), null);
  assert.equal(normalizeFeedUrl("https://calendar.google.com/calendar/embed?src=a"), null);
  assert.equal(maskFeedUrl(ok), "abc@gmail.com");
});
