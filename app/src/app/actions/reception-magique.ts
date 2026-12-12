"use server";

import prisma from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { lignesCorrespondentADocumentAnalyse } from "@/lib/document-receipt-guard";
import { revalidatePath } from "next/cache";

export type ReceptionItem = {
  reference: string;
  designation: string;
  quantite: number;
};

export async function verifierReferencesConnues(
  references: string[],
): Promise<string[]> {
  const cleanRefs = Array.from(
    new Set(references.map((r) => r.trim()).filter(Boolean)),
  );
  if (cleanRefs.length === 0) return [];
  const matches = await prisma.article.findMany({
    where: {
      OR: [
        { reference: { in: cleanRefs } },
        { referenceFournisseur: { in: cleanRefs } },
      ],
    },
    select: {
      reference: true,
      referenceFournisseur: true,
    },
  });
  const result = new Set<string>();
  for (const m of matches) {
    if (m.reference) result.add(m.reference);
    if (m.referenceFournisseur) result.add(m.referenceFournisseur);
  }
  return Array.from(result);
}

export async function validerReceptionMagique(
  items: ReceptionItem[],
  options?: { sourceDocument?: boolean },
) {
  try {
    const session = await getSession();
    if (!session || session.role !== "GERANT") {
      throw new Error("Non autorisé");
    }

    // Garde anti-double-comptabilisation : les lignes issues d'un bon de livraison
    // analysé ne peuvent PAS entrer en stock tant qu'aucun rapprochement fiable
    // BL ↔ facture n'existe dans le schéma original (risque de double entrée du
    // même matériel : réception BL + import de la facture mensuelle correspondante).
    // Le parcours Excel/CSV historique est inchangé. Frontière serveur : le flag
    // client ET les empreintes des lignes extraites d'un document (registre
    // mémoire lib/document-receipt-guard.ts) bloquent l'entrée en stock.
    if (options?.sourceDocument || lignesCorrespondentADocumentAnalyse(items)) {
      return {
        success: false,
        blocked: true,
        error:
          "Entrée en stock bloquée pour les lignes extraites d'un document : sans rapprochement BL ↔ facture, elles risqueraient d'être comptabilisées deux fois. Saisissez les lignes réellement reçues manuellement.",
      };
    }

    const report = {
      succes: 0,
      inconnus: [] as ReceptionItem[],
    };

    await prisma.$transaction(async (tx) => {
      for (const item of items) {
        if (!item.reference || item.quantite <= 0) continue;

        // Chercher l'article par référence stricte
        const article = await tx.article.findFirst({
          where: {
            reference: item.reference,
          },
        });

        if (article) {
          await tx.mouvement.create({
            data: {
              type: "Achat",
              quantite: item.quantite,
              articleId: article.id,
              utilisateur: session.username,
              observation: "Import Magique Fournisseur",
            },
          });
          report.succes++;
        } else {
          report.inconnus.push(item);
        }
      }
    });

    revalidatePath("/mon-stock");
    revalidatePath("/mouvements");

    return { success: true, report };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}
