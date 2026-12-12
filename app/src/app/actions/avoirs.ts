"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireGerant } from "@/lib/authz";
import { ErreurMetier } from "@/lib/livraisons/db";
import { logAudit } from "@/lib/audit";
import {
  Decimal,
  arrondiMontant,
  cleFournisseur,
} from "@/lib/livraisons/normalisation";
import {
  CATEGORIES_AVOIR,
  proposerCategorieAvoir,
  type CategorieAvoir,
} from "@/lib/avoirs/regles";
import {
  changerCategorieAvoir,
  contesterAvoir,
  declarerAvoirAttendu,
  enregistrerAvoir,
  enregistrerRetourFournisseur,
  imputerAvoir,
  validerAvoir,
  type CibleImputation,
} from "@/lib/avoirs/service";

const erreur = (e: unknown) => ({
  success: false as const,
  error:
    e instanceof ErreurMetier
      ? e.message
      : (e as Error)?.message || "Erreur serveur",
});
const rafraichir = () =>
  [
    "/avoirs",
    "/livraisons",
    "/rapprochement",
    "/fournisseurs",
    "/catalogue",
    "/mouvements",
  ].forEach((p) => revalidatePath(p));

export type AvoirForm = {
  fournisseur: string;
  numero: string;
  dateAvoir?: string | null;
  categorie?: CategorieAvoir | null;
  motif?: string | null;
  totalHT?: string | number | null;
  totalTVA?: string | number | null;
  totalTTC?: string | number | null;
  lignes: {
    reference?: string;
    designation?: string;
    quantite?: number | null;
    montantHT: string | number;
    tva?: string | number | null;
    ligneFactureId?: string | null;
    retourId?: string | null;
  }[];
  numeroFactureOrigine?: string | null;
  numeroBonLivraison?: string | null;
  documentId?: string | null;
  confiance?: number | null;
  avoirAttenduId?: string | null;
  retourIds?: string[];
};

export async function suggererCategorie(motif: string) {
  await requireGerant();
  return proposerCategorieAvoir(motif);
}

export async function enregistrerAvoirAction(f: AvoirForm) {
  try {
    const s = await requireGerant();
    const r = await enregistrerAvoir(
      prisma,
      { ...f, dateAvoir: f.dateAvoir ? new Date(f.dateAvoir) : null },
      s.username,
    );
    rafraichir();
    return {
      success: !r.doublon,
      ...r,
      error: r.doublon
        ? "Cet avoir existe déjà (même fournisseur et même numéro) : aucun doublon créé."
        : undefined,
    };
  } catch (e) {
    return erreur(e);
  }
}

export async function validerAvoirAction(id: string) {
  try {
    const s = await requireGerant();
    const r = await validerAvoir(prisma, id, s.username);
    rafraichir();
    return { success: true as const, ...r };
  } catch (e) {
    return erreur(e);
  }
}

export async function changerCategorieAction(
  id: string,
  categorie: CategorieAvoir,
) {
  try {
    const s = await requireGerant();
    await changerCategorieAvoir(prisma, id, categorie, s.username);
    rafraichir();
    return { success: true as const };
  } catch (e) {
    return erreur(e);
  }
}

export async function contesterAvoirAction(id: string, motif: string) {
  try {
    const s = await requireGerant();
    await contesterAvoir(prisma, id, motif, s.username);
    rafraichir();
    return { success: true as const };
  } catch (e) {
    return erreur(e);
  }
}

export async function imputerAvoirAction(
  id: string,
  cible: CibleImputation,
  montant: string,
) {
  try {
    const s = await requireGerant();
    const r = await imputerAvoir(prisma, id, cible, montant, s.username);
    await logAudit(
      "MODIFICATION",
      "AVOIR",
      `Avoir ${id} : ${montant} € HT imputés (statut ${r.statut}).`,
    );
    rafraichir();
    return {
      success: true as const,
      statut: r.statut,
      reste: r.reste.toString(),
    };
  } catch (e) {
    return erreur(e);
  }
}

export async function declarerAvoirAttenduAction(p: {
  fournisseur: string;
  montantAttendu: string;
  motif?: string;
  categorie?: CategorieAvoir;
  factureOrigineId?: string | null;
}) {
  try {
    const s = await requireGerant();
    const r = await declarerAvoirAttendu(prisma, p, s.username);
    rafraichir();
    return { success: true as const, id: r.id };
  } catch (e) {
    return erreur(e);
  }
}

