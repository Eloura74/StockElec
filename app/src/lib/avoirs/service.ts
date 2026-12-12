import { Prisma } from "@prisma/client";
import { Decimal, arrondiMontant, cleFournisseur, cleNumeroDocument, type DecimalValue } from "@/lib/livraisons/normalisation";
import { ErreurMetier, avecTransaction, stockDepot, verrouiller, type Db, type Tx } from "@/lib/livraisons/db";
import { CATEGORIES_AVOIR, normaliserAvoir, proposerCategorieAvoir, statutDepuisImputations, type CategorieAvoir, type LigneAvoirBrute, type StatutAvoir } from "./regles";

/**
 * RÈGLE : un avoir est un fait FINANCIER. Aucune fonction de ce fichier (hors `enregistrerRetourFournisseur`,
 * qui est le seul point d'entrée d'une sortie PHYSIQUE, confirmée à part) n'écrit de mouvement de stock.
 */

const txt = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);

export type AvoirEntree = {
  fournisseur: string;
  numero: string;
  dateAvoir?: Date | null;
  categorie?: CategorieAvoir | null;
  motif?: string | null;
  totalHT?: unknown;
  totalTVA?: unknown;
  totalTTC?: unknown;
  lignes: (LigneAvoirBrute & { ligneFactureId?: string | null; retourId?: string | null; articleId?: string | null; prixUnitaire?: unknown })[];
  numeroFactureOrigine?: string | null;
  numeroBonLivraison?: string | null;
  documentId?: string | null;
  confiance?: number | null;
  /** Avoir préalablement déclaré « attendu » que ce document vient honorer. */
  avoirAttenduId?: string | null;
  /** Retours physiques DÉJÀ enregistrés que cet avoir régularise. */
  retourIds?: string[];
};

export type ResultatAvoir = {
  doublon: boolean;
  avoirId: string;
  statut: string;
  anomalies: string[];
  /** Retour physique attendu mais non enregistré : une confirmation distincte est nécessaire (aucun mouvement créé). */
  retourPhysiqueAConfirmer: boolean;
};

