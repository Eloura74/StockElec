import { NextResponse } from "next/server";
import { synchroniserBoiteMail } from "@/lib/mail-sync";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  // Vérification optionnelle pour Cron Vercel
  const authHeader = req.headers.get("authorization");
  if (
    process.env.CRON_SECRET &&
    authHeader !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Synchronisation directe (lib), sans dépendre d'une session utilisateur.
  const result = await synchroniserBoiteMail();
  if (result.success) {
    return NextResponse.json(result);
  } else {
    return NextResponse.json(result, { status: 500 });
  }
}
