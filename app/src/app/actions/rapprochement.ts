"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireGerant } from "@/lib/authz";
import { cleReference } from "@/lib/article-matching";
import { ErreurMetier } from "@/lib/livraisons/db";
import { Decimal, cleFournisseur, cleNumeroDocument } from "@/lib/livraisons/normalisation";
import { allocationsAutomatiques, detecterEcartsFacture, proposerRapprochements, type Allocation, type LigneLivraisonOuverte } from "@/lib/livraisons/rapprochement";
import { annulerRapprochement, appliquerRapprochements, confirmerReceptionFacture, regulariserPrixLigne, type AllocationEntree } from "@/lib/livraisons/facturation";

const erreur = (e: unknown) => ({ success: false as const, error: e instanceof ErreurMetier ? e.message : (e as Error)?.message || "Erreur serveur" });
const rafraichir = () => ["/rapprochement", "/livraisons", "/catalogue", "/mouvements", "/avoirs"].forEach((p) => revalidatePath(p));

export type FactureResume = {
  id: string;
  fournisseur: string;
  numero: string | null;
  date: string;
  totalHT: number | null;
  statutStock: string;
  nbLignes: number;
  quantiteFacturee: number;
  quantiteRapprochee: number;
};

export async function listerFacturesARapprocher(): Promise<FactureResume[]> {
  await requireGerant();
  const factures = await prisma.factureFournisseur.findMany({
    where: { statutStock: { not: "HISTORIQUE" } },
    orderBy: { dateFacture: "desc" },
    take: 200,
    include: { lignes: { select: { id: true, quantite: true } } },
  });
  const ids = factures.flatMap((f) => f.lignes.map((l) => l.id));
  const g = ids.length ? await prisma.rapprochementLivraisonFacture.groupBy({ by: ["ligneFactureId"], where: { ligneFactureId: { in: ids }, statut: { not: "ANNULE" } }, _sum: { quantite: true } }) : [];
  const m = new Map(g.map((x) => [x.ligneFactureId, x._sum.quantite ?? 0]));
  return factures.map((f) => ({
    id: f.id,
    fournisseur: f.fournisseur,
    numero: f.numeroFacture,
    date: f.dateFacture.toISOString(),
    totalHT: f.totalHT,
    statutStock: f.statutStock,
    nbLignes: f.lignes.length,
    quantiteFacturee: f.lignes.reduce((s, l) => s + l.quantite, 0),
    quantiteRapprochee: f.lignes.reduce((s, l) => s + (m.get(l.id) ?? 0), 0),
  }));
}

async function chargerOuvertes(fournisseur: string): Promise<LigneLivraisonOuverte[]> {
  const lignes = await prisma.ligneLivraison.findMany({
    where: { bon: { statut: "VALIDE", fournisseurCle: cleFournisseur(fournisseur) } },
    include: { bon: true, article: { select: { reference: true, referenceFournisseur: true, codeBarre: true } } },
  });
  const g = lignes.length ? await prisma.rapprochementLivraisonFacture.groupBy({ by: ["ligneLivraisonId"], where: { ligneLivraisonId: { in: lignes.map((l) => l.id) }, statut: { not: "ANNULE" } }, _sum: { quantite: true } }) : [];
  const m = new Map(g.map((x) => [x.ligneLivraisonId, x._sum.quantite ?? 0]));
  return lignes.map((l) => ({
    id: l.id,
    bonId: l.bonId,
    bonNumeroCle: l.bon.numeroCle,
    dateReception: l.bon.dateReception,
    createdAt: l.createdAt,
    articleId: l.articleId,
    cles: [l.article?.reference, l.article?.referenceFournisseur, l.article?.codeBarre, l.referenceOriginale, l.referenceFabricant, l.codeBarre].map((x) => cleReference(x)).filter(Boolean),
    quantiteRecue: l.quantiteRecue,
    quantiteDejaFacturee: m.get(l.id) ?? 0,
    prixProvisoire: l.prixUnitaire,
    bonDejaComptabilise: l.bon.dejaComptabilise,
    bonAnnule: l.bon.statut === "ANNULE",
  }));
}

export type DetailRapprochement = NonNullable<Awaited<ReturnType<typeof getFactureRapprochement>>>;