export async function enregistrerAvoir(db: Db | Tx, entree: AvoirEntree, utilisateur: string): Promise<ResultatAvoir> {
  const fournisseur = txt(entree.fournisseur, 120);
  const numero = txt(entree.numero, 60);
  if (!fournisseur || !numero) throw new ErreurMetier("Fournisseur et numéro d'avoir obligatoires.", "ENTETE_INCOMPLET");
  if (!Array.isArray(entree.lignes) || entree.lignes.length > 500) throw new ErreurMetier("Lignes d'avoir invalides.", "LIGNES_INVALIDES");
  const fournisseurCle = cleFournisseur(fournisseur);
  const numeroCle = cleNumeroDocument(numero);
  if (!fournisseurCle || !numeroCle) throw new ErreurMetier("Fournisseur ou numéro illisible.", "CLE_VIDE");
  if (entree.categorie && !CATEGORIES_AVOIR.includes(entree.categorie)) throw new ErreurMetier("Catégorie d'avoir inconnue.", "CATEGORIE_INVALIDE");

  const existant = await db.avoirFournisseur.findUnique({ where: { fournisseurCle_numeroCle: { fournisseurCle, numeroCle } }, select: { id: true, statut: true } });
  if (existant && existant.id !== entree.avoirAttenduId) {
    return { doublon: true, avoirId: existant.id, statut: existant.statut, anomalies: [], retourPhysiqueAConfirmer: false };
  }

  const norm = normaliserAvoir({ totalHT: entree.totalHT, totalTVA: entree.totalTVA, totalTTC: entree.totalTTC, lignes: entree.lignes });
  const categorie = entree.categorie ?? proposerCategorieAvoir(entree.motif).categorie;

  let factureOrigineId: string | null = null;
  if (entree.numeroFactureOrigine && txt(entree.numeroFactureOrigine, 60)) {
    const f = await db.factureFournisseur.findFirst({
      where: {
        fournisseur: { equals: fournisseur, mode: "insensitive" },
        numeroFacture: { equals: txt(entree.numeroFactureOrigine, 60), mode: "insensitive" },
      },
      select: { id: true },
    });
    factureOrigineId = f?.id ?? null;
    if (!f) norm.anomalies.push(`Facture d'origine « ${txt(entree.numeroFactureOrigine, 60)} » introuvable : rapprochement manuel.`);
  }

  return avecTransaction(
    db,
    async (tx) => {
      const retourIds = Array.from(new Set(entree.retourIds ?? []));
      for (const l of entree.lignes) if (l.retourId) retourIds.push(l.retourId);
      const retours = retourIds.length ? await tx.retourFournisseur.findMany({ where: { id: { in: Array.from(new Set(retourIds)) } } }) : [];
      for (const r of retours) {
        if (cleFournisseur(r.fournisseur) !== fournisseurCle) throw new ErreurMetier("Un retour lié concerne un autre fournisseur.", "FOURNISSEUR_DIFFERENT");
        if (r.avoirId && r.avoirId !== entree.avoirAttenduId) throw new ErreurMetier("Un retour lié est déjà régularisé par un autre avoir.", "RETOUR_DEJA_REGULARISE");
        if (r.statut === "ANNULE") throw new ErreurMetier("Un retour lié est annulé.", "RETOUR_ANNULE");
      }
      const retourPhysiqueAConfirmer = categorie === "RETOUR_PHYSIQUE" && retours.length === 0;
      if (retourPhysiqueAConfirmer) {
        norm.anomalies.push("Avoir de retour physique sans retour enregistré : aucune sortie de stock créée, confirmation distincte requise.");
      }

      const data = {
        fournisseur,
        fournisseurCle,
        numero,
        numeroCle,
        dateAvoir: entree.dateAvoir ?? new Date(),
        categorie,
        statut: "A_VERIFIER",
        totalHT: norm.totalHT,
        totalTVA: norm.totalTVA,
        totalTTC: norm.totalTTC,
        signeSource: norm.signeSource,
        numeroFactureOrigine: entree.numeroFactureOrigine ? txt(entree.numeroFactureOrigine, 60) : null,
        factureOrigineId,
        numeroBonLivraison: entree.numeroBonLivraison ? txt(entree.numeroBonLivraison, 60) : null,
        motif: entree.motif ? txt(entree.motif, 300) : null,
        confiance: entree.confiance ?? null,
        documentId: entree.documentId ?? null,
        utilisateur,
        historique: [{ date: new Date().toISOString(), evenement: "ENREGISTRE", par: utilisateur, anomalies: norm.anomalies }],
      };
      const lignes = norm.lignes.map((l, i) => ({
        reference: l.reference || "—",
        designation: l.designation || l.reference || "—",
        quantite: l.quantite,
        montantHT: l.montantHT,
        tva: l.tva,
        ligneFactureId: entree.lignes[i]?.ligneFactureId ?? null,
        articleId: entree.lignes[i]?.articleId ?? null,
        retourId: entree.lignes[i]?.retourId ?? null,
      }));

      try {
        let avoir;
        if (entree.avoirAttenduId) {
          const att = await tx.avoirFournisseur.findUnique({ where: { id: entree.avoirAttenduId } });
          if (!att || att.statut !== "ATTENDU") throw new ErreurMetier("Avoir attendu introuvable ou déjà honoré.", "ATTENDU_INVALIDE");
          if (att.fournisseurCle !== fournisseurCle) throw new ErreurMetier("L'avoir attendu concerne un autre fournisseur.", "FOURNISSEUR_DIFFERENT");
          avoir = await tx.avoirFournisseur.update({
            where: { id: att.id },
            data: { ...data, montantAttendu: att.montantAttendu, lignes: { create: lignes } },
            select: { id: true, statut: true },
          });
        } else {
          avoir = await tx.avoirFournisseur.create({ data: { ...data, lignes: { create: lignes } }, select: { id: true, statut: true } });
        }
        for (const r of retours) {
          await tx.retourFournisseur.update({ where: { id: r.id }, data: { avoirId: avoir.id, statutAvoir: "AVOIR_RECU" } });
        }
        return { doublon: false, avoirId: avoir.id, statut: avoir.statut, anomalies: norm.anomalies, retourPhysiqueAConfirmer };
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ErreurMetier("Cet avoir existe déjà (même fournisseur et même numéro).", "DOUBLON");
        throw e;
      }
    },
    { timeout: 30000, maxWait: 10000 },
  ).catch(async (e) => {
    if (e instanceof ErreurMetier && e.code === "DOUBLON") {
      const ex = await db.avoirFournisseur.findUnique({ where: { fournisseurCle_numeroCle: { fournisseurCle, numeroCle } }, select: { id: true, statut: true } });
      if (ex) return { doublon: true, avoirId: ex.id, statut: ex.statut, anomalies: [], retourPhysiqueAConfirmer: false };
    }
    throw e;
  });
}

