import { NextResponse } from "next/server";
import { synchroniserBoiteMail } from "@/lib/mail-sync";
import { guardCron } from "@/lib/cron-guard";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const blocked = guardCron(req);
  if (blocked) return blocked;

  const result = await synchroniserBoiteMail();
  if (result.success) {
    return NextResponse.json(result);
  } else {
    return NextResponse.json(result, { status: 500 });
  }
}
