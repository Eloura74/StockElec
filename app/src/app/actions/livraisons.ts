"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireGerant } from "@/lib/authz";
import {
  construireIndexCatalogue,
  trouverArticleCatalogue,
} from "@/lib/article-matching";
import { ErreurMetier, stockDepot } from "@/lib/livraisons/db";
import {
  Decimal,
  arrondiMontant,
  cleFournisseur,
  convertirLigneDocument,
} from "@/lib/livraisons/normalisation";
import { choisirPrixProvisoire } from "@/lib/livraisons/prix";
import {
  annulerBonLivraison,
  creerBonLivraison,
  dernierPrixFacture,
  validerBonLivraison,
  type BonEntree,
  type LigneEntree,
  type StatutLigne,
} from "@/lib/livraisons/reception";
import {
  statutRapprochementLigne,
  type StatutRapprochement,
} from "@/lib/livraisons/rapprochement";
import { extraireDepuisTableau } from "@/lib/documents/tableur";
import { logAudit } from "@/lib/audit";

export type LigneForm = {
  articleId?: string | null;
  reference: string;
  referenceFabricant?: string | null;
  codeBarre?: string | null;
  designation: string;
  marque?: string | null;
  quantiteAnnoncee?: number | null;
  quantiteRecue: number;
  uniteDocument?: string | null;
  conditionnement?: number | null;
  statutLigne?: StatutLigne;
  observation?: string | null;
  prixDocument?: string | number | null;
  creerArticle?: boolean;
};

export type BonForm = {
  fournisseur: string;
  numero: string;
  dateDocument?: string | null;
  dateReception?: string | null;
  numeroCommande?: string | null;
  referenceClient?: string | null;
  destination: "DEPOT" | "CHANTIER";
  chantierId?: string | null;
  origine?: BonEntree["origine"];
  observation?: string | null;
  documentId?: string | null;
  lignes: LigneForm[];
};

const d = (x: Decimal | null | undefined) =>
  x === null || x === undefined ? null : x.toString();
const date = (v?: string | null) => (v ? new Date(v) : null);
const erreur = (e: unknown) => ({
  success: false as const,
  error:
    e instanceof ErreurMetier
      ? e.message
      : (e as Error)?.message || "Erreur serveur",
});

function versEntree(f: BonForm): BonEntree {
  return {
    fournisseur: f.fournisseur,
    numero: f.numero,
    dateDocument: date(f.dateDocument),
    dateReception: date(f.dateReception),
    numeroCommande: f.numeroCommande ?? null,
    referenceClient: f.referenceClient ?? null,
    destination: f.destination,
    chantierId: f.chantierId ?? null,
    origine: f.origine ?? "SAISIE",
    observation: f.observation ?? null,
    documentId: f.documentId ?? null,
    lignes: f.lignes.map(
      (l): LigneEntree => ({
        ...l,
        prixDocument: l.prixDocument === "" ? null : l.prixDocument,
      }),
    ),
  };
}

function rafraichir() {
  for (const p of [
    "/livraisons",
    "/rapprochement",
    "/catalogue",
    "/mouvements",
    "/reassort",
    "/depart-matin",
    "/",
  ])
    revalidatePath(p);
}

export type ApercuLigne = {
  articleId: string | null;
  articleReference: string | null;
  articleDesignation: string | null;
  stockActuel: number | null;
  quantiteUnites: number;
  stockPrevisionnel: number | null;
  prixUnitaire: string | null;
  prixSource: string;
  prixStatut: string;
  statutRapprochement: "RAPPROCHE" | "A_CREER" | "NON_RAPPROCHE";
  erreur: string | null;
};

