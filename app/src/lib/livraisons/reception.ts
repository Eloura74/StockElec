import { Prisma } from "@prisma/client";
import {
  cleReference,
  construireIndexCatalogue,
  trouverArticleCatalogue,
} from "@/lib/article-matching";
import {
  Decimal,
  arrondiPrix,
  cleFournisseur,
  cleNumeroDocument,
  convertirLigneDocument,
  type DecimalValue,
} from "./normalisation";
import {
  choisirPrixProvisoire,
  type PrixStatut,
  type PrixSource,
} from "./prix";
import {
  ErreurMetier,
  avecTransaction,
  stockDepot,
  stockSurChantier,
  verrouiller,
  type Db,
  type Tx,
} from "./db";

export type StatutLigne =
  | "OK"
  | "PARTIELLE"
  | "MANQUANTE"
  | "ENDOMMAGEE"
  | "SUPPLEMENTAIRE"
  | "REMPLACEE";
const STATUTS_LIGNE: StatutLigne[] = [
  "OK",
  "PARTIELLE",
  "MANQUANTE",
  "ENDOMMAGEE",
  "SUPPLEMENTAIRE",
  "REMPLACEE",
];

export type LigneEntree = {
  /** Article choisi explicitement par le gérant (prioritaire sur le rapprochement automatique). */
  articleId?: string | null;
  reference: string;
  referenceFabricant?: string | null;
  codeBarre?: string | null;
  designation: string;
  marque?: string | null;
  /** Quantités exprimées en UNITÉS DU DOCUMENT (boîtes, couronnes…) ; converties avec `conditionnement`. */
  quantiteAnnoncee?: number | null;
  quantiteRecue: number;
  uniteDocument?: string | null;
  /** Unités de stock par unité du document (ex. 100 pour une boîte de 100). */
  conditionnement?: number | null;
  statutLigne?: StatutLigne;
  observation?: string | null;
  /** Prix par UNITÉ DU DOCUMENT. */
  prixDocument?: DecimalValue | null;
  prixCommande?: DecimalValue | null;
  prixManuel?: DecimalValue | null;
  /** Créer l'article au catalogue à la validation s'il est inconnu. */
  creerArticle?: boolean;
};

export type BonEntree = {
  fournisseur: string;
  numero: string;
  dateDocument?: Date | null;
  dateReception?: Date | null;
  numeroCommande?: string | null;
  referenceClient?: string | null;
  destination?: "DEPOT" | "CHANTIER";
  chantierId?: string | null;
  origine?:
    | "SAISIE"
    | "IMPORT"
    | "SCAN"
    | "EXCEL"
    | "RECEPTION_MAGIQUE"
    | "FACTURE_SANS_BL"
    | "HISTORIQUE";
  observation?: string | null;
  documentId?: string | null;
  /** Document déjà comptabilisé par l'ancien système : conserve la trace, ne génère AUCUN mouvement. */
  dejaComptabilise?: boolean;
  lignes: LigneEntree[];
};

const txt = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);

function validerEntree(e: BonEntree) {
  if (!txt(e.fournisseur, 120))
    throw new ErreurMetier("Fournisseur obligatoire.", "FOURNISSEUR_MANQUANT");
  if (!txt(e.numero, 60))
    throw new ErreurMetier(
      "Numéro de bon de livraison obligatoire.",
      "NUMERO_MANQUANT",
    );
  if (!Array.isArray(e.lignes) || e.lignes.length === 0)
    throw new ErreurMetier(
      "Au moins une ligne est nécessaire.",
      "LIGNES_MANQUANTES",
    );
  if (e.lignes.length > 500)
    throw new ErreurMetier("Trop de lignes (500 maximum).", "TROP_DE_LIGNES");
  if ((e.destination ?? "DEPOT") === "CHANTIER" && !e.chantierId)
    throw new ErreurMetier(
      "Une livraison directe nécessite un chantier.",
      "CHANTIER_MANQUANT",
    );
  e.lignes.forEach((l, i) => {
    if (!txt(l.reference, 120) && !txt(l.designation, 200))
      throw new ErreurMetier(
        `Ligne ${i + 1} : référence ou désignation obligatoire.`,
        "LIGNE_INVALIDE",
      );
    if (!Number.isFinite(l.quantiteRecue) || l.quantiteRecue < 0)
      throw new ErreurMetier(
        `Ligne ${i + 1} : quantité reçue invalide.`,
        "QUANTITE_INVALIDE",
      );
    if (l.statutLigne && !STATUTS_LIGNE.includes(l.statutLigne))
      throw new ErreurMetier(
        `Ligne ${i + 1} : statut inconnu.`,
        "STATUT_INVALIDE",
      );
  });
}