/** Déclare un avoir ATTENDU (ex. suite à une alerte de hausse tarifaire ou à un retour) : aucun montant n'est encore reçu. */
export async function declarerAvoirAttendu(
  db: Db | Tx,
  p: { fournisseur: string; montantAttendu: DecimalValue; motif?: string | null; categorie?: CategorieAvoir; factureOrigineId?: string | null },
  utilisateur: string,
) {
  const fournisseur = txt(p.fournisseur, 120);
  if (!fournisseur) throw new ErreurMetier("Fournisseur obligatoire.", "FOURNISSEUR_MANQUANT");
  const montant = arrondiMontant(p.montantAttendu);
  if (montant.lte(0)) throw new ErreurMetier("Le montant attendu doit être positif.", "MONTANT_INVALIDE");
  const numero = `ATT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
  return db.avoirFournisseur.create({
    data: {
      fournisseur,
      fournisseurCle: cleFournisseur(fournisseur),
      numero,
      numeroCle: cleNumeroDocument(numero),
      categorie: p.categorie ?? proposerCategorieAvoir(p.motif).categorie,
      statut: "ATTENDU",
      totalHT: montant,
      montantAttendu: montant,
      motif: p.motif ? txt(p.motif, 300) : null,
      factureOrigineId: p.factureOrigineId ?? null,
      utilisateur,
      historique: [{ date: new Date().toISOString(), evenement: "ATTENDU", par: utilisateur }],
    },
    select: { id: true },
  });
}

/** Le gérant valide un avoir importé (montants contrôlés) : A_VERIFIER -> RECU. */
export async function validerAvoir(db: Db | Tx, avoirId: string, utilisateur: string) {
  return avecTransaction(db, async (tx) => {
    await verrouiller(tx, "AvoirFournisseur", [avoirId]);
    const a = await tx.avoirFournisseur.findUnique({ where: { id: avoirId }, include: { retours: true, lignes: true } });
    if (!a) throw new ErreurMetier("Avoir introuvable.", "INTROUVABLE");
    if (a.statut !== "A_VERIFIER") return { statut: a.statut, dejaTraite: true };
    if (a.categorie === "A_CONFIRMER") throw new ErreurMetier("Choisir la nature de l'avoir avant de le valider.", "CATEGORIE_A_CONFIRMER");
    if (a.categorie === "RETOUR_PHYSIQUE" && a.retours.length === 0) {
      throw new ErreurMetier("Avoir de retour physique : enregistrer ou lier d'abord le retour fournisseur (sortie de stock confirmée à part).", "RETOUR_NON_CONFIRME");
    }
    const hist = Array.isArray(a.historique) ? [...(a.historique as object[])] : [];
    hist.push({ date: new Date().toISOString(), evenement: "VALIDE", par: utilisateur });
    await tx.avoirFournisseur.update({ where: { id: avoirId }, data: { statut: "RECU", historique: hist as object[] } });
    return { statut: "RECU", dejaTraite: false };
  });
}

export async function changerCategorieAvoir(db: Db | Tx, avoirId: string, categorie: CategorieAvoir, utilisateur: string) {
  if (!CATEGORIES_AVOIR.includes(categorie)) throw new ErreurMetier("Catégorie inconnue.", "CATEGORIE_INVALIDE");
  const a = await db.avoirFournisseur.findUnique({ where: { id: avoirId }, select: { historique: true, categorie: true } });
  if (!a) throw new ErreurMetier("Avoir introuvable.", "INTROUVABLE");
  const hist = Array.isArray(a.historique) ? [...(a.historique as object[])] : [];
  hist.push({ date: new Date().toISOString(), evenement: "CATEGORIE", de: a.categorie, vers: categorie, par: utilisateur });
  await db.avoirFournisseur.update({ where: { id: avoirId }, data: { categorie, historique: hist as object[] } });
}

export async function contesterAvoir(db: Db | Tx, avoirId: string, motif: string, utilisateur: string) {
  const a = await db.avoirFournisseur.findUnique({ where: { id: avoirId }, select: { historique: true } });
  if (!a) throw new ErreurMetier("Avoir introuvable.", "INTROUVABLE");
  const hist = Array.isArray(a.historique) ? [...(a.historique as object[])] : [];
  hist.push({ date: new Date().toISOString(), evenement: "CONTESTE", motif: txt(motif, 300), par: utilisateur });
  await db.avoirFournisseur.update({ where: { id: avoirId }, data: { statut: "CONTESTE", historique: hist as object[] } });
}

export type CibleImputation = { ligneFactureId: string } | { factureId: string };

/**
 * Régularise une somme sur une facture ou une ligne de facture. Garanties (sous verrou, en transaction) :
 * le total imputé d'un avoir ne dépasse jamais son montant, la même cible ne peut pas être imputée deux fois
 * par le même avoir, et le montant imputé sur une ligne ne dépasse pas la valeur de cette ligne.
 */
export async function imputerAvoir(db: Db | Tx, avoirId: string, cible: CibleImputation, montant: DecimalValue, utilisateur: string) {
  const m = arrondiMontant(montant);
  if (m.lte(0)) throw new ErreurMetier("Le montant à imputer doit être positif.", "MONTANT_INVALIDE");
  return avecTransaction(
    db,
    async (tx) => {
      await verrouiller(tx, "AvoirFournisseur", [avoirId]);
      const avoir = await tx.avoirFournisseur.findUnique({ where: { id: avoirId } });
      if (!avoir) throw new ErreurMetier("Avoir introuvable.", "INTROUVABLE");
      if (!["RECU", "PARTIELLEMENT_RAPPROCHE", "RAPPROCHE", "NON_RAPPROCHE"].includes(avoir.statut)) {
        throw new ErreurMetier("L'avoir doit d'abord être validé (et ne pas être contesté).", "AVOIR_NON_VALIDE");
      }

      let factureId: string | null = null;
      let ligneFactureId: string | null = null;
      let cle: string;
      let ligneLegacy: { id: string; quantite: number; prixUnitaire: number; montantAvoir: number | null; alerteHausse: boolean } | null = null;
      if ("ligneFactureId" in cible) {
        await verrouiller(tx, "LigneFactureFournisseur", [cible.ligneFactureId]);
        const l = await tx.ligneFactureFournisseur.findUnique({ where: { id: cible.ligneFactureId }, include: { facture: true } });
        if (!l) throw new ErreurMetier("Ligne de facture introuvable.", "INTROUVABLE");
        if (cleFournisseur(l.facture.fournisseur) !== avoir.fournisseurCle) throw new ErreurMetier("Fournisseur différent entre l'avoir et la facture.", "FOURNISSEUR_DIFFERENT");
        const valeur = arrondiMontant(new Decimal(String(l.prixUnitaire)).times(l.quantite));
        const deja = await tx.imputationAvoir.aggregate({ where: { ligneFactureId: l.id }, _sum: { montant: true } });
        const total = (deja._sum.montant ?? new Decimal(0)).plus(m);
        if (total.gt(valeur)) throw new ErreurMetier(`Montant supérieur à la valeur de la ligne facturée (${valeur.toFixed(2)} € dont ${(deja._sum.montant ?? new Decimal(0)).toFixed(2)} € déjà régularisés).`, "DEPASSE_LIGNE");
        ligneFactureId = l.id;
        factureId = l.factureId;
        cle = `${avoirId}:L:${l.id}`;
        ligneLegacy = { id: l.id, quantite: l.quantite, prixUnitaire: l.prixUnitaire, montantAvoir: l.montantAvoir, alerteHausse: l.alerteHausse };
      } else {
        const f = await tx.factureFournisseur.findUnique({ where: { id: cible.factureId } });
        if (!f) throw new ErreurMetier("Facture introuvable.", "INTROUVABLE");
        if (cleFournisseur(f.fournisseur) !== avoir.fournisseurCle) throw new ErreurMetier("Fournisseur différent entre l'avoir et la facture.", "FOURNISSEUR_DIFFERENT");
        factureId = f.id;
        cle = `${avoirId}:F:${f.id}`;
      }

      const deja = await tx.imputationAvoir.findUnique({ where: { cleIdempotence: cle } });
      if (deja) throw new ErreurMetier("Cet avoir a déjà été imputé sur cette cible : aucune double régularisation.", "DOUBLE_IMPUTATION");

      const agg = await tx.imputationAvoir.aggregate({ where: { avoirId }, _sum: { montant: true } });
      const imputeAvant = agg._sum.montant ?? new Decimal(0);
      const reste = avoir.totalHT.minus(imputeAvant);
      if (m.gt(reste)) throw new ErreurMetier(`Montant supérieur au reste de l'avoir (${reste.toFixed(2)} €).`, "DEPASSE_AVOIR");

      await tx.imputationAvoir.create({ data: { avoirId, factureId, ligneFactureId, montant: m, cleIdempotence: cle, utilisateur } });
      const impute = imputeAvant.plus(m);
      const statut = statutDepuisImputations({ totalHT: avoir.totalHT, impute, statutActuel: avoir.statut as StatutAvoir });
      const hist = Array.isArray(avoir.historique) ? [...(avoir.historique as object[])] : [];
      hist.push({ date: new Date().toISOString(), evenement: "IMPUTE", montant: m.toString(), cible: cle, par: utilisateur });
      await tx.avoirFournisseur.update({ where: { id: avoirId }, data: { statut, historique: hist as object[] } });

      // Cohérence avec le suivi historique des hausses tarifaires (champs existants de la ligne de facture)
      if (ligneLegacy) {
        await tx.ligneFactureFournisseur.update({
          where: { id: ligneLegacy.id },
          data: { statutAvoir: "AVOIR_RECU", numeroAvoir: avoir.numero, montantAvoir: new Decimal(String(ligneLegacy.montantAvoir ?? 0)).plus(m).toNumber() },
        });
      }
      return { statut, imputeTotal: impute, reste: avoir.totalHT.minus(impute) };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

export type RetourEntree = {
  fournisseur: string;
  articleId: string;
  quantite: number;
  motif?: string | null;
  /** Clé fournie par l'appelant : un même retour rejoué (double clic, nouvelle tentative) ne crée qu'une sortie. */
  cleIdempotence: string;
};

/**
 * Enregistre un retour PHYSIQUE au fournisseur : crée une (seule) sortie de stock dépôt, refusée si le stock est insuffisant.
 * Le gérant l'appelle explicitement ; un avoir ne déclenche jamais cette sortie.
 */
export async function enregistrerRetourFournisseur(db: Db | Tx, p: RetourEntree, utilisateur: string) {
  if (!Number.isInteger(p.quantite) || p.quantite <= 0) throw new ErreurMetier("Quantité de retour invalide.", "QUANTITE_INVALIDE");
  const cle = txt(p.cleIdempotence, 120);
  if (!cle) throw new ErreurMetier("Clé d'idempotence obligatoire.", "CLE_MANQUANTE");
  const fournisseur = txt(p.fournisseur, 120);
  if (!fournisseur) throw new ErreurMetier("Fournisseur obligatoire.", "FOURNISSEUR_MANQUANT");
  return avecTransaction(
    db,
    async (tx) => {
      const deja = await tx.retourFournisseur.findUnique({ where: { cleIdempotence: cle } });
      if (deja) return { dejaEnregistre: true, retourId: deja.id };
      await verrouiller(tx, "Article", [p.articleId]);
      const dejaApresVerrou = await tx.retourFournisseur.findUnique({ where: { cleIdempotence: cle } });
      if (dejaApresVerrou) return { dejaEnregistre: true, retourId: dejaApresVerrou.id };
      const art = await tx.article.findUnique({ where: { id: p.articleId }, select: { id: true, reference: true } });
      if (!art) throw new ErreurMetier("Article introuvable.", "ARTICLE_INTROUVABLE");
      const stock = await stockDepot(tx, art.id);
      if (stock < p.quantite) throw new ErreurMetier(`Stock dépôt insuffisant pour retourner ${p.quantite} × ${art.reference} (disponible : ${stock}).`, "STOCK_INSUFFISANT");
      const mvt = await tx.mouvement.create({
        data: {
          type: "Correction_Moins",
          quantite: p.quantite,
          articleId: art.id,
          utilisateur,
          origine: "RETOUR_FOURNISSEUR",
          cleIdempotence: `RETOUR:${cle}`,
          observation: `Retour fournisseur ${fournisseur}${p.motif ? " : " + txt(p.motif, 200) : ""}`,
        },
      });
      const r = await tx.retourFournisseur.create({
        data: { fournisseur, articleId: art.id, quantite: p.quantite, motif: p.motif ? txt(p.motif, 300) : null, mouvementId: mvt.id, cleIdempotence: cle, utilisateur },
      });
      return { dejaEnregistre: false, retourId: r.id };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}