/** Retour PHYSIQUE au fournisseur (sortie de stock) : action distincte, jamais déclenchée par un avoir. */
export async function enregistrerRetourAction(p: {
  fournisseur: string;
  articleId: string;
  quantite: number;
  motif?: string;
  cleIdempotence: string;
}) {
  try {
    const s = await requireGerant();
    const r = await enregistrerRetourFournisseur(prisma, p, s.username);
    if (!r.dejaEnregistre)
      await logAudit(
        "CREATION",
        "RETOUR_FOURNISSEUR",
        `Retour fournisseur ${p.fournisseur} : ${p.quantite} unité(s) (sortie de stock).`,
      );
    rafraichir();
    return { success: true as const, ...r };
  } catch (e) {
    return erreur(e);
  }
}

export type AvoirResume = {
  id: string;
  fournisseur: string;
  numero: string;
  date: string;
  categorie: string;
  statut: string;
  totalHT: string;
  montantAttendu: string | null;
  impute: string;
  restant: string;
  motif: string | null;
  factureOrigine: { id: string; numero: string | null } | null;
  numeroFactureOrigine: string | null;
  documentId: string | null;
  nbRetours: number;
  retourPhysiqueAConfirmer: boolean;
  historique: unknown[];
};

export async function listerAvoirs(
  f: { statut?: string; fournisseur?: string; q?: string } = {},
): Promise<AvoirResume[]> {
  await requireGerant();
  const where: Record<string, unknown> = {};
  if (f.statut && f.statut !== "TOUS") where.statut = f.statut;
  if (f.fournisseur?.trim())
    where.fournisseurCle = { contains: cleFournisseur(f.fournisseur) };
  if (f.q?.trim())
    where.OR = [
      { numero: { contains: f.q.trim(), mode: "insensitive" } },
      { motif: { contains: f.q.trim(), mode: "insensitive" } },
      { fournisseur: { contains: f.q.trim(), mode: "insensitive" } },
    ];
  const avoirs = await prisma.avoirFournisseur.findMany({
    where,
    orderBy: { dateAvoir: "desc" },
    take: 300,
    include: {
      imputations: { select: { montant: true } },
      retours: { select: { id: true } },
      factureOrigine: { select: { id: true, numeroFacture: true } },
    },
  });
  return avoirs.map((a) => {
    const impute = a.imputations.reduce(
      (s, i) => s.plus(i.montant),
      new Decimal(0),
    );
    return {
      id: a.id,
      fournisseur: a.fournisseur,
      numero: a.numero,
      date: a.dateAvoir.toISOString(),
      categorie: a.categorie,
      statut: a.statut,
      totalHT: a.totalHT.toString(),
      montantAttendu: a.montantAttendu?.toString() ?? null,
      impute: arrondiMontant(impute).toString(),
      restant: arrondiMontant(a.totalHT.minus(impute)).toString(),
      motif: a.motif,
      factureOrigine: a.factureOrigine
        ? { id: a.factureOrigine.id, numero: a.factureOrigine.numeroFacture }
        : null,
      numeroFactureOrigine: a.numeroFactureOrigine,
      documentId: a.documentId,
      nbRetours: a.retours.length,
      retourPhysiqueAConfirmer:
        a.categorie === "RETOUR_PHYSIQUE" && a.retours.length === 0,
      historique: Array.isArray(a.historique)
        ? (a.historique as unknown[])
        : [],
    };
  });
}

/** Factures du fournisseur sur lesquelles un avoir peut être imputé (nouveau système et historique). */
export async function facturesPourImputation(fournisseur: string) {
  await requireGerant();
  const f = await prisma.factureFournisseur.findMany({
    where: { fournisseur: { equals: fournisseur.trim(), mode: "insensitive" } },
    orderBy: { dateFacture: "desc" },
    take: 50,
    include: {
      lignes: {
        select: {
          id: true,
          reference: true,
          quantite: true,
          prixUnitaire: true,
          alerteHausse: true,
        },
      },
    },
  });
  return f.map((x) => ({
    id: x.id,
    numero: x.numeroFacture,
    date: x.dateFacture.toISOString(),
    lignes: x.lignes,
  }));
}

export async function retoursSansAvoir() {
  await requireGerant();
  const r = await prisma.retourFournisseur.findMany({
    where: { avoirId: null, statut: "ENREGISTRE" },
    orderBy: { dateRetour: "desc" },
    take: 100,
    include: { article: { select: { reference: true, designation: true } } },
  });
  return r.map((x) => ({
    id: x.id,
    fournisseur: x.fournisseur,
    quantite: x.quantite,
    motif: x.motif,
    date: x.dateRetour.toISOString(),
    article: x.article,
  }));
}

export async function categoriesAvoir() {
  await requireGerant();
  return CATEGORIES_AVOIR;
}