/** Dernier prix FACTURÉ connu pour ce fournisseur et cet article (livraisons confirmées puis factures historiques). */
export async function dernierPrixFacture(
  db: Db | Tx,
  fournisseur: string,
  article: { id: string; reference: string } | null,
  refs: string[],
): Promise<Decimal | null> {
  if (article) {
    const l = await db.ligneLivraison.findFirst({
      where: {
        articleId: article.id,
        prixFacture: { gt: 0 },
        bon: { fournisseurCle: cleFournisseur(fournisseur), statut: "VALIDE" },
      },
      orderBy: { datePrixConfirme: "desc" },
      select: { prixFacture: true },
    });
    if (l?.prixFacture) return l.prixFacture;
  }
  const candidats = Array.from(
    new Set([article?.reference, ...refs].filter(Boolean) as string[]),
  );
  if (candidats.length === 0) return null;
  const f = await db.ligneFactureFournisseur.findFirst({
    where: {
      reference: { in: candidats },
      prixUnitaire: { gt: 0 },
      facture: {
        fournisseur: { equals: fournisseur.trim(), mode: "insensitive" },
      },
    },
    orderBy: { facture: { dateFacture: "desc" } },
    select: { prixUnitaire: true },
  });
  return f ? new Decimal(String(f.prixUnitaire)) : null;
}

export type ResultatCreation = {
  doublon: boolean;
  bonId: string;
  statut: string;
};