/** Tableau de vérification AVANT enregistrement : article reconnu, stock actuel/prévisionnel, prix et sa fiabilité. */
export async function previsualiserBon(form: BonForm) {
  try {
    await requireGerant();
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
    const parId = new Map(articles.map((a) => [a.id, a]));
    const lignes: ApercuLigne[] = [];
    for (const l of form.lignes) {
      let art = l.articleId ? (parId.get(l.articleId) ?? null) : null;
      if (!art) {
        for (const c of [
          {
            reference: l.reference,
            referenceFournisseur: l.reference,
            codeBarre: l.codeBarre ?? null,
          },
          ...(l.referenceFabricant
            ? [
                {
                  reference: l.referenceFabricant,
                  referenceFournisseur: l.referenceFabricant,
                  codeBarre: null,
                },
              ]
            : []),
        ]) {
          const r = trouverArticleCatalogue(index, {
            ...c,
            fournisseur: form.fournisseur,
          });
          if (r.article) {
            art = r.article;
            break;
          }
        }
      }
      let quantiteUnites = 0;
      let prixBl = null as Decimal | null;
      let err: string | null = null;
      try {
        if (l.quantiteRecue > 0) {
          const c = convertirLigneDocument({
            quantiteDocument: l.quantiteRecue,
            conditionnement: l.conditionnement,
            prixDocument: l.prixDocument === "" ? null : l.prixDocument,
          });
          quantiteUnites = c.quantiteUnites;
          prixBl = c.prixUnitaire;
        }
      } catch (e) {
        err = (e as Error).message;
      }
      const dernier = form.fournisseur
        ? await dernierPrixFacture(
            prisma,
            form.fournisseur,
            art ? { id: art.id, reference: art.reference } : null,
            [l.reference],
          )
        : null;
      const prix = choisirPrixProvisoire({
        prixBonLivraison: prixBl,
        dernierAchatFacture: dernier,
        prixCatalogue: art?.prixUnitaire ?? null,
      });
      const stockActuel = art ? await stockDepot(prisma, art.id) : null;
      lignes.push({
        articleId: art?.id ?? null,
        articleReference: art?.reference ?? null,
        articleDesignation: art?.designation ?? null,
        stockActuel,
        quantiteUnites,
        stockPrevisionnel:
          stockActuel === null || form.destination === "CHANTIER"
            ? stockActuel
            : stockActuel + quantiteUnites,
        prixUnitaire: d(prix.prix),
        prixSource: prix.source,
        prixStatut: prix.statut,
        statutRapprochement: art
          ? "RAPPROCHE"
          : l.creerArticle
            ? "A_CREER"
            : "NON_RAPPROCHE",
        erreur: err,
      });
    }
    return { success: true as const, lignes };
  } catch (e) {
    return erreur(e);
  }
}

/** Enregistre le bon (brouillon) et, si demandé, le valide immédiatement (réception physique). */
export async function enregistrerBon(form: BonForm, valider: boolean) {
  try {
    const session = await requireGerant();
    const c = await creerBonLivraison(
      prisma,
      versEntree(form),
      session.username,
    );
    if (c.doublon)
      return {
        success: false as const,
        doublon: true,
        bonId: c.bonId,
        statut: c.statut,
        error: `Ce bon de livraison existe déjà (${c.statut}) : aucun doublon créé.`,
      };
    let validation = null as null | {
      mouvementsCrees: number;
      articlesCrees: number;
    };
    if (valider) {
      const v = await validerBonLivraison(prisma, c.bonId, session.username);
      validation = {
        mouvementsCrees: v.mouvementsCrees,
        articlesCrees: v.articlesCrees,
      };
      await logAudit(
        "CREATION",
        "RECEPTION",
        `Bon de livraison ${form.numero} (${form.fournisseur}) validé : ${v.mouvementsCrees} mouvement(s), ${v.articlesCrees} article(s) créé(s).`,
      );
    }
    rafraichir();
    return {
      success: true as const,
      bonId: c.bonId,
      valide: valider,
      validation,
    };
  } catch (e) {
    return { ...erreur(e), bonId: null as string | null };
  }
}

export async function validerBon(bonId: string) {
  try {
    const session = await requireGerant();
    const v = await validerBonLivraison(prisma, bonId, session.username);
    if (!v.dejaValide)
      await logAudit(
        "MODIFICATION",
        "RECEPTION",
        `Bon ${bonId} validé : ${v.mouvementsCrees} mouvement(s).`,
      );
    rafraichir();
    return {
      success: true as const,
      dejaValide: v.dejaValide,
      mouvementsCrees: v.mouvementsCrees,
      articlesCrees: v.articlesCrees,
    };
  } catch (e) {
    return erreur(e);
  }
}

export async function annulerBon(bonId: string, motif: string) {
  try {
    const session = await requireGerant();
    const r = await annulerBonLivraison(prisma, bonId, session.username, motif);
    if (!r.dejaAnnule)
      await logAudit(
        "SUPPRESSION",
        "RECEPTION",
        `Bon ${bonId} annulé (mouvements compensatoires) : ${motif}`,
      );
    rafraichir();
    return { success: true as const, ...r };
  } catch (e) {
    return erreur(e);
  }
}

