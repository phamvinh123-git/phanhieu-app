import { randomUUID } from "crypto";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import path from "path";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { taskEvidence, taskEvidenceFiles } from "@/db/schema";

/** Thư mục lưu file minh chứng: <thư mục app>/uploads/evidence (không nằm trong git, không bị xoá khi deploy). */
function evidenceDir() {
  return process.env.UPLOAD_DIR ? path.join(process.env.UPLOAD_DIR, "evidence") : path.join(process.cwd(), "uploads", "evidence");
}

export const EVIDENCE_MAX_SIZE = 20 * 1024 * 1024; // 20 MB / file
export const EVIDENCE_MAX_FILES = 10; // mỗi lần nộp

const ALLOWED: Record<string, string> = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
export const EVIDENCE_ACCEPT = Object.keys(ALLOWED).join(",");

const SAFE_NAME = /^[0-9a-f-]{36}\.[a-z]{3,4}$/;

export async function saveEvidenceFile(file: File) {
  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED[ext]) throw new Error(`"${file.name}": chỉ nhận PDF, Word, Excel, PowerPoint hoặc ảnh (jpg, png)`);
  if (file.size === 0) throw new Error(`"${file.name}" là file rỗng`);
  if (file.size > EVIDENCE_MAX_SIZE) throw new Error(`"${file.name}" vượt quá 20 MB`);
  const storedName = `${randomUUID()}${ext}`;
  await mkdir(evidenceDir(), { recursive: true });
  await writeFile(path.join(evidenceDir(), storedName), Buffer.from(await file.arrayBuffer()));
  const originalName = path.basename(file.name).slice(0, 200) || `minh-chung${ext}`;
  return { storedName, originalName, mimeType: ALLOWED[ext], size: file.size };
}

export async function readEvidenceFile(storedName: string) {
  if (!SAFE_NAME.test(storedName)) throw new Error("Tên file không hợp lệ");
  return readFile(path.join(evidenceDir(), storedName));
}

export async function deleteEvidenceFile(storedName: string) {
  if (!SAFE_NAME.test(storedName)) return;
  await unlink(path.join(evidenceDir(), storedName)).catch(() => {});
}

/** Lấy tên file minh chứng của các nhiệm vụ (gọi TRƯỚC khi xoá nhiệm vụ, rồi xoá file trên đĩa sau). */
export async function evidenceFilesOfTasks(taskIds: number[]) {
  if (!taskIds.length) return [];
  const rows = await db
    .select({ storedName: taskEvidenceFiles.storedName })
    .from(taskEvidenceFiles)
    .innerJoin(taskEvidence, eq(taskEvidence.id, taskEvidenceFiles.evidenceId))
    .where(inArray(taskEvidence.taskId, taskIds));
  return [...new Set(rows.map((r) => r.storedName))];
}
