import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { analyserDocument } from "@/lib/documents/moteur";
import { enregistrerEmpreintesDocument } from "@/lib/document-receipt-guard";
import type { ArticleMinimal } from "@/lib/article-matching";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// L'analyse IA peut prendre plusieurs dizaines de secondes (photo, multipage)
export const maxDuration = 60;

// Limite de taille identique au moteur V2 (4 Mio) : protège la mémoire du serveur.
const TAILLE_MAX_OCTETS = 4 * 1024 * 1024;
const MIME_AUTORISES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/**
 * Analyse documentaire SANS PERSISTANCE (branche no-db-change).
 * - Le fichier est analysé en mémoire ; son contenu n'est JAMAIS enregistré
 *   (aucune table DocumentFournisseur / DocumentContenu n'existe ni n'est créée).
 * - Les seules lectures en base : catalogue (références fournisseur, alias,
 *   code-barres, prix) pour les correspondances du contrôle déterministe.
 * - AUCUNE écriture métier : le résultat est une proposition à relire et
 *   confirmer côté interface ; la validation métier reste aux actions existantes.
 * Accès : gérant uniquement.
 */
export async function POST(req: Request) {
  const session = await getSession();
  if (!session || session.role !== "GERANT") {
    return NextResponse.json(
      { error: "Accès réservé au gérant." },
      { status: 403 },
    );
  }
  try {
    const form = await req.formData();
    const fichier = form.get("file");
    if (!(fichier instanceof File)) {
      return NextResponse.json(
        { error: "Aucun fichier reçu." },
        { status: 400 },
      );
    }
    if (fichier.size > TAILLE_MAX_OCTETS) {
      return NextResponse.json(
        {
          error: `Fichier trop volumineux (${Math.round(TAILLE_MAX_OCTETS / 1048576)} Mo maximum).`,
        },
        { status: 413 },
      );
    }
    if (!MIME_AUTORISES.has(fichier.type)) {
      return NextResponse.json(
        { error: "Format non pris en charge (PDF, JPEG, PNG, WebP)." },
        { status: 415 },
      );
    }
    const octets = Buffer.from(await fichier.arrayBuffer());

    // Catalogue pour le contrôle déterministe — LECTURE SEULE, schéma original.
    const articles = await prisma.article.findMany({
      select: {
        id: true,
        reference: true,
        referenceFournisseur: true,
        codeBarre: true,
        designation: true,
        fournisseur: true,
        prixUnitaire: true,
      },
    });
    const aliases = await prisma.referenceAlias.findMany({
      select: {
        fournisseur: true,
        aliasFournisseur: true,
        referenceCanonique: true,
      },
    });
    const catalogue: ArticleMinimal[] = [
      ...articles.map((a) => ({
        id: a.id,
        reference: a.reference,
        referenceFournisseur: a.referenceFournisseur,
        codeBarre: a.codeBarre,
        designation: a.designation,
        fournisseur: a.fournisseur,
        prixUnitaire: a.prixUnitaire,
      })),
      // Les alias sont exposés comme correspondances potentielles supplémentaires.
      ...aliases.map((al, i) => ({
        id: `alias-${i}`,
        reference: al.referenceCanonique,
        referenceFournisseur: al.aliasFournisseur,
        codeBarre: null,
        designation: `Alias ${al.fournisseur} → ${al.referenceCanonique}`,
        fournisseur: al.fournisseur,
        prixUnitaire: null,
      })),
    ];

    const resultat = await analyserDocument({
      octets,
      mime: fichier.type,
      catalogue,
    });

    // Anti-doublon : les lignes d'un bon de livraison analysé ne pourront pas
    // être réceptionnées en stock (garde-fou mémoire — voir
    // lib/document-receipt-guard.ts). Aucune écriture en base.
    if (resultat?.extraction?.type === "BON_LIVRAISON") {
      enregistrerEmpreintesDocument(resultat.extraction.lignes ?? []);
    }

    return NextResponse.json(
      {
        nomFichier: fichier.name,
        mime: fichier.type,
        taille: fichier.size,
        resultat,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (e) {
    return NextResponse.json(
      {
        error:
          e instanceof Error
            ? e.message
            : "Analyse impossible pour ce document.",
      },
      { status: 500 },
    );
  }
}