export async function basculerLitigeBon(
  bonId: string,
  litige: boolean,
  note?: string | null,
) {
  try {
    await requireGerant();
    await prisma.bonLivraison.update({
      where: { id: bonId },
      data: {
        litige,
        noteLitige: litige ? (note ?? "").slice(0, 300) || null : null,
      },
    });
    revalidatePath("/livraisons");
    revalidatePath(`/livraisons/${bonId}`);
    return { success: true as const };
  } catch (e) {
    return erreur(e);
  }
}

/** Excel/CSV : le fichier est lu dans le navigateur ; seules les cellules (texte) arrivent ici, nettoyées et validées. */
export async function analyserTableau(rows: unknown[][]) {
  try {
    await requireGerant();
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > 3000)
      throw new ErreurMetier(
        "Tableau vide ou trop volumineux (3000 lignes maximum).",
        "TABLEAU_INVALIDE",
      );
    const propre = rows.map((r) =>
      Array.isArray(r)
        ? r
            .slice(0, 40)
            .map((c) =>
              c === null || c === undefined
                ? ""
                : typeof c === "number"
                  ? c
                  : String(c).slice(0, 300),
            )
        : [],
    );
    return {
      success: true as const,
      extraction: extraireDepuisTableau(propre),
    };
  } catch (e) {
    return erreur(e);
  }
}

export async function chercherArticles(q: string) {
  try {
    await requireGerant();
    const t = q.trim();
    if (t.length < 2) return [];
    const r = await prisma.article.findMany({
      where: {
        OR: [
          { reference: { contains: t, mode: "insensitive" } },
          { designation: { contains: t, mode: "insensitive" } },
          { codeBarre: t },
          { referenceFournisseur: { contains: t, mode: "insensitive" } },
        ],
      },
      select: { id: true, reference: true, designation: true, marque: true },
      take: 10,
      orderBy: { reference: "asc" },
    });
    return r;
  } catch {
    return [];
  }
}

export type FiltresLivraisons = {
  q?: string;
  fournisseur?: string;
  statut?: string;
  du?: string;
  au?: string;
  chantierId?: string;
};

export type BonResume = {
  id: string;
  numero: string;
  fournisseur: string;
  dateReception: string;
  statut: string;
  origine: string;
  destination: string;
  chantier: string | null;
  litige: boolean;
  dejaComptabilise: boolean;
  nbLignes: number;
  quantiteRecue: number;
  quantiteFacturee: number;
  etatFacturation: StatutRapprochement | "HISTORIQUE" | "BROUILLON" | "ANNULE";
  valeurEstimeeRestante: string;
  unitesSansPrix: number;
  documentId: string | null;
};

