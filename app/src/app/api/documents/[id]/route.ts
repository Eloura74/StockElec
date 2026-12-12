import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { optionalGerant } from "@/lib/authz";
import { stockageParDefaut } from "@/lib/documents/stockage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIMES_AFFICHABLES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain", "text/csv"]);

/** Consultation / téléchargement d'un document fournisseur : GERANT uniquement, jamais public, jamais mis en cache. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await optionalGerant();
  if (!session) return NextResponse.json({ error: "Accès réservé au gérant." }, { status: 403 });
  const { id } = await ctx.params;
  const doc = await prisma.documentFournisseur.findUnique({ where: { id }, select: { id: true, nomFichier: true, mime: true, cleStockage: true } });
  if (!doc) return NextResponse.json({ error: "Document introuvable." }, { status: 404 });
  const octets = await stockageParDefaut.lire(prisma, doc.cleStockage);
  if (!octets) return NextResponse.json({ error: "Contenu indisponible." }, { status: 404 });

  const telecharger = new URL(req.url).searchParams.get("telecharger") === "1";
  const affichable = MIMES_AFFICHABLES.has(doc.mime) && !telecharger;
  const nom = encodeURIComponent(doc.nomFichier);
  return new NextResponse(new Uint8Array(octets), {
    status: 200,
    headers: {
      "Content-Type": affichable ? doc.mime : "application/octet-stream",
      "Content-Disposition": `${affichable ? "inline" : "attachment"}; filename*=UTF-8''${nom}`,
      "Content-Length": String(octets.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
