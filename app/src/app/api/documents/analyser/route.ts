import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { optionalGerant } from "@/lib/authz";
import { ErreurMetier } from "@/lib/livraisons/db";
import {
  TAILLE_MAX_DOCUMENT,
  enregistrerDocument,
} from "@/lib/documents/stockage";
import { analyserDocument } from "@/lib/documents/moteur";
import { classifierDocument } from "@/lib/documents/classification";
import { analyserQualite, controlerExtraction } from "@/lib/documents/controle";
import { validerExtraction } from "@/lib/documents/extraction";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// L'analyse IA peut prendre plusieurs dizaines de secondes (photo, multipage)
export const maxDuration = 60;

/**
 * Analyse d'un document fournisseur (GERANT uniquement). Le document est CONSERVÉ (privé, empreinte SHA-256),
 * puis analysé ; AUCUNE écriture métier n'est faite ici : le résultat n'est qu'une proposition à relire et confirmer.
 */
export async function POST(req: Request) {
  const session = await optionalGerant();
  if (!session)
    return NextResponse.json(
      { error: "Accès réservé au gérant." },
      { status: 403 },
    );
  try {
    const form = await req.formData();
    const fichier = form.get("file");
    if (!(fichier instanceof File))
      return NextResponse.json(
        { error: "Aucun fichier reçu." },
        { status: 400 },
      );
    if (fichier.size > TAILLE_MAX_DOCUMENT) {
      return NextResponse.json(
        {
          error: `Fichier trop volumineux (${Math.round(TAILLE_MAX_DOCUMENT / 1048576)} Mo maximum).`,
        },
        { status: 413 },
      );
    }
    const octets = Buffer.from(await fichier.arrayBuffer());
    const doc = await enregistrerDocument(prisma, {
      octets,
      nomFichier: fichier.name,
      mimeDeclare: fichier.type,
      type: "INCONNU",
      utilisateur: session.username,
    });

    const existant = await prisma.documentFournisseur.findUniqueOrThrow({
      where: { id: doc.documentId },
      select: {
        id: true,
        type: true,
        moteur: true,
        extraction: true,
        classification: true,
        nomFichier: true,
        mime: true,
        bons: { select: { id: true, numero: true, statut: true } },
        factures: { select: { id: true, numeroFacture: true } },
        avoirs: { select: { id: true, numero: true } },
      },
    });
    const liens = {
      bons: existant.bons,
      factures: existant.factures,
      avoirs: existant.avoirs,
    };
    const dejaUtilise =
      existant.bons.length + existant.factures.length + existant.avoirs.length >
      0;

    // Catalogue des références pour les correspondances du contrôle déterministe
    // (relecture seule — aucune écriture ; borné en volume par le catalogue existant).
    const catalogue = await prisma.article.findMany({
      select: {
        id: true,
        reference: true,
        designation: true,
        codeBarre: true,
        referenceFournisseur: true,
        fournisseur: true,
      },
    });

    // Document déjà analysé par un moteur réel : on rejoue le résultat enregistré (pas de nouvel appel IA).
    // Un document resté en MANUEL (IA absente ou en échec) peut être réanalysé après activation de l'IA.
    if (doc.doublon && existant.moteur && existant.moteur !== "MANUEL") {
      // Les anciennes extractions bénéficient des contrôles actuels : re-validation
      // (placeholders, bornes) + contrôle déterministe recalculé — sans réappel IA.
      let extractionRevue = existant.extraction;
      let controle = null;
      if (existant.extraction) {
        try {
          const revue = validerExtraction(existant.extraction);
          const qualite = await analyserQualite(octets, existant.mime);
          controle = controlerExtraction(revue, { qualite, catalogue });
          for (const a of controle.avertissements)
            if (a && !revue.avertissements.includes(a))
              revue.avertissements.push(a);
          revue.avertissements = revue.avertissements.slice(0, 40);
          extractionRevue = revue;
        } catch {
          /* extraction historique non re-validable : renvoyée telle quelle */
        }
      }
      return NextResponse.json({
        documentId: existant.id,
        doublon: true,
        dejaUtilise,
        liens,
        moteur: existant.moteur,
        extraction: extractionRevue,
        classification: existant.classification,
        controle,
        message: dejaUtilise ? "Ce document a déjà été importé." : null,
      });
    }

    const res = await analyserDocument({ octets, mime: doc.mime, catalogue });
    const classification =
      res.classification ??
      (res.extraction
        ? classifierDocument({
            texte: res.extraction.texteEnTete ?? "",
            totalHT: res.extraction.totalHT,
          })
        : null);
    await prisma.documentFournisseur.update({
      where: { id: doc.documentId },
      data: {
        moteur: res.moteur,
        type: res.extraction?.type ?? classification?.type ?? "INCONNU",
        extraction: res.extraction
          ? JSON.parse(JSON.stringify(res.extraction))
          : undefined,
        classification: classification
          ? JSON.parse(JSON.stringify(classification))
          : undefined,
      },
    });
    return NextResponse.json({
      documentId: doc.documentId,
      doublon: doc.doublon,
      dejaUtilise,
      liens,
      moteur: res.moteur,
      modele: res.modele ?? null,
      extraction: res.extraction,
      classification,
      controle: res.controle ?? null,
      message: res.message,
    });
  } catch (e) {
    if (e instanceof ErreurMetier)
      return NextResponse.json(
        { error: e.message, code: e.code },
        { status: 400 },
      );
    console.error("Erreur analyse document:", e);
    return NextResponse.json(
      { error: "Erreur serveur pendant l'analyse." },
      { status: 500 },
    );
  }
}
