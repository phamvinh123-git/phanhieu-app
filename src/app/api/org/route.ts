import { NextResponse } from "next/server";
import { db } from "@/db";
import { departments } from "@/db/schema";
import { requireSession, isSession } from "@/lib/api-helpers";
import { listDeputies } from "@/lib/task-assignee";

export async function GET() {
  const session = await requireSession();
  if (!isSession(session)) return session;

  const depts = await db.select().from(departments);
  return NextResponse.json({ departments: depts, deputies: await listDeputies() });
}
