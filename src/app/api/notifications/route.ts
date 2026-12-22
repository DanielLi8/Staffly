import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { db } from "@/lib/db";

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const notifications = await db.notification.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: {
      shift: { select: { id: true, title: true, status: true, endsAt: true, assignedWorkerId: true } },
    },
  });

  // The shift's live state lets the bell stop offering a filled or cancelled
  // shift (see newShiftNotificationView). Who it went to is reduced to "you or
  // not" - another worker's id never reaches the client.
  return NextResponse.json(
    notifications.map(({ shift, ...n }) => ({
      ...n,
      shift: shift && {
        id: shift.id,
        title: shift.title,
        status: shift.status,
        endsAt: shift.endsAt,
        assignedToViewer: shift.assignedWorkerId === session.user.id,
      },
    }))
  );
}

export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { ids } = await req.json();
  if (!Array.isArray(ids)) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  await db.notification.updateMany({
    where: { id: { in: ids }, userId: session.user.id },
    data: { read: true },
  });

  return NextResponse.json({ ok: true });
}
