import { test } from "node:test";
import assert from "node:assert/strict";
import { extractTasksFromMinutes, type DepartmentRef } from "./extract-tasks";

// Cơ cấu Phòng giống dữ liệu khởi tạo (src/db/seed-logic.ts)
const DEPTS: DepartmentRef[] = [
  { id: 1, code: "TCHCQT", name: "Phòng Tổ chức - Hành chính - Quản trị" },
  { id: 2, code: "TCKT", name: "Phòng Tài chính - Kế toán" },
  { id: 3, code: "KTDBCL", name: "Phòng Khảo thí và Đảm bảo Chất lượng giáo dục" },
  { id: 4, code: "QLDT", name: "Phòng Quản lý Đào tạo" },
  { id: 5, code: "YHCS", name: "Bộ môn Y học Cơ sở" },
  { id: 6, code: "TTRA", name: "Tổ Thanh tra" },
  { id: 7, code: "LCD", name: "Liên chi đoàn Phân Hiệu Thanh Hóa" },
  { id: 8, code: "NCKH", name: "Tổ Nghiên cứu khoa học và Hợp tác quốc tế" },
];
const REF = { referenceDate: "2026-09-07" }; // Thứ Hai

const run = (text: string, opts = REF) => extractTasksFromMinutes(text, DEPTS, opts);

// ---- Quy tắc tách việc (giữ nguyên như bản ban đầu) --------------------------

test("mỗi dòng có mã trong ngoặc là một việc, giữ nguyên câu chữ", () => {
  const { tasks } = run(
    [
      "1. Đẩy nhanh tiến độ cải tạo nhà A, đảm bảo an toàn thi công; tăng cường bạt chắn bụi (TCHCQT).",
      "2. Giao Phòng Quản lý Đào tạo trao đổi với phụ huynh về nguyện vọng rút học phí (QLDT, TCKT).",
    ].join("\n")
  );
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].title, "Đẩy nhanh tiến độ cải tạo nhà A, đảm bảo an toàn thi công; tăng cường bạt chắn bụi");
  assert.deepEqual(tasks[0].departmentCodes, ["TCHCQT"]);
  assert.equal(tasks[1].title, "Giao Phòng Quản lý Đào tạo trao đổi với phụ huynh về nguyện vọng rút học phí");
  assert.deepEqual(tasks[1].departmentCodes, ["QLDT", "TCKT"]);
  assert.ok(tasks.every((t) => t.priority === "normal"));
});

test("nhiều mã cách nhau bởi , / & 'và'; mã trùng bị gộp", () => {
  const { tasks } = run("Việc phối hợp (TCKT / QLDT & TCHCQT và KTDBCL, TCKT)");
  assert.deepEqual(tasks[0].departmentCodes, ["TCKT", "QLDT", "TCHCQT", "KTDBCL"]);
});

test("dòng không có ngoặc hoặc mã lạ bị bỏ qua và báo lại", () => {
  const { tasks, skipped } = run("II. CÁC VẤN ĐỀ KHÁC\nChuẩn bị hội trường cho lễ khai giảng (ABC)");
  assert.equal(tasks.length, 0);
  assert.equal(skipped[0].reason, "no_tag");
  assert.equal(skipped[1].reason, "unmatched_codes");
  assert.deepEqual(skipped[1].unmatchedCodes, ["ABC"]);
});

// ---- Tự tách hạn hoàn thành ------------------------------------------------

const due = (line: string, opts = REF) => run(line, opts).tasks[0]?.dueDate ?? null;

test("hạn dạng ngày/tháng/năm đầy đủ và viết tắt", () => {
  assert.equal(due("Hoàn thành sửa chữa logo trước ngày 10/09/2026 (TCHCQT)."), "2026-09-10");
  assert.equal(due("Nộp báo cáo trước 5-10-2026 (TCKT)"), "2026-10-05");
  assert.equal(due("Nộp báo cáo trước 05.10.2026 (TCKT)"), "2026-10-05");
  assert.equal(due("Nộp báo cáo trước 5/10/26 (TCKT)"), "2026-10-05");
});

