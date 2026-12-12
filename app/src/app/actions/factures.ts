"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { parseDateFlexible } from "@/lib/date-parser";
import { requireGerant } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import {
  cleReference,
  construireIndexCatalogue,
  indexerArticleDansCatalogue,
  trouverArticleCatalogue,
} from "@/lib/article-matching";
import { parseNombre } from "@/lib/import-articles";
import { Prisma } from "@prisma/client";
import {
  cleFournisseur,
  cleNumeroDocument,
} from "@/lib/livraisons/normalisation";
import { confirmerReceptionFacture } from "@/lib/livraisons/facturation";

export interface SaveFactureOptions {
  entreprise?: string;
  totalHT?: number | null;
  totalTVA?: number | null;
  totalTTC?: number | null;
  dateEcheance?: string | Date | null;
  modePaiement?: string | null;
  dateFacture?: string | Date | null;
  /**
   * V2 : une facture est une preuve FINANCIÈRE. Par défaut ("AUCUN") elle n'ajoute AUCUN stock : l'entrée physique
   * est portée par un bon de livraison, avec lequel la facture est rapprochée ensuite.
   * "RECEPTION_CONFIRMEE" : le gérant confirme que le matériel de cette facture (lignes STOCK) a été reçu physiquement
   * et qu'aucun bon de livraison ne l'a déjà enregistré : la réception manquante est créée de façon traçable.
   */
  modeStock?: "AUCUN" | "RECEPTION_CONFIRMEE";
  /** @deprecated ignoré depuis la V2 (l'ancienne synchronisation automatique du stock est supprimée). */
  syncStock?: boolean;
}

