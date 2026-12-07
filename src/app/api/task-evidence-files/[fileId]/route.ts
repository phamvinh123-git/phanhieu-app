import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { taskEvidence, taskEvidenceFiles } from "@/db/schema";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { loadTaskAndCheckView } from "@/lib/task-access";
import { readEvidenceFile } from "@/lib/evidence-files";
import { audit } from "@/lib/audit";

/** Xem (?download=1 để tải về) một file minh chứng — ai xem được nhiệm vụ thì xem được file. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const session = await requireSession();
  const { fileId } = await params;
  const [f] = await db
    .select({ file: taskEvidenceFiles, taskId: taskEvidence.taskId })
    .from(taskEvidenceFiles)
    .innerJoin(taskEvidence, eq(taskEvidence.id, taskEvidenceFiles.evidenceId))
    .where(eq(taskEvidenceFiles.id, Number(fileId)));
  if (!f) return jsonError("Không tìm thấy file", 404);
  const check = await loadTaskAndCheckView(f.taskId, session);
  if (check.error) return check.error;

  let data: Buffer;
  try {
    data = await readEvidenceFile(f.file.storedName);
  } catch {
    return jsonError("File không còn trên máy chủ", 404);
  }
  const download = req.nextUrl.searchParams.get("download") === "1";
  await audit(
    isSession(session) ? session : null,
    "task.evidence_view",
    `${download ? "Tải về" : "Xem"} minh chứng ${f.file.originalName} ("${check.task!.title}")`,
    { entityId: f.taskId }
  );
  const inlineOk = f.file.mimeType === "application/pdf" || f.file.mimeType.startsWith("image/");
  const disposition = download || !inlineOk ? "attachment" : "inline";
  return new NextResponse(new Uint8Array(data), {
    headers: {
      "Content-Type": f.file.mimeType,
      "Content-Length": String(data.length),
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(f.file.originalName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