test("hạn không ghi năm → năm của ngày họp; họp cuối năm, hạn tháng 1 → năm sau", () => {
  assert.equal(due("Chuẩn bị áo blouse trước ngày 20/09 (QLDT)."), "2026-09-20");
  assert.equal(due("Nộp báo cáo tổng kết trước 15/1 (QLDT)", { referenceDate: "2026-12-20" }), "2027-01-15");
});

test("hạn viết bằng chữ, theo tháng, quý, tuần", () => {
  assert.equal(due("Nộp đề tài trước ngày 20 tháng 10 năm 2026 (NCKH)"), "2026-10-20");
  assert.equal(due("Hoàn thiện dứt điểm các hạng mục trong tháng 9/2026 (TCHCQT)."), "2026-09-30");
  assert.equal(due("Xây dựng kế hoạch rà soát minh chứng trong tháng 10/2026 (KTDBCL)."), "2026-10-31");
  assert.equal(due("Kiểm kê tài sản trước quý IV (TCHCQT)"), "2026-12-31");
  assert.equal(due("Hoàn thiện dự thảo quy định trong tuần này (KTDBCL)."), "2026-09-13");
  assert.equal(due("Tổ chức gặp mặt tân sinh viên tuần sau (LCD)"), "2026-09-20");
});

test("ưu tiên ngày đứng sau 'trước / chậm nhất / hạn'; ngày trong ngoặc cùng mã phòng", () => {
  assert.equal(due("Họp ngày 08/09/2026, nộp kết quả chậm nhất 25/09/2026 (QLDT)"), "2026-09-25");
  assert.equal(due("Hoàn thiện kế hoạch tuyển sinh (QLDT, 05/11/2026)"), "2026-11-05");
});

test("không có hạn / số thập phân / ngày sai → không điền hạn", () => {
  assert.equal(due("Rà soát cơ cấu tổ chức, mạng lưới tổ đội nhóm (LCD)."), null);
  assert.equal(due("Giải ngân 2.5 tỷ đồng kinh phí sửa chữa (TCKT)"), null);
  assert.equal(due("Nộp hồ sơ trước 31/02/2026 (TCKT)"), null);
});

// ---- Mẫu biên bản chia theo mục Phòng (không có mã trong ngoặc) --------------

const SECTIONED = [
  "1. Phòng Tổ chức - Hành chính - Quản trị",
  "a) Công tác cán bộ",
  "- Hoàn thiện Quy chế làm việc (phân định rõ nhiệm vụ).",
  "* Quản lý tài sản",
  "- Xử lý tài sản dư thừa: P. TCHCQT phối hợp với P. TCKT làm việc cụ thể.",
  "- Đối với đề xuất gửi xe:",
  "+ Không bố trí trong khuôn viên.",
  "+ Lập biên bản làm việc rõ ràng.",
  "- Hội thảo với các sở: xin lịch làm việc",
  "Nội dung văn bản nêu cụ thể thời gian dự kiến.",
  "2. Phòng Quản lý Đào tạo",
  "- P. TCKT xây dựng phương án chi trả tiền thừa giờ.",
  "3. Tổ Nghiên cứu khoa học và Hợp tác quốc tế",
  "- Cuộc thi đổi mới sáng tạo: Đoàn TN phối hợp xây dựng tiêu chí",
  "4. Phòng Khảo thí và Đảm bảo chất lượng giáo dục",
  "- CQI: Báo cáo chi tiết trong tuần sau",
  "5. Đoàn Thanh niên",
  "- Rà soát nguồn cán bộ Đoàn.",
  "6. Phòng Tài chính Kế toán",
  "- Báo cáo về việc chủ động mua sắm (TCKT, TTRA).",
  "7. Tổ Thanh tra",
  "- Phối hợp với P. KT&ĐBCLGD xác minh thông tin.",
].join("\n");