/** Crée un bon de livraison en BROUILLON (aucun mouvement de stock, aucun article créé). */
export async function creerBonLivraison(
  db: Db | Tx,
  entree: BonEntree,
  utilisateur: string,
): Promise<ResultatCreation> {
  validerEntree(entree);
  const fournisseur = txt(entree.fournisseur, 120);
  const numero = txt(entree.numero, 60);
  const fournisseurCle = cleFournisseur(fournisseur);
  const numeroCle = cleNumeroDocument(numero);
  if (!fournisseurCle || !numeroCle)
    throw new ErreurMetier("Fournisseur ou numéro illisible.", "CLE_VIDE");

  const existant = await db.bonLivraison.findUnique({
    where: { fournisseurCle_numeroCle: { fournisseurCle, numeroCle } },
    select: { id: true, statut: true },
  });
  if (existant)
    return { doublon: true, bonId: existant.id, statut: existant.statut };

  if (entree.destination === "CHANTIER" && entree.chantierId) {
    const ch = await db.chantier.findUnique({
      where: { id: entree.chantierId },
      select: { id: true },
    });
    if (!ch)
      throw new ErreurMetier("Chantier introuvable.", "CHANTIER_INTROUVABLE");
  }

  const [articles, aliases] = await Promise.all([
    db.article.findMany({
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
    db.referenceAlias.findMany(),
  ]);
  const index = construireIndexCatalogue(articles, aliases);
  const parId = new Map(articles.map((a) => [a.id, a]));

  const lignes: Prisma.LigneLivraisonCreateWithoutBonInput[] = [];
  for (const [i, l] of entree.lignes.entries()) {
    const conv =
      l.quantiteRecue > 0
        ? convertirLigneDocument({
            quantiteDocument: l.quantiteRecue,
            conditionnement: l.conditionnement,
            prixDocument: l.prixDocument,
          })
        : {
            quantiteUnites: 0,
            prixUnitaire: l.prixDocument
              ? convertirLigneDocument({
                  quantiteDocument: 1,
                  conditionnement: l.conditionnement,
                  prixDocument: l.prixDocument,
                }).prixUnitaire
              : null,
          };
    const annoncee =
      l.quantiteAnnoncee && l.quantiteAnnoncee > 0
        ? convertirLigneDocument({
            quantiteDocument: l.quantiteAnnoncee,
            conditionnement: l.conditionnement,
          }).quantiteUnites
        : l.quantiteAnnoncee === 0
          ? 0
          : null;
    const cond =
      l.conditionnement && l.conditionnement >= 1 ? l.conditionnement : 1;

    let article = l.articleId ? (parId.get(l.articleId) ?? null) : null;
    if (l.articleId && !article)
      throw new ErreurMetier(
        `Ligne ${i + 1} : article introuvable.`,
        "ARTICLE_INTROUVABLE",
      );
    if (!article) {
      for (const critere of [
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
        const r = trouverArticleCatalogue(index, { ...critere, fournisseur });
        if (r.article) {
          article = r.article;
          break;
        }
      }
    }

    const dernier = await dernierPrixFacture(
      db,
      fournisseur,
      article ? { id: article.id, reference: article.reference } : null,
      [l.reference],
    );
    const prix = choisirPrixProvisoire({
      prixBonLivraison: conv.prixUnitaire,
      prixCommande: l.prixCommande
        ? arrondiPrix(new Decimal(l.prixCommande).div(cond))
        : null,
      dernierAchatFacture: dernier,
      prixCatalogue: article?.prixUnitaire ?? null,
      prixManuel: l.prixManuel
        ? arrondiPrix(new Decimal(l.prixManuel).div(cond))
        : null,
    });

    lignes.push({
      article: article ? { connect: { id: article.id } } : undefined,
      referenceOriginale: txt(l.reference, 120) || txt(l.designation, 120),
      referenceFabricant: l.referenceFabricant
        ? txt(l.referenceFabricant, 120)
        : null,
      codeBarre: l.codeBarre ? txt(l.codeBarre, 64) : null,
      designationOriginale: txt(l.designation, 200) || txt(l.reference, 200),
      marque: l.marque ? txt(l.marque, 80) : null,
      quantiteAnnoncee: annoncee,
      quantiteRecue: conv.quantiteUnites,
      uniteDocument: l.uniteDocument ? txt(l.uniteDocument, 20) : null,
      conditionnement: cond,
      statutLigne: l.statutLigne ?? "OK",
      observation: l.observation ? txt(l.observation, 300) : null,
      creeArticle: !article && !!l.creerArticle,
      prixUnitaire: prix.prix,
      prixSource: prix.source,
      prixStatut: prix.statut,
      historiquePrix: [
        {
          date: new Date().toISOString(),
          prix: prix.prix?.toString() ?? null,
          source: prix.source,
          statut: prix.statut,
        },
      ],
    });
  }

  try {
    const bon = await db.bonLivraison.create({
      data: {
        fournisseur,
        fournisseurCle,
        numero,
        numeroCle,
        dateDocument: entree.dateDocument ?? null,
        dateReception: entree.dateReception ?? new Date(),
        numeroCommande: entree.numeroCommande
          ? txt(entree.numeroCommande, 60)
          : null,
        referenceClient: entree.referenceClient
          ? txt(entree.referenceClient, 80)
          : null,
        destination: entree.destination ?? "DEPOT",
        chantierId:
          entree.destination === "CHANTIER"
            ? (entree.chantierId ?? null)
            : null,
        origine: entree.origine ?? "SAISIE",
        dejaComptabilise: !!entree.dejaComptabilise,
        observation: entree.observation ? txt(entree.observation, 500) : null,
        documentId: entree.documentId ?? null,
        utilisateur,
        lignes: { create: lignes },
      },
      select: { id: true, statut: true },
    });
    return { doublon: false, bonId: bon.id, statut: bon.statut };
  } catch (e) {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2002"
    ) {
      const b = await db.bonLivraison.findUnique({
        where: { fournisseurCle_numeroCle: { fournisseurCle, numeroCle } },
        select: { id: true, statut: true },
      });
      if (b) return { doublon: true, bonId: b.id, statut: b.statut };
    }
    throw e;
  }
}

export type ResultatValidation = {
  dejaValide: boolean;
  mouvementsCrees: number;
  articlesCrees: number;
  bonId: string;
};

export type OptionsValidation = {
  /** Réservé aux tests : appelé après chaque ligne traitée (permet de simuler une panne en cours de transaction). */
  surLigneTraitee?: (index: number) => void | Promise<void>;
};

/**
 * Valide un bon de livraison : crée les articles inconnus demandés et les mouvements physiques, en UNE transaction.
 * Idempotente et sûre en concurrence : seul l'appel qui fait passer le bon de BROUILLON à VALIDE écrit quoi que ce soit.
 */
export async function validerBonLivraison(
  db: Db | Tx,
  bonId: string,
  utilisateur: string,
  options: OptionsValidation = {},
): Promise<ResultatValidation> {
  return avecTransaction(
    db,
    async (tx) => {
      const claim = await tx.bonLivraison.updateMany({
        where: { id: bonId, statut: "BROUILLON" },
        data: {
          statut: "VALIDE",
          validePar: utilisateur,
          valideLe: new Date(),
        },
      });
      if (claim.count === 0) {
        const b = await tx.bonLivraison.findUnique({
          where: { id: bonId },
          select: { statut: true },
        });
        if (!b)
          throw new ErreurMetier(
            "Bon de livraison introuvable.",
            "BON_INTROUVABLE",
          );
        if (b.statut === "VALIDE")
          return {
            dejaValide: true,
            mouvementsCrees: 0,
            articlesCrees: 0,
            bonId,
          };
        throw new ErreurMetier(
          `Ce bon est ${b.statut === "ANNULE" ? "annulé" : "dans un état non validable"}.`,
          "ETAT_INVALIDE",
        );
      }

      const bon = await tx.bonLivraison.findUniqueOrThrow({
        where: { id: bonId },
        include: { lignes: { orderBy: { createdAt: "asc" } } },
      });
      let mouvementsCrees = 0;
      let articlesCrees = 0;

      for (const [i, l] of bon.lignes.entries()) {
        let articleId = l.articleId;
        if (!articleId) {
          if (l.quantiteRecue === 0) {
            await options.surLigneTraitee?.(i);
            continue;
          }
          if (!l.creeArticle) {
            throw new ErreurMetier(
              `Ligne « ${l.referenceOriginale} » : article non rapproché. Choisir un article du catalogue ou demander sa création.`,
              "ARTICLE_NON_RAPPROCHE",
            );
          }
          // Création sans doublon : upsert sur la référence (unique), puis rattachement
          const reference = l.referenceOriginale.trim();
          const dejaCb = l.codeBarre
            ? await tx.article.findUnique({
                where: { codeBarre: l.codeBarre },
                select: { id: true },
              })
            : null;
          const cree = await tx.article.upsert({
            where: { reference },
            update: {},
            create: {
              reference,
              designation: l.designationOriginale.slice(0, 200),
              categorie: "À classer",
              unite: "u",
              quantiteParBoite: 1,
              fournisseur: bon.fournisseur,
              referenceFournisseur: reference,
              marque: l.marque,
              codeBarre: dejaCb ? null : l.codeBarre,
              prixUnitaire: l.prixUnitaire ? l.prixUnitaire.toNumber() : null,
              stockInitial: 0,
            },
            select: { id: true, createdAt: true, updatedAt: true },
          });
          articleId = cree.id;
          if (
            cree.createdAt.getTime() === cree.updatedAt.getTime() ||
            Date.now() - cree.createdAt.getTime() < 5000
          )
            articlesCrees++;
          await tx.ligneLivraison.update({
            where: { id: l.id },
            data: { articleId, creeArticle: true },
          });
        }

        if (!bon.dejaComptabilise && l.quantiteRecue > 0) {
          const base = {
            articleId,
            quantite: l.quantiteRecue,
            utilisateur,
            ligneLivraisonId: l.id,
            origine: "BON_LIVRAISON",
          };
          const obs = `Réception BL ${bon.numero} (${bon.fournisseur}) (#BL:${bon.id})`;
          await tx.mouvement.create({
            data: {
              ...base,
              type: "Achat",
              observation: obs,
              cleIdempotence: `BL:${l.id}:RECEPTION`,
            },
          });
          mouvementsCrees++;
          if (bon.destination === "CHANTIER" && bon.chantierId) {
            // Livraison directe : l'entrée est immédiatement transférée au chantier (net dépôt = 0, net chantier = +q),
            // ce qui reste compatible avec tous les calculs de stock existants.
            await tx.mouvement.create({
              data: {
                ...base,
                type: "Depart",
                chantierId: bon.chantierId,
                observation: `Livraison directe chantier BL ${bon.numero} (#BL:${bon.id})`,
                cleIdempotence: `BL:${l.id}:LIVRAISON_DIRECTE`,
              },
            });
            mouvementsCrees++;
          }
        }
        await options.surLigneTraitee?.(i);
      }
      return { dejaValide: false, mouvementsCrees, articlesCrees, bonId };
    },
    { timeout: 60000, maxWait: 15000 },
  );
}

/**
 * Annule un bon VALIDÉ par des mouvements COMPENSATOIRES (l'historique est conservé).
 * Refusé si le matériel a déjà été consommé/sorti ou si des rapprochements de facturation existent.
 */
export async function annulerBonLivraison(
  db: Db | Tx,
  bonId: string,
  utilisateur: string,
  motif: string,
) {
  if (!txt(motif, 300))
    throw new ErreurMetier("Motif d'annulation obligatoire.", "MOTIF_MANQUANT");
  return avecTransaction(
    db,
    async (tx) => {
      const claim = await tx.bonLivraison.updateMany({
        where: { id: bonId, statut: "VALIDE" },
        data: {
          statut: "ANNULE",
          annulePar: utilisateur,
          annuleLe: new Date(),
          motifAnnulation: txt(motif, 300),
        },
      });
      if (claim.count === 0) {
        const b = await tx.bonLivraison.findUnique({
          where: { id: bonId },
          select: { statut: true },
        });
        if (b?.statut === "ANNULE")
          return { dejaAnnule: true, mouvementsCrees: 0 };
        throw new ErreurMetier(
          "Seul un bon validé peut être annulé.",
          "ETAT_INVALIDE",
        );
      }
      const bon = await tx.bonLivraison.findUniqueOrThrow({
        where: { id: bonId },
        include: { lignes: true },
      });

      const rapproche = await tx.rapprochementLivraisonFacture.count({
        where: { ligneLivraison: { bonId }, statut: { not: "ANNULE" } },
      });
      if (rapproche > 0)
        throw new ErreurMetier(
          "Ce bon est déjà rapproché de factures : annuler d'abord les rapprochements.",
          "DEJA_RAPPROCHE",
        );

      let mouvementsCrees = 0;
      if (!bon.dejaComptabilise) {
        await verrouiller(
          tx,
          "Article",
          bon.lignes.map((l) => l.articleId).filter(Boolean) as string[],
        );
        for (const l of bon.lignes) {
          if (!l.articleId || l.quantiteRecue <= 0) continue;
          const base = {
            articleId: l.articleId,
            quantite: l.quantiteRecue,
            utilisateur,
            ligneLivraisonId: l.id,
            origine: "ANNULATION_BON_LIVRAISON",
          };
          const obs = `Annulation BL ${bon.numero} : ${txt(motif, 200)} (#BL:${bon.id})`;
          if (bon.destination === "CHANTIER" && bon.chantierId) {
            const surChantier = await stockSurChantier(
              tx,
              l.articleId,
              bon.chantierId,
            );
            if (surChantier < l.quantiteRecue) {
              throw new ErreurMetier(
                `Annulation impossible : « ${l.referenceOriginale} » est déjà utilisé sur le chantier (${surChantier} restant pour ${l.quantiteRecue} livré).`,
                "DEJA_CONSOMME",
              );
            }
            await tx.mouvement.create({
              data: {
                ...base,
                type: "Retour",
                chantierId: bon.chantierId,
                observation: obs,
                cleIdempotence: `BL:${l.id}:ANNULATION_RETOUR`,
              },
            });
            mouvementsCrees++;
          }
          const depot = await stockDepot(tx, l.articleId);
          if (depot < l.quantiteRecue) {
            throw new ErreurMetier(
              `Annulation impossible : le stock dépôt de « ${l.referenceOriginale} » (${depot}) est inférieur à la quantité reçue (${l.quantiteRecue}) : le matériel a déjà été sorti.`,
              "DEJA_CONSOMME",
            );
          }
          await tx.mouvement.create({
            data: {
              ...base,
              type: "Correction_Moins",
              observation: obs,
              cleIdempotence: `BL:${l.id}:ANNULATION`,
            },
          });
          mouvementsCrees++;
        }
      }
      return { dejaAnnule: false, mouvementsCrees };
    },
    { timeout: 60000, maxWait: 15000 },
  );
}

/** Quantités déjà facturées (rapprochements non annulés) par ligne de livraison. */
export async function quantitesFacturees(
  db: Db | Tx,
  ligneIds: string[],
): Promise<Map<string, number>> {
  if (ligneIds.length === 0) return new Map();
  const g = await db.rapprochementLivraisonFacture.groupBy({
    by: ["ligneLivraisonId"],
    where: { ligneLivraisonId: { in: ligneIds }, statut: { not: "ANNULE" } },
    _sum: { quantite: true },
  });
  return new Map(g.map((x) => [x.ligneLivraisonId, x._sum.quantite ?? 0]));
}

export type { PrixStatut, PrixSource };
export { cleReference };