export async function saveFactureAndCheckPrices(
  fournisseur: string,
  numeroFacture: string,
  lignes: any[],
  options: SaveFactureOptions = {},
) {
  try {
    const session = await requireGerant();

    const dateFactureParsed =
      parseDateFlexible(options.dateFacture) || new Date();

    const dateEcheanceParsed = parseDateFlexible(options.dateEcheance);
    const modeStock =
      options.modeStock === "RECEPTION_CONFIRMEE"
        ? "RECEPTION_CONFIRMEE"
        : "AUCUN";

    // Vérification anti-doublon de facture
    if (numeroFacture && numeroFacture.trim()) {
      const existing = await prisma.factureFournisseur.findFirst({
        where: {
          fournisseur: { equals: fournisseur.trim(), mode: "insensitive" },
          numeroFacture: { equals: numeroFacture.trim(), mode: "insensitive" },
        },
      });
      if (existing) {
        return {
          success: false,
          error: `La facture ${numeroFacture} du fournisseur ${fournisseur} existe déjà dans le système. Aucun doublon créé.`,
        };
      }
    }

    // 1. Sauvegarde de l'en-tête de facture (clés normalisées + contrainte d'unicité en base : anti-doublon atomique)
    let facture;
    try {
      facture = await prisma.factureFournisseur.create({
        data: {
          entreprise: options.entreprise || "CedricElec",
          fournisseur,
          numeroFacture,
          dateFacture: dateFactureParsed,
          totalHT: options.totalHT || null,
          totalTVA: options.totalTVA || null,
          totalTTC: options.totalTTC || null,
          dateEcheance: dateEcheanceParsed,
          modePaiement: options.modePaiement || null,
          statutStock: "SANS_STOCK",
          fournisseurCle:
            numeroFacture && numeroFacture.trim()
              ? cleFournisseur(fournisseur)
              : null,
          numeroCle:
            numeroFacture && numeroFacture.trim()
              ? cleNumeroDocument(numeroFacture)
              : null,
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      ) {
        return {
          success: false,
          error: `La facture ${numeroFacture} du fournisseur ${fournisseur} existe déjà dans le système. Aucun doublon créé.`,
        };
      }
      throw e;
    }

    // 2. Pré-chargement du catalogue complet, des alias et de l'historique (zéro doublon)
    const [tousArticles, tousAliases, historicalPrices] = await Promise.all([
      prisma.article.findMany({
        select: {
          id: true,
          reference: true,
          designation: true,
          codeBarre: true,
          fournisseur: true,
          referenceFournisseur: true,
          prixUnitaire: true,
        },
      }),
      prisma.referenceAlias.findMany(),
      prisma.ligneFactureFournisseur.findMany({
        where: {
          factureId: { not: facture.id },
          prixUnitaire: { gt: 0 },
        },
        include: {
          facture: true,
        },
      }),
    ]);

    const indexCatalogue = construireIndexCatalogue(tousArticles, tousAliases);

    // Indexation de l'historique par référence exacte ET par clé normalisée
    const historyByKey = new Map<string, any[]>();
    for (const hp of historicalPrices) {
      const k = cleReference(hp.reference);
      if (!k) continue;
      if (!historyByKey.has(k)) {
        historyByKey.set(k, []);
      }
      historyByKey.get(k)!.push(hp);
    }

    const resultLignes = [];
    const lignesAReceptionner: { ligneFactureId: string }[] = [];

    for (const ligne of lignes) {
      const rawRef = String(
        ligne.originalReference || ligne.reference || "",
      ).trim();
      const refSaisie = String(ligne.reference || rawRef || "").trim();

      // Recherche universelle dans le Catalogue (Alias, Réf exacte, Réf normalisée, EAN, Réf fournisseur)
      const rapprochement = trouverArticleCatalogue(indexCatalogue, {
        reference: refSaisie,
        referenceFournisseur: rawRef || refSaisie,
        codeBarre: ligne.codeBarre ? String(ligne.codeBarre) : null,
        fournisseur,
      });
      const articleCatalogue = rapprochement.article;

      const referenceToUse = articleCatalogue
        ? articleCatalogue.reference
        : rapprochement.referenceCanonique || refSaisie || `REF-${Date.now()}`;

      const qte = parseInt(String(ligne.quantite), 10) || 1;
      let pu = Math.max(0, parseNombre(ligne.prixUnitaire) ?? 0);

      // Protection anti-anomalie tarif /1000m ou /100 (câbles, visserie, etc.)
      const totalHTFacture = options.totalHT || 0;
      if (totalHTFacture > 0 && qte * pu > totalHTFacture * 1.05) {
        if (qte * (pu / 1000) <= totalHTFacture * 1.1) {
          pu = Math.round((pu / 1000) * 10000) / 10000;
        } else if (qte * (pu / 100) <= totalHTFacture * 1.1) {
          pu = Math.round((pu / 100) * 10000) / 10000;
        }
      }

      // Historique de factures pour cette référence (canonique ou brute fournisseur)
      const cleCanon = cleReference(referenceToUse);
      const cleBrute = cleReference(rawRef);
      const historySet = new Map<string, any>();
      for (const item of historyByKey.get(cleCanon) || []) {
        historySet.set(item.id, item);
      }
      if (cleBrute && cleBrute !== cleCanon) {
        for (const item of historyByKey.get(cleBrute) || []) {
          historySet.set(item.id, item);
        }
      }
      const history = Array.from(historySet.values());

      let previousPriceLigne = null;
      if (history.length > 0) {
        // On trie l'historique par date décroissante pour obtenir le prix le plus récent
        const sortedHistory = [...history].sort(
          (a, b) =>
            b.facture.dateFacture.getTime() - a.facture.dateFacture.getTime(),
        );
        previousPriceLigne = sortedHistory[0];
      }

      // Fallback sur le prix unitaire du Catalogue si aucune facture précédente n'existe !
      const prixCatalogue =
        articleCatalogue && Number(articleCatalogue.prixUnitaire) > 0
          ? Number(articleCatalogue.prixUnitaire)
          : null;

      const prixPrecedent = previousPriceLigne
        ? previousPriceLigne.prixUnitaire
        : prixCatalogue;

      const dateFacturePrecedente = previousPriceLigne
        ? previousPriceLigne.facture.dateFacture
        : null;
      const numeroFacturePrecedente = previousPriceLigne
        ? previousPriceLigne.facture.numeroFacture
        : prixCatalogue !== null
          ? "CATALOGUE"
          : null;
      const fournisseurPrecedent = previousPriceLigne
        ? previousPriceLigne.facture.fournisseur
        : prixCatalogue !== null
          ? articleCatalogue?.fournisseur
            ? `Catalogue ${articleCatalogue.fournisseur}`
            : "Catalogue"
          : null;

      const alerteHausse =
        pu > 0 &&
        prixPrecedent !== null &&
        Number(prixPrecedent) > 0 &&
        pu > Number(prixPrecedent) + 0.0001;

      let alerteBaisse = false;
      if (pu > 0 && prixPrecedent !== null && Number(prixPrecedent) > 0) {
        if (pu < Number(prixPrecedent) - 0.0001) {
          alerteBaisse = true;
        } else if (history.length > 0) {
          const avg =
            history.reduce((acc, curr) => acc + curr.prixUnitaire, 0) /
            history.length;
          if (pu < avg * 0.95) {
            alerteBaisse = true;
          }
        }
      }

      // Synchronisation Catalogue & Alias (anti-doublon)
      if (articleCatalogue) {
        // Si la référence brute fournisseur diffère de la référence canonique, mémoriser l'équivalence
        if (
          rawRef &&
          cleReference(rawRef) !== cleReference(articleCatalogue.reference)
        ) {
          await prisma.referenceAlias
            .upsert({
              where: {
                fournisseur_aliasFournisseur: {
                  fournisseur,
                  aliasFournisseur: rawRef,
                },
              },
              update: { referenceCanonique: articleCatalogue.reference },
              create: {
                fournisseur,
                aliasFournisseur: rawRef,
                referenceCanonique: articleCatalogue.reference,
              },
            })
            .catch(() => {});
        }

        // Enrichir l'article existant s'il lui manque sa référence fournisseur ou son prix unitaire
        const champsEnrichis: Record<string, any> = {};
        if (!articleCatalogue.referenceFournisseur && rawRef) {
          champsEnrichis.referenceFournisseur = rawRef;
          articleCatalogue.referenceFournisseur = rawRef;
        }
        if (!articleCatalogue.fournisseur && fournisseur) {
          champsEnrichis.fournisseur = fournisseur;
          articleCatalogue.fournisseur = fournisseur;
        }
        if (
          (Number(articleCatalogue.prixUnitaire) === 0 ||
            !articleCatalogue.prixUnitaire) &&
          pu > 0
        ) {
          champsEnrichis.prixUnitaire = pu;
          articleCatalogue.prixUnitaire = pu;
        }
        if (Object.keys(champsEnrichis).length > 0) {
          await prisma.article.update({
            where: { id: articleCatalogue.id },
            data: champsEnrichis,
          });
          indexerArticleDansCatalogue(indexCatalogue, articleCatalogue);
        }
      }
      // V2 : plus de création d'article ni d'entrée de stock à l'import d'une facture.
      // Les articles inconnus sont créés à la réception (bon de livraison ou réception confirmée).

      const diffUnitaire =
        alerteHausse && prixPrecedent ? pu - Number(prixPrecedent) : 0;
      const montantEstimeAvoir = diffUnitaire * qte;

      const savedLigne = await prisma.ligneFactureFournisseur.create({
        data: {
          factureId: facture.id,
          reference: referenceToUse,
          designation:
            ligne.designation ||
            articleCatalogue?.designation ||
            referenceToUse,
          quantite: qte,
          prixUnitaire: pu,
          prixUnitairePrecedent: prixPrecedent,
          fournisseurPrecedent: fournisseurPrecedent,
          dateFacturePrecedente: dateFacturePrecedente,
          numeroFacturePrecedente: numeroFacturePrecedente,
          alerteHausse: alerteHausse,
          alerteBaisse: alerteBaisse,
          chantier: ligne.chantier || "STOCK",
          statutAvoir: alerteHausse ? "A_RECLAMER" : null,
          montantAvoir: alerteHausse ? montantEstimeAvoir : null,
        },
      });

      // Lignes affectées au STOCK : candidates à une réception confirmée (jamais de mouvement ici)
      const affectation = String(ligne.chantier || "STOCK")
        .trim()
        .toUpperCase();
      if (affectation === "STOCK" && qte > 0) {
        lignesAReceptionner.push({ ligneFactureId: savedLigne.id });
      }

      resultLignes.push(savedLigne);
    }

    let reception: {
      dejaConfirmee: boolean;
      bonId: string | null;
      mouvementsCrees: number;
    } | null = null;
    let erreurReception: string | null = null;
    if (modeStock === "RECEPTION_CONFIRMEE" && lignesAReceptionner.length > 0) {
      try {
        reception = await confirmerReceptionFacture(
          prisma,
          facture.id,
          lignesAReceptionner,
          { destination: "DEPOT" },
          session.username || "Admin",
        );
      } catch (e: any) {
        // La facture est enregistrée ; la réception peut être confirmée ensuite (opération idempotente)
        erreurReception = e?.message || "Réception non confirmée";
      }
    }

    revalidatePath("/livraisons");
    revalidatePath("/rapprochement");
    revalidatePath("/fournisseurs");
    revalidatePath("/catalogue");
    revalidatePath("/mouvements");
    revalidatePath("/reassort");
    revalidatePath("/depart-matin");

    return {
      success: true,
      facture,
      lignes: resultLignes,
      reception,
      erreurReception,
    };
  } catch (error: any) {
    console.error("Erreur lors de la sauvegarde de la facture:", error);
    return { success: false, error: error?.message || "Erreur serveur" };
  }
}

export async function updateStatutAvoir(
  ligneId: string,
  statutAvoir: string,
  numeroAvoir?: string | null,
  montantAvoir?: number | null,
) {
  try {
    const session = await requireGerant();

    const dataToUpdate: any = { statutAvoir };
    if (numeroAvoir !== undefined) dataToUpdate.numeroAvoir = numeroAvoir;
    if (montantAvoir !== undefined) dataToUpdate.montantAvoir = montantAvoir;

    const updated = await prisma.ligneFactureFournisseur.update({
      where: { id: ligneId },
      data: dataToUpdate,
    });

    revalidatePath("/fournisseurs");
    return { success: true, ligne: updated };
  } catch (error: any) {
    console.error("Erreur mise à jour statut avoir:", error);
    return { success: false, error: error?.message || "Erreur serveur" };
  }
}

export async function getFactures() {
  try {
    await requireGerant();
    return await prisma.factureFournisseur.findMany({
      include: {
        lignes: true,
      },
      orderBy: {
        dateFacture: "desc",
      },
    });
  } catch (error) {
    console.error("Erreur lors de la récupération des factures:", error);
    return [];
  }
}

export async function getPriceHistory(reference: string) {
  try {
    await requireGerant();
    return await prisma.ligneFactureFournisseur.findMany({
      where: {
        reference,
        prixUnitaire: { gt: 0 }, // Ignorer les avoirs et gratuités
      },
      include: {
        facture: true,
      },
      orderBy: {
        facture: {
          dateFacture: "asc",
        },
      },
    });
  } catch (error) {
    console.error(
      "Erreur lors de la récupération de l'historique de prix:",
      error,
    );
    return [];
  }
}

export async function getMultiReferencesPrices(references: string[]) {
  try {
    await requireGerant();
    const refs = Array.from(new Set(references));
    const results: Record<
      string,
      { prix: number; fournisseur: string; date: Date }
    > = {};

    // Find best price for each reference
    for (const ref of refs) {
      const best = await prisma.ligneFactureFournisseur.findFirst({
        where: { reference: ref },
        orderBy: { prixUnitaire: "asc" },
        include: { facture: true },
      });
      if (best) {
        results[ref] = {
          prix: best.prixUnitaire,
          fournisseur: best.facture.fournisseur,
          date: best.facture.dateFacture,
        };
      }
    }
    return results;
  } catch (error) {
    console.error("Erreur getMultiReferencesPrices:", error);
    return {};
  }
}

export async function deleteFacture(factureId: string) {
  try {
    const session = await requireGerant();

    const facture = await prisma.factureFournisseur.findUnique({
      where: { id: factureId },
    });
    if (!facture) return { success: false, error: "Facture introuvable." };

    const [rapprochements, imputations] = await Promise.all([
      prisma.rapprochementLivraisonFacture.count({
        where: { ligneFacture: { factureId }, statut: { not: "ANNULE" } },
      }),
      prisma.imputationAvoir.count({ where: { factureId } }),
    ]);
    if (rapprochements > 0 || imputations > 0) {
      return {
        success: false,
        error:
          "Cette facture est rapprochée de livraisons ou régularisée par des avoirs : annuler d'abord ces rapprochements (aucune suppression destructrice).",
      };
    }

    // Supprimer les mouvements de stock Dépôt générés automatiquement par cette facture
    await prisma.mouvement.deleteMany({
      where: {
        observation: {
          contains: `(#FACTURE:${factureId})`,
        },
      },
    });

    await prisma.factureFournisseur.delete({
      where: { id: factureId },
    });

    await logAudit(
      "SUPPRESSION",
      "FACTURE",
      `La facture ${facture.fournisseur} n°${facture.numeroFacture || "?"} a été supprimée.`,
    );

    revalidatePath("/fournisseurs");
    revalidatePath("/catalogue");
    revalidatePath("/mouvements");
    revalidatePath("/reassort");
    revalidatePath("/depart-matin");
    return { success: true };
  } catch (error: any) {
    console.error("Erreur suppression facture:", error);
    return {
      success: false,
      error: error?.message || "Impossible de supprimer la facture",
    };
  }
}