test("mục Phòng đánh số: mỗi gạch đầu dòng là một việc của Phòng đó", () => {
  const { tasks, skipped } = run(SECTIONED);
  assert.equal(skipped.length, 0);
  assert.equal(tasks.length, 10);
  assert.equal(tasks[0].title, "Hoàn thiện Quy chế làm việc (phân định rõ nhiệm vụ)");
  assert.deepEqual(tasks[0].departmentCodes, ["TCHCQT"]);
  assert.equal(tasks[0].source, "section");
  const byStart = (s: string) => tasks.find((t) => t.title.startsWith(s))!;
  assert.deepEqual(byStart("Rà soát nguồn").departmentCodes, ["LCD"]); // "Đoàn Thanh niên" = Liên chi đoàn
  assert.deepEqual(byStart("CQI").departmentCodes, ["KTDBCL"]);
});

test("ý '+' và dòng viết tiếp được gộp vào mô tả của việc phía trên", () => {
  const { tasks } = run(SECTIONED);
  const xe = tasks.find((t) => t.title.startsWith("Đối với đề xuất gửi xe"))!;
  assert.equal(xe.description, "- Không bố trí trong khuôn viên.\n- Lập biên bản làm việc rõ ràng.");
  const ht = tasks.find((t) => t.title.startsWith("Hội thảo"))!;
  assert.equal(ht.description, "- Nội dung văn bản nêu cụ thể thời gian dự kiến.");
});

test("Phòng được nhắc trong câu là phối hợp; câu bắt đầu bằng Phòng khác thì Phòng đó chủ trì", () => {
  const { tasks } = run(SECTIONED);
  const by = (s: string) => tasks.find((t) => t.title.startsWith(s))!.departmentCodes;
  assert.deepEqual(by("Xử lý tài sản"), ["TCHCQT", "TCKT"]);
  assert.deepEqual(by("P. TCKT xây dựng"), ["TCKT", "QLDT"]);
  assert.deepEqual(by("Cuộc thi"), ["NCKH", "LCD"]); // "Đoàn TN phối hợp" → phối hợp, không chủ trì
  assert.deepEqual(by("Phối hợp với P. KT&ĐBCLGD"), ["TTRA", "KTDBCL"]);
});

test("dòng có mã trong ngoặc vẫn theo mã ngoặc; hạn vẫn được tách trong mẫu theo mục", () => {
  const { tasks } = run(SECTIONED);
  const mua = tasks.find((t) => t.title.startsWith("Báo cáo về việc"))!;
  assert.deepEqual(mua.departmentCodes, ["TCKT", "TTRA"]);
  assert.equal(mua.source, "tag");
  assert.equal(tasks.find((t) => t.title.startsWith("CQI"))!.dueDate, "2026-09-20");
});

test("gạch đầu dòng không nằm dưới mục Phòng nào vẫn bị bỏ qua như cũ", () => {
  const { tasks, skipped } = run("- Việc chung không rõ Phòng\n1. Ban chỉ đạo\n- Việc của ban chỉ đạo");
  assert.equal(tasks.length, 0);
  assert.equal(skipped.length, 3);
});

test("mã (PGĐ) trong ngoặc: việc giao Phó Giám đốc, có hoặc không kèm phòng", () => {
  const { tasks, skipped } = run(
    [
      "- Rà soát, góp ý Tờ trình và Đề án thành lập Tổ (PGĐ).",
      "- Gửi tài liệu cho PGĐ góp ý trước ngày 20/9 (NCKH, PGĐ).",
      "- Dòng mã lạ (ABC).",
    ].join("\n")
  );
  assert.equal(tasks.length, 2);
  assert.deepEqual(tasks[0].departmentIds, []);
  assert.equal(tasks[0].deputy, true);
  assert.equal(tasks[0].title, "Rà soát, góp ý Tờ trình và Đề án thành lập Tổ");
  assert.deepEqual(tasks[1].departmentCodes, ["NCKH"]);
  assert.equal(tasks[1].deputy, true);
  assert.equal(tasks[1].dueDate, "2026-09-20");
  assert.equal(skipped.length, 1);
});
