import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { taskComments, users } from "@/db/schema";
import { eq, asc } from "drizzle-orm";
import { requireSession, isSession, jsonError } from "@/lib/api-helpers";
import { loadTaskAndCheckView } from "@/lib/task-access";
import { notifyComment } from "@/lib/notifications";
import { audit } from "@/lib/audit";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const check = await loadTaskAndCheckView(Number(id), session);
  if (check.error) return check.error;

  const rows = await db
    .select({
      id: taskComments.id,
      content: taskComments.content,
      createdAt: taskComments.createdAt,
      userId: taskComments.userId,
      userName: users.fullName,
    })
    .from(taskComments)
    .leftJoin(users, eq(taskComments.userId, users.id))
    .where(eq(taskComments.taskId, Number(id)))
    .orderBy(asc(taskComments.createdAt));

  return NextResponse.json({ comments: rows });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const check = await loadTaskAndCheckView(Number(id), session);
  if (check.error) return check.error;
  if (!isSession(session)) return session;
  if (session.roles.every((r) => r.role === "theo_doi")) return jsonError("Tài khoản chỉ xem, không gửi bình luận được", 403);

  const body = await req.json().catch(() => null);
  if (!body?.content?.toString().trim()) return jsonError("Nội dung trống");

  const [row] = await db
    .insert(taskComments)
    .values({ taskId: Number(id), userId: session.userId, content: body.content.toString().trim() })
    .returning();

  await notifyComment(Number(id), session, row.content);
  await audit(session, "task.comment", `Bình luận ở "${check.task?.title ?? `#${id}`}": ${row.content.slice(0, 200)}`, {
    entityId: Number(id),
  });

  return NextResponse.json({ comment: row }, { status: 201 });
}