export async function listerBons(f: FiltresLivraisons = {}) {
  try {
    await requireGerant();
    const where: Record<string, unknown> = {};
    if (f.fournisseur?.trim())
      where.fournisseurCle = { contains: cleFournisseur(f.fournisseur) };
    if (f.chantierId) where.chantierId = f.chantierId;
    if (f.du || f.au)
      where.dateReception = {
        ...(f.du ? { gte: new Date(f.du) } : {}),
        ...(f.au ? { lte: new Date(`${f.au}T23:59:59.999`) } : {}),
      };
    if (f.q?.trim()) {
      const q = f.q.trim();
      where.OR = [
        { numero: { contains: q, mode: "insensitive" } },
        { fournisseur: { contains: q, mode: "insensitive" } },
        { numeroCommande: { contains: q, mode: "insensitive" } },
        { chantier: { nom: { contains: q, mode: "insensitive" } } },
        {
          lignes: {
            some: {
              OR: [
                { referenceOriginale: { contains: q, mode: "insensitive" } },
                { designationOriginale: { contains: q, mode: "insensitive" } },
              ],
            },
          },
        },
      ];
    }
    const bons = await prisma.bonLivraison.findMany({
      where,
      orderBy: { dateReception: "desc" },
      take: 300,
      include: { lignes: true, chantier: { select: { nom: true } } },
    });
    const ids = bons.flatMap((b) => b.lignes.map((l) => l.id));
    const rapp = ids.length
      ? await prisma.rapprochementLivraisonFacture.findMany({
          where: { ligneLivraisonId: { in: ids }, statut: { not: "ANNULE" } },
          select: {
            ligneLivraisonId: true,
            quantite: true,
            prixFacture: true,
            montantEcart: true,
          },
        })
      : [];
    const parLigne = new Map<
      string,
      { q: number; montant: Decimal; ecart: Decimal }
    >();
    for (const r of rapp) {
      const c = parLigne.get(r.ligneLivraisonId) ?? {
        q: 0,
        montant: new Decimal(0),
        ecart: new Decimal(0),
      };
      c.q += r.quantite;
      c.montant = c.montant.plus(r.prixFacture.times(r.quantite));
      c.ecart = c.ecart.plus(r.montantEcart);
      parLigne.set(r.ligneLivraisonId, c);
    }

    let valeurRestante = new Decimal(0);
    let unitesSansPrix = 0;
    let montantFacture = new Decimal(0);
    let ecartPrix = new Decimal(0);
    const nb = {
      recus: 0,
      nonFactures: 0,
      partiels: 0,
      factures: 0,
      litiges: 0,
    };
    const resumes: BonResume[] = [];
    for (const b of bons) {
      const qRecue = b.lignes.reduce((s, l) => s + l.quantiteRecue, 0);
      let qFact = 0;
      let valRest = new Decimal(0);
      let sansPrix = 0;
      let ecartBon = new Decimal(0);
      for (const l of b.lignes) {
        const c = parLigne.get(l.id);
        const fq = c?.q ?? 0;
        qFact += fq;
        const reste = Math.max(0, l.quantiteRecue - fq);
        if (l.prixUnitaire) valRest = valRest.plus(l.prixUnitaire.times(reste));
        else sansPrix += reste;
        if (c) {
          montantFacture = montantFacture.plus(c.montant);
          ecartBon = ecartBon.plus(c.ecart);
        }
      }
      let etat: BonResume["etatFacturation"];
      if (b.statut === "BROUILLON") etat = "BROUILLON";
      else if (b.statut === "ANNULE") etat = "ANNULE";
      else if (b.dejaComptabilise) etat = "HISTORIQUE";
      else
        etat = statutRapprochementLigne({
          quantiteRecue: qRecue,
          quantiteFacturee: qFact,
          ecartPrixTotal: ecartBon,
          litige: b.litige,
        });
      if (f.statut && f.statut !== "TOUS" && etat !== f.statut) continue;
      if (b.statut === "VALIDE" && !b.dejaComptabilise) {
        nb.recus++;
        valeurRestante = valeurRestante.plus(valRest);
        unitesSansPrix += sansPrix;
        ecartPrix = ecartPrix.plus(ecartBon);
        if (qFact === 0) nb.nonFactures++;
        else if (qFact < qRecue) nb.partiels++;
        else nb.factures++;
      }
      if (b.litige) nb.litiges++;
      resumes.push({
        id: b.id,
        numero: b.numero,
        fournisseur: b.fournisseur,
        dateReception: b.dateReception.toISOString(),
        statut: b.statut,
        origine: b.origine,
        destination: b.destination,
        chantier: b.chantier?.nom ?? null,
        litige: b.litige,
        dejaComptabilise: b.dejaComptabilise,
        nbLignes: b.lignes.length,
        quantiteRecue: qRecue,
        quantiteFacturee: qFact,
        etatFacturation: etat,
        valeurEstimeeRestante: arrondiMontant(valRest).toString(),
        unitesSansPrix: sansPrix,
        documentId: b.documentId,
      });
    }

    // Factures (nouveau système) : écarts de quantité, montants confirmés
    const factures = await prisma.factureFournisseur.findMany({
      where: { statutStock: { not: "HISTORIQUE" } },
      select: { lignes: { select: { id: true, quantite: true } } },
    });
    const lignesFact = factures.flatMap((x) => x.lignes);
    const rf = lignesFact.length
      ? await prisma.rapprochementLivraisonFacture.groupBy({
          by: ["ligneFactureId"],
          where: {
            ligneFactureId: { in: lignesFact.map((l) => l.id) },
            statut: { not: "ANNULE" },
          },
          _sum: { quantite: true },
        })
      : [];
    const mapRf = new Map(
      rf.map((x) => [x.ligneFactureId, x._sum.quantite ?? 0]),
    );
    const lignesFactureNonRapprochees = lignesFact.filter(
      (l) => (mapRf.get(l.id) ?? 0) < l.quantite,
    ).length;

    const avoirs = await prisma.avoirFournisseur.groupBy({
      by: ["statut"],
      _sum: { totalHT: true, montantAttendu: true },
      _count: true,
    });
    const imput = await prisma.imputationAvoir.aggregate({
      _sum: { montant: true },
    });
    const sumAv = (st: string[], champ: "totalHT" | "montantAttendu") =>
      avoirs
        .filter((a) => st.includes(a.statut))
        .reduce((s, a) => s.plus(a._sum[champ] ?? 0), new Decimal(0));

    return {
      success: true as const,
      bons: resumes,
      synthese: {
        bonsRecus: nb.recus,
        nonFactures: nb.nonFactures,
        partiellementFactures: nb.partiels,
        factures: nb.factures,
        litigesBons: nb.litiges,
        valeurEstimeeNonFacturee: arrondiMontant(valeurRestante).toString(),
        unitesSansPrix,
        montantFactureConfirme: arrondiMontant(montantFacture).toString(),
        ecartsTarifairesTotal: arrondiMontant(ecartPrix).toString(),
        lignesFactureNonRapprochees,
        avoirsAttendus: arrondiMontant(
          sumAv(["ATTENDU"], "montantAttendu"),
        ).toString(),
        avoirsRecus: arrondiMontant(
          sumAv(
            ["RECU", "RAPPROCHE", "PARTIELLEMENT_RAPPROCHE", "NON_RAPPROCHE"],
            "totalHT",
          ),
        ).toString(),
        avoirsImputes: arrondiMontant(imput._sum.montant ?? 0).toString(),
        avoirsAVerifier: avoirs
          .filter((a) => a.statut === "A_VERIFIER")
          .reduce((s, a) => s + a._count, 0),
        litigesAvoirs: avoirs
          .filter((a) => a.statut === "CONTESTE")
          .reduce((s, a) => s + a._count, 0),
      },
    };
  } catch (e) {
    return { ...erreur(e), bons: [] as BonResume[], synthese: null };
  }
}

