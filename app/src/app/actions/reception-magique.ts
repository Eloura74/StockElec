"use server";

import prisma from "@/lib/prisma";
import { requireGerant } from "@/lib/authz";
import { revalidatePath } from "next/cache";
import { createHash } from "node:crypto";
import {
  construireIndexCatalogue,
  trouverArticleCatalogue,
} from "@/lib/article-matching";
import {
  creerBonLivraison,
  validerBonLivraison,
} from "@/lib/livraisons/reception";
import { ErreurMetier } from "@/lib/livraisons/db";

export type ReceptionItem = {
  reference: string;
  designation: string;
  quantite: number;
};

export async function verifierReferencesConnues(
  references: string[],
): Promise<string[]> {
  await requireGerant();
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

/**
 * V2 : l'import "magique" crée désormais un bon de livraison (origine RECEPTION_MAGIQUE) puis le valide, via le même service
 * transactionnel que les réceptions. Un même fichier importé deux fois le même jour est refusé (numéro déterministe),
 * ou indépendamment si le gérant fournit le numéro du bon. Les références inconnues sont signalées, jamais devinées
 * (leur création se fait depuis "Réceptions & Bons de livraison").
 */
export async function validerReceptionMagique(
  items: ReceptionItem[],
  meta: { fournisseur?: string; numero?: string } = {},
) {
  try {
    const session = await requireGerant();
    const propres = items
      .map((i) => ({
        reference: String(i.reference ?? "").trim(),
        designation: String(i.designation ?? "").trim(),
        quantite: Math.trunc(Number(i.quantite)),
      }))
      .filter(
        (i) => i.reference && Number.isFinite(i.quantite) && i.quantite > 0,
      );
    if (propres.length === 0)
      return { success: false, error: "Aucune ligne valide à importer." };
    if (propres.length > 500)
      return { success: false, error: "Trop de lignes (500 maximum)." };

    const fournisseur = (meta.fournisseur || "").trim() || "Import Magique";
    const [articles, aliases] = await Promise.all([
      prisma.article.findMany({
        select: {
          id: true,
          reference: true,
          designation: true,
          codeBarre: true,
          referenceFournisseur: true,
          fournisseur: true,
          prixUnitaire: true,
        },
      }),
      prisma.referenceAlias.findMany(),
    ]);
    const index = construireIndexCatalogue(articles, aliases);

    const report = {
      succes: 0,
      inconnus: [] as ReceptionItem[],
      bonId: null as string | null,
      numero: "",
    };
    const connus: {
      articleId: string;
      reference: string;
      designation: string;
      quantite: number;
    }[] = [];
    for (const it of propres) {
      const r = trouverArticleCatalogue(index, {
        reference: it.reference,
        referenceFournisseur: it.reference,
        fournisseur,
      });
      if (r.article)
        connus.push({
          articleId: r.article.id,
          reference: r.article.reference,
          designation: it.designation || r.article.designation,
          quantite: it.quantite,
        });
      else
        report.inconnus.push({
          reference: it.reference,
          designation: it.designation,
          quantite: it.quantite,
        });
    }
    if (connus.length === 0) return { success: true, report };

    const jour = new Date().toISOString().slice(0, 10);
    const empreinte = createHash("sha256")
      .update(
        JSON.stringify([
          fournisseur.toLowerCase(),
          jour,
          ...connus.map((c) => [c.reference, c.quantite]).sort(),
        ]),
      )
      .digest("hex")
      .slice(0, 12)
      .toUpperCase();
    const numero =
      (meta.numero || "").trim() || `RM-${jour.replace(/-/g, "")}-${empreinte}`;
    report.numero = numero;

    const c = await creerBonLivraison(
      prisma,
      {
        fournisseur,
        numero,
        origine: "RECEPTION_MAGIQUE",
        lignes: connus.map((k) => ({
          articleId: k.articleId,
          reference: k.reference,
          designation: k.designation,
          quantiteRecue: k.quantite,
        })),
      },
      session.username,
    );
    if (c.doublon) {
      return {
        success: false,
        error: `Ce bon (${numero}) a déjà été enregistré : aucune seconde réception créée.`,
      };
    }
    const v = await validerBonLivraison(prisma, c.bonId, session.username);
    report.succes = v.mouvementsCrees;
    report.bonId = c.bonId;

    revalidatePath("/livraisons");
    revalidatePath("/catalogue");
    revalidatePath("/mouvements");

    return { success: true, report };
  } catch (error: any) {
    return {
      success: false,
      error:
        error instanceof ErreurMetier
          ? error.message
          : error?.message || "Erreur serveur",
    };
  }
}