/** Détail d'une facture avec les propositions de rapprochement (jamais appliquées automatiquement ici). */
export async function getFactureRapprochement(factureId: string, numerosBl: string[] = []) {
  await requireGerant();
  const f = await prisma.factureFournisseur.findUnique({ where: { id: factureId }, include: { lignes: { orderBy: { createdAt: "asc" } } } });
  if (!f) return null;
  const rapp = await prisma.rapprochementLivraisonFacture.findMany({
    where: { ligneFactureId: { in: f.lignes.map((l) => l.id) }, statut: { not: "ANNULE" } },
    include: { ligneLivraison: { select: { bonId: true, bon: { select: { numero: true, dateReception: true } } } } },
  });
  const deja = new Map<string, number>();
  for (const r of rapp) deja.set(r.ligneFactureId, (deja.get(r.ligneFactureId) ?? 0) + r.quantite);

  const ouvertes = f.statutStock === "HISTORIQUE" ? [] : await chargerOuvertes(f.fournisseur);
  const bons = new Map<string, { numero: string; date: string }>();
  const meta = await prisma.bonLivraison.findMany({ where: { id: { in: Array.from(new Set(ouvertes.map((o) => o.bonId))) } }, select: { id: true, numero: true, dateReception: true } });
  for (const b of meta) bons.set(b.id, { numero: b.numero, date: b.dateReception.toISOString() });

  const props = proposerRapprochements({
    lignesFacture: f.lignes.map((l) => ({ id: l.id, reference: l.reference, referenceCle: cleReference(l.reference), quantite: l.quantite, quantiteDejaRapprochee: deja.get(l.id) ?? 0, prixUnitaire: new Decimal(String(l.prixUnitaire)) })),
    ouvertes,
    numerosBlCites: numerosBl.map((n) => cleNumeroDocument(n)).filter(Boolean),
  });
  const ecarts = detecterEcartsFacture({
    lignes: f.lignes.map((l) => {
      const rl = rapp.filter((r) => r.ligneFactureId === l.id);
      const q = rl.reduce((s, r) => s + r.quantite, 0);
      const pm = q > 0 ? rl.reduce((s, r) => s.plus((r.prixProvisoire ?? new Decimal(0)).times(r.quantite)), new Decimal(0)).div(q) : null;
      return { id: l.id, reference: l.reference, quantite: l.quantite, prixUnitaire: new Decimal(String(l.prixUnitaire)), quantiteRapprochee: q, prixMoyenProvisoire: pm && pm.gt(0) ? pm : null };
    }),
  });

  return {
    id: f.id,
    fournisseur: f.fournisseur,
    numero: f.numeroFacture,
    date: f.dateFacture.toISOString(),
    totalHT: f.totalHT,
    statutStock: f.statutStock,
    historique: f.statutStock === "HISTORIQUE",
    lignes: f.lignes.map((l, i) => ({
      id: l.id,
      reference: l.reference,
      designation: l.designation,
      quantite: l.quantite,
      prixUnitaire: l.prixUnitaire,
      chantier: l.chantier,
      rapprochee: deja.get(l.id) ?? 0,
      proposition: {
        allocations: props[i].allocations.map((a: Allocation) => ({ ...a, bonNumero: bons.get(a.bonId)?.numero ?? "?", bonDate: bons.get(a.bonId)?.date ?? null })),
        choixAmbigus: props[i].choixAmbigus.map((c) => ({ ...c, bonNumero: bons.get(c.bonId)?.numero ?? "?" })),
        quantiteNonCouverte: props[i].quantiteNonCouverte,
        anomalies: props[i].anomalies,
      },
    })),
    rapprochements: rapp.map((r) => ({ id: r.id, ligneFactureId: r.ligneFactureId, ligneLivraisonId: r.ligneLivraisonId, bonId: r.ligneLivraison.bonId, bonNumero: r.ligneLivraison.bon.numero, quantite: r.quantite, prixProvisoire: r.prixProvisoire?.toString() ?? null, prixFacture: r.prixFacture.toString(), ecart: r.montantEcart.toString(), methode: r.methode, confiance: r.confiance })),
    ecarts,
    ouvertes: ouvertes
      .filter((o) => o.quantiteRecue - o.quantiteDejaFacturee > 0 && !o.bonDejaComptabilise)
      .map((o) => ({ id: o.id, bonId: o.bonId, bonNumero: bons.get(o.bonId)?.numero ?? "?", date: o.dateReception.toISOString(), reste: o.quantiteRecue - o.quantiteDejaFacturee, cles: o.cles })),
  };
}

export async function appliquerPropositions(allocations: AllocationEntree[], confirmeAmbigus: boolean) {
  try {
    const s = await requireGerant();
    const r = await appliquerRapprochements(prisma, allocations, s.username, { confirmeAmbigus });
    rafraichir();
    return { success: true as const, crees: r.crees, dejaAppliques: r.dejaAppliques, ecartTotal: r.ecartTotal.toString() };
  } catch (e) {
    return erreur(e);
  }
}

/** Applique uniquement les correspondances exactes, non ambiguës et à forte confiance. */
export async function rapprocherAutomatiquement(factureId: string, numerosBl: string[] = []) {
  try {
    const s = await requireGerant();
    const d = await getFactureRapprochement(factureId, numerosBl);
    if (!d) throw new ErreurMetier("Facture introuvable.", "INTROUVABLE");
    const auto = allocationsAutomatiques(d.lignes.map((l) => ({ ligneFactureId: l.id, allocations: l.proposition.allocations, quantiteNonCouverte: l.proposition.quantiteNonCouverte, choixAmbigus: [], anomalies: [] })));
    const r = await appliquerRapprochements(prisma, auto, s.username);
    rafraichir();
    return { success: true as const, crees: r.crees, ignorees: d.lignes.reduce((n, l) => n + l.proposition.allocations.filter((a) => a.ambigu).length, 0) };
  } catch (e) {
    return erreur(e);
  }
}

export async function annulerRapprochementAction(id: string) {
  try {
    const s = await requireGerant();
    await annulerRapprochement(prisma, id, s.username);
    rafraichir();
    return { success: true as const };
  } catch (e) {
    return erreur(e);
  }
}

export async function confirmerReceptionAction(factureId: string, ligneIds: string[], destination: "DEPOT" | "CHANTIER", chantierId?: string | null) {
  try {
    const s = await requireGerant();
    const r = await confirmerReceptionFacture(prisma, factureId, ligneIds.map((id) => ({ ligneFactureId: id })), { destination, chantierId }, s.username);
    rafraichir();
    return { success: true as const, dejaConfirmee: r.dejaConfirmee, mouvementsCrees: r.mouvementsCrees };
  } catch (e) {
    return erreur(e);
  }
}

export async function regulariserPrixAction(ligneLivraisonId: string) {
  try {
    await requireGerant();
    await regulariserPrixLigne(prisma, ligneLivraisonId);
    rafraichir();
    return { success: true as const };
  } catch (e) {
    return erreur(e);
  }
}