export async function getBonDetail(bonId: string) {
  await requireGerant();
  const b = await prisma.bonLivraison.findUnique({
    where: { id: bonId },
    include: {
      lignes: {
        orderBy: { createdAt: "asc" },
        include: {
          article: { select: { id: true, reference: true, designation: true } },
          rapprochements: {
            where: { statut: { not: "ANNULE" } },
            include: {
              ligneFacture: {
                select: {
                  factureId: true,
                  reference: true,
                  facture: {
                    select: { numeroFacture: true, fournisseur: true },
                  },
                },
              },
            },
          },
        },
      },
      chantier: { select: { id: true, nom: true } },
      document: {
        select: { id: true, nomFichier: true, mime: true, moteur: true },
      },
    },
  });
  if (!b) return null;
  const articleIds = b.lignes
    .map((l) => l.articleId)
    .filter(Boolean) as string[];
  const stocks = new Map<string, number>();
  for (const id of articleIds) stocks.set(id, await stockDepot(prisma, id));
  return {
    id: b.id,
    numero: b.numero,
    fournisseur: b.fournisseur,
    statut: b.statut,
    origine: b.origine,
    destination: b.destination,
    chantier: b.chantier,
    dateDocument: b.dateDocument?.toISOString() ?? null,
    dateReception: b.dateReception.toISOString(),
    numeroCommande: b.numeroCommande,
    referenceClient: b.referenceClient,
    observation: b.observation,
    litige: b.litige,
    noteLitige: b.noteLitige,
    dejaComptabilise: b.dejaComptabilise,
    utilisateur: b.utilisateur,
    validePar: b.validePar,
    valideLe: b.valideLe?.toISOString() ?? null,
    motifAnnulation: b.motifAnnulation,
    document: b.document,
    lignes: b.lignes.map((l) => ({
      id: l.id,
      reference: l.referenceOriginale,
      designation: l.designationOriginale,
      article: l.article,
      quantiteAnnoncee: l.quantiteAnnoncee,
      quantiteRecue: l.quantiteRecue,
      quantiteFacturee: l.rapprochements.reduce((s, r) => s + r.quantite, 0),
      uniteDocument: l.uniteDocument,
      conditionnement: l.conditionnement,
      statutLigne: l.statutLigne,
      observation: l.observation,
      creeArticle: l.creeArticle,
      prixUnitaire: d(l.prixUnitaire),
      prixSource: l.prixSource,
      prixStatut: l.prixStatut,
      prixFacture: d(l.prixFacture),
      stockActuel: l.articleId ? (stocks.get(l.articleId) ?? null) : null,
      factures: l.rapprochements.map((r) => ({
        id: r.id,
        factureId: r.ligneFacture.factureId,
        numero: r.ligneFacture.facture.numeroFacture,
        quantite: r.quantite,
        prixFacture: r.prixFacture.toString(),
        ecart: r.montantEcart.toString(),
        methode: r.methode,
      })),
    })),
  };
}
