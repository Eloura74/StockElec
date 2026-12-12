"use server";

import prisma from "@/lib/prisma";
import { requireGerant } from "@/lib/authz";
import { coutChantier, coutMoyenArticle } from "@/lib/livraisons/couts";

export async function getAchatsParChantier() {
  await requireGerant();
  try {
    const lignes = await prisma.ligneFactureFournisseur.findMany({
      where: {
        chantier: {
          not: null,
          notIn: ["", "STOCK", "Stock", "stock"],
        },
      },
      include: {
        facture: true,
      },
    });

    const stats: Record<
      string,
      {
        totalAchats: number;
        fournisseurs: Set<string>;
        lignes: any[];
        datePremierAchat: Date | null;
        dateDernierAchat: Date | null;
      }
    > = {};

    lignes.forEach((l) => {
      const c = l.chantier!.trim();
      if (!c) return;

      if (!stats[c]) {
        stats[c] = {
          totalAchats: 0,
          fournisseurs: new Set(),
          lignes: [],
          datePremierAchat: null,
          dateDernierAchat: null,
        };
      }

      let coutLigne = l.quantite * l.prixUnitaire;
      const fTotal = l.facture?.totalHT || 0;

      // Sécurité anti-anomalie : si une ligne dépasse le total HT de sa facture (tarif /1000 ou /100)
      if (fTotal > 0 && coutLigne > fTotal * 1.05) {
        if (coutLigne / 1000 <= fTotal * 1.1) {
          coutLigne = coutLigne / 1000;
        } else if (coutLigne / 100 <= fTotal * 1.1) {
          coutLigne = coutLigne / 100;
        } else {
          coutLigne = Math.min(coutLigne, fTotal);
        }
      }

      stats[c].totalAchats += coutLigne;

      const dateFacture = l.facture?.dateFacture;
      if (dateFacture) {
        if (
          !stats[c].datePremierAchat ||
          dateFacture < stats[c].datePremierAchat
        ) {
          stats[c].datePremierAchat = dateFacture;
        }
        if (
          !stats[c].dateDernierAchat ||
          dateFacture > stats[c].dateDernierAchat
        ) {
          stats[c].dateDernierAchat = dateFacture;
        }
      }

      if (l.facture?.fournisseur) {
        stats[c].fournisseurs.add(l.facture.fournisseur);
      }
      stats[c].lignes.push({
        reference: l.reference,
        designation: l.designation,
        quantite: l.quantite,
        prixUnitaire: l.prixUnitaire,
        total: coutLigne,
        fournisseur: l.facture?.fournisseur || "Inconnu",
        date: dateFacture,
      });
    });

    return Object.entries(stats)
      .map(([nom, data]) => ({
        nom,
        totalAchats: data.totalAchats,
        fournisseurs: Array.from(data.fournisseurs),
        nbLignes: data.lignes.length,
        datePremierAchat: data.datePremierAchat,
        dateDernierAchat: data.dateDernierAchat,
        lignes: data.lignes.sort(
          (a, b) => (b.date?.getTime() || 0) - (a.date?.getTime() || 0),
        ),
      }))
      .sort((a, b) => b.totalAchats - a.totalAchats);
  } catch (error) {
    console.error("Erreur getAchatsParChantier:", error);
    return [];
  }
}

export type CoutMaterielChantier = {
  chantierId: string;
  nom: string;
  confirme: string;
  estime: string;
  quantiteSansValorisation: number;
  quantiteSortie: number;
};

/**
 * Coût du matériel sorti du stock vers chaque chantier (Départs - Retours), valorisé au coût moyen pondéré des
 * réceptions validées (voir src/lib/livraisons/couts.ts). Montants confirmés et estimés séparés ; une quantité sans
 * aucun prix n'est jamais valorisée à 0 €. Les mouvements historiques sans réception documentée restent "non valorisés".
 */
export async function getCoutMaterielChantiers(): Promise<CoutMaterielChantier[]> {
  await requireGerant();
  const agg = await prisma.mouvement.groupBy({
    by: ["chantierId", "articleId", "type"],
    where: { chantierId: { not: null }, type: { in: ["Depart", "Retour"] } },
    _sum: { quantite: true },
  });
  const net = new Map<string, Map<string, number>>();
  for (const a of agg) {
    if (!a.chantierId) continue;
    const m = net.get(a.chantierId) ?? new Map<string, number>();
    const q = a._sum.quantite ?? 0;
    m.set(a.articleId, (m.get(a.articleId) ?? 0) + (a.type === "Depart" ? q : -q));
    net.set(a.chantierId, m);
  }
  const articleIds = Array.from(new Set(Array.from(net.values()).flatMap((m) => Array.from(m.keys()))));
  const receptions = articleIds.length
    ? await prisma.ligneLivraison.findMany({
        where: { articleId: { in: articleIds }, bon: { statut: "VALIDE", dejaComptabilise: false } },
        select: { articleId: true, quantiteRecue: true, prixFacture: true, prixUnitaire: true },
      })
    : [];
  const couts = new Map<string, ReturnType<typeof coutMoyenArticle>>();
  for (const id of articleIds) {
    couts.set(id, coutMoyenArticle(receptions.filter((r) => r.articleId === id).map((r) => ({ quantite: r.quantiteRecue, prixFacture: r.prixFacture, prixUnitaire: r.prixUnitaire }))));
  }
  const chantiers = await prisma.chantier.findMany({ where: { id: { in: Array.from(net.keys()) } }, select: { id: true, nom: true } });
  return chantiers
    .map((c) => {
      const lignes = Array.from(net.get(c.id)?.entries() ?? [])
        .filter(([, q]) => q > 0)
        .map(([articleId, quantite]) => ({ quantite, cout: couts.get(articleId)! }));
      const r = coutChantier(lignes);
      return {
        chantierId: c.id,
        nom: c.nom,
        confirme: r.confirme.toString(),
        estime: r.estime.toString(),
        quantiteSansValorisation: r.quantiteSansValorisation,
        quantiteSortie: lignes.reduce((s, l) => s + l.quantite, 0),
      };
    })
    .filter((c) => c.quantiteSortie > 0)
    .sort((a, b) => Number(b.confirme) + Number(b.estime) - (Number(a.confirme) + Number(a.estime)));
}
