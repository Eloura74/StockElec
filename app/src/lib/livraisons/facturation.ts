import { cleReference } from "@/lib/article-matching";
import { Decimal, arrondiMontant, arrondiPrix, cleFournisseur } from "./normalisation";
import { ecartFinancier, type PrixStatut } from "./prix";
import { ErreurMetier, avecTransaction, verrouiller, type Db, type Tx } from "./db";
import { creerBonLivraison, validerBonLivraison } from "./reception";

export type AllocationEntree = {
  ligneFactureId: string;
  ligneLivraisonId: string;
  quantite: number;
  methode: "NUMERO_BL" | "REFERENCE" | "FIFO_PROPOSE" | "MANUEL";
  confiance?: number;
  /** Proposition ambiguë : doit avoir été confirmée par le gérant (`confirmeAmbigus`). */
  ambigu?: boolean;
};

export type ResultatRapprochement = { crees: number; dejaAppliques: number; ecartTotal: Decimal; ignorees: string[] };

const prixDepuisFloat = (n: number) => arrondiPrix(new Decimal(String(n)));

function statutPrixSelonSource(source: string | null): PrixStatut {
  if (source === "BON_LIVRAISON" || source === "COMMANDE" || source === "MANUEL") return "PRIX_PROVISOIRE";
  if (source === "DERNIER_ACHAT" || source === "CATALOGUE") return "PRIX_ESTIME";
  return "PRIX_INCONNU";
}

/**
 * Applique des rapprochements facture <-> livraison. N'écrit JAMAIS de mouvement de stock : la réception physique
 * a déjà eu lieu (ou n'a pas eu lieu) indépendamment de la facturation.
 * Toutes les quantités sont revérifiées sous verrou (lignes de livraison et de facture) dans la transaction.
 */
export async function appliquerRapprochements(
  db: Db | Tx,
  allocations: AllocationEntree[],
  utilisateur: string,
  options: { confirmeAmbigus?: boolean } = {},
): Promise<ResultatRapprochement> {
  if (allocations.length === 0) return { crees: 0, dejaAppliques: 0, ecartTotal: new Decimal(0), ignorees: [] };
  return avecTransaction(
    db,
    async (tx) => {
      await verrouiller(tx, "LigneLivraison", allocations.map((a) => a.ligneLivraisonId));
      await verrouiller(tx, "LigneFactureFournisseur", allocations.map((a) => a.ligneFactureId));

      const livs = await tx.ligneLivraison.findMany({ where: { id: { in: allocations.map((a) => a.ligneLivraisonId) } }, include: { bon: true, article: true } });
      const facts = await tx.ligneFactureFournisseur.findMany({ where: { id: { in: allocations.map((a) => a.ligneFactureId) } }, include: { facture: true } });
      const livParId = new Map(livs.map((l) => [l.id, l]));
      const factParId = new Map(facts.map((f) => [f.id, f]));

      const gLiv = await tx.rapprochementLivraisonFacture.groupBy({
        by: ["ligneLivraisonId"],
        where: { ligneLivraisonId: { in: livs.map((l) => l.id) }, statut: { not: "ANNULE" } },
        _sum: { quantite: true },
      });
      const gFact = await tx.rapprochementLivraisonFacture.groupBy({
        by: ["ligneFactureId"],
        where: { ligneFactureId: { in: facts.map((f) => f.id) }, statut: { not: "ANNULE" } },
        _sum: { quantite: true },
      });
      const resteLiv = new Map(livs.map((l) => [l.id, l.quantiteRecue - (gLiv.find((g) => g.ligneLivraisonId === l.id)?._sum.quantite ?? 0)]));
      const resteFact = new Map(facts.map((f) => [f.id, f.quantite - (gFact.find((g) => g.ligneFactureId === f.id)?._sum.quantite ?? 0)]));

      let crees = 0;
      let dejaAppliques = 0;
      let ecartTotal = new Decimal(0);
      const ignorees: string[] = [];

      for (const a of allocations) {
        if (!Number.isInteger(a.quantite) || a.quantite <= 0) throw new ErreurMetier("Quantité de rapprochement invalide.", "QUANTITE_INVALIDE");
        const liv = livParId.get(a.ligneLivraisonId);
        const fact = factParId.get(a.ligneFactureId);
        if (!liv || !fact) throw new ErreurMetier("Ligne de livraison ou de facture introuvable.", "LIGNE_INTROUVABLE");
        if (liv.bon.statut !== "VALIDE") throw new ErreurMetier("Seule une livraison validée peut être rapprochée.", "BON_NON_VALIDE");
        if (liv.bon.dejaComptabilise) throw new ErreurMetier("Cette livraison est déjà comptabilisée par l'ancien système : aucun rapprochement (pas de doublon).", "DEJA_COMPTABILISE");
        if (fact.facture.statutStock === "HISTORIQUE") throw new ErreurMetier("Facture historique : son stock a déjà été comptabilisé par l'ancien système, aucun rapprochement.", "FACTURE_HISTORIQUE");
        if (cleFournisseur(fact.facture.fournisseur) !== liv.bon.fournisseurCle) throw new ErreurMetier("Le fournisseur de la facture ne correspond pas à celui de la livraison.", "FOURNISSEUR_DIFFERENT");
        if (a.ambigu && !options.confirmeAmbigus) throw new ErreurMetier("Correspondance incertaine : confirmation explicite du gérant requise.", "CONFIRMATION_REQUISE");

        if (a.methode !== "MANUEL") {
          const cles = [liv.article?.reference, liv.article?.referenceFournisseur, liv.referenceOriginale, liv.referenceFabricant, liv.codeBarre, liv.article?.codeBarre].map((x) => cleReference(x)).filter(Boolean);
          if (!cles.includes(cleReference(fact.reference))) throw new ErreurMetier(`Références incompatibles (« ${fact.reference} » / « ${liv.referenceOriginale} ») : utiliser un rapprochement manuel confirmé.`, "REFERENCE_INCOMPATIBLE");
        }

        const existant = await tx.rapprochementLivraisonFacture.findUnique({ where: { ligneLivraisonId_ligneFactureId: { ligneLivraisonId: liv.id, ligneFactureId: fact.id } } });
        if (existant && existant.statut !== "ANNULE") {
          if (existant.quantite === a.quantite) {
            dejaAppliques++;
            ignorees.push(`${fact.reference} : déjà rapproché`);
            continue;
          }
          throw new ErreurMetier("Un rapprochement différent existe déjà pour ces deux lignes.", "RAPPROCHEMENT_EXISTANT");
        }

        const rl = resteLiv.get(liv.id) ?? 0;
        const rf = resteFact.get(fact.id) ?? 0;
        if (a.quantite > rl) throw new ErreurMetier(`Quantité à rapprocher (${a.quantite}) supérieure au reste à facturer de la livraison (${Math.max(0, rl)}).`, "DEPASSE_LIVRAISON");
        if (a.quantite > rf) throw new ErreurMetier(`Quantité à rapprocher (${a.quantite}) supérieure au reste de la ligne de facture (${Math.max(0, rf)}).`, "DEPASSE_FACTURE");

        const prixFacture = prixDepuisFloat(fact.prixUnitaire);
        const ecart = ecartFinancier(liv.prixUnitaire, prixFacture, a.quantite);
        const donnees = {
          quantite: a.quantite,
          prixProvisoire: liv.prixUnitaire,
          prixFacture,
          montantEcart: ecart ?? new Decimal(0),
          statut: "VALIDE",
          methode: a.methode,
          confiance: a.confiance ?? null,
          utilisateur: utilisateur,
        };
        if (existant) await tx.rapprochementLivraisonFacture.update({ where: { id: existant.id }, data: donnees });
        else await tx.rapprochementLivraisonFacture.create({ data: { ligneLivraisonId: liv.id, ligneFactureId: fact.id, ...donnees } });
        resteLiv.set(liv.id, rl - a.quantite);
        resteFact.set(fact.id, rf - a.quantite);
        crees++;
        if (ecart) ecartTotal = ecartTotal.plus(ecart);

        // Confirmation du prix : on garde le prix estimé initial dans l'historique, on n'écrase jamais l'historique
        const hist = Array.isArray(liv.historiquePrix) ? [...(liv.historiquePrix as object[])] : [];
        hist.push({ date: new Date().toISOString(), prix: prixFacture.toString(), source: "FACTURE", statut: "PRIX_FACTURE", facture: fact.facture.numeroFacture, quantite: a.quantite });
        await tx.ligneLivraison.update({
          where: { id: liv.id },
          data: {
            prixFacture,
            prixStatut: liv.prixStatut === "PRIX_REGULARISE" ? "PRIX_REGULARISE" : "PRIX_FACTURE",
            datePrixConfirme: new Date(),
            historiquePrix: hist as object[],
          },
        });
        if (liv.articleId && (!liv.article?.prixUnitaire || liv.article.prixUnitaire <= 0)) {
          await tx.article.update({ where: { id: liv.articleId }, data: { prixUnitaire: prixFacture.toNumber() } });
        }
        if (fact.facture.statutStock === "SANS_STOCK") {
          await tx.factureFournisseur.update({ where: { id: fact.facture.id }, data: { statutStock: "RAPPROCHEMENT" } });
        }
      }
      return { crees, dejaAppliques, ecartTotal: arrondiMontant(ecartTotal), ignorees };
    },
    { timeout: 60000, maxWait: 15000 },
  );
}

/** Annule un rapprochement (l'écart et la confirmation de prix sont retirés ; aucun mouvement de stock n'est touché). */
export async function annulerRapprochement(db: Db | Tx, rapprochementId: string, utilisateur: string) {
  return avecTransaction(db, async (tx) => {
    const r = await tx.rapprochementLivraisonFacture.findUnique({ where: { id: rapprochementId }, include: { ligneLivraison: true } });
    if (!r) throw new ErreurMetier("Rapprochement introuvable.", "INTROUVABLE");
    if (r.statut === "ANNULE") return { dejaAnnule: true };
    await verrouiller(tx, "LigneLivraison", [r.ligneLivraisonId]);
    await tx.rapprochementLivraisonFacture.update({ where: { id: r.id }, data: { statut: "ANNULE", utilisateur } });
    const reste = await tx.rapprochementLivraisonFacture.count({ where: { ligneLivraisonId: r.ligneLivraisonId, statut: { not: "ANNULE" } } });
    if (reste === 0) {
      await tx.ligneLivraison.update({
        where: { id: r.ligneLivraisonId },
        data: { prixFacture: null, datePrixConfirme: null, prixStatut: statutPrixSelonSource(r.ligneLivraison.prixSource) },
      });
    }
    return { dejaAnnule: false };
  });
}

/** Marque l'écart de prix d'une ligne de livraison comme régularisé (accepté ou compensé par avoir). */
export async function regulariserPrixLigne(db: Db | Tx, ligneLivraisonId: string) {
  const l = await db.ligneLivraison.findUnique({ where: { id: ligneLivraisonId }, select: { prixStatut: true } });
  if (!l) throw new ErreurMetier("Ligne introuvable.", "INTROUVABLE");
  if (l.prixStatut !== "PRIX_FACTURE" && l.prixStatut !== "PRIX_REGULARISE") throw new ErreurMetier("Le prix doit d'abord être confirmé par une facture rapprochée.", "PRIX_NON_CONFIRME");
  await db.ligneLivraison.update({ where: { id: ligneLivraisonId }, data: { prixStatut: "PRIX_REGULARISE" } });
}

/**
 * Facture reçue SANS bon de livraison, dont le gérant CONFIRME la réception physique : génère une réception
 * traçable (bon d'origine FACTURE_SANS_BL) + les mouvements manquants + le rapprochement, en une transaction.
 * Les lignes déjà rapprochées (déjà réceptionnées) ne génèrent jamais de nouveau mouvement ; les factures
 * historiques sont refusées (leurs mouvements existent déjà).
 */
export async function confirmerReceptionFacture(
  db: Db | Tx,
  factureId: string,
  lignes: { ligneFactureId: string; quantite?: number }[],
  destination: { destination: "DEPOT" | "CHANTIER"; chantierId?: string | null },
  utilisateur: string,
) {
  return avecTransaction(
    db,
    async (tx) => {
      await verrouiller(tx, "FactureFournisseur", [factureId]);
      await verrouiller(tx, "LigneFactureFournisseur", lignes.map((l) => l.ligneFactureId));
      const facture = await tx.factureFournisseur.findUnique({ where: { id: factureId }, include: { lignes: true } });
      if (!facture) throw new ErreurMetier("Facture introuvable.", "INTROUVABLE");
      if (facture.statutStock === "HISTORIQUE") throw new ErreurMetier("Facture historique : le stock a déjà été comptabilisé par l'ancien système.", "FACTURE_HISTORIQUE");

      const g = await tx.rapprochementLivraisonFacture.groupBy({
        by: ["ligneFactureId"],
        where: { ligneFactureId: { in: facture.lignes.map((l) => l.id) }, statut: { not: "ANNULE" } },
        _sum: { quantite: true },
      });
      const deja = new Map(g.map((x) => [x.ligneFactureId, x._sum.quantite ?? 0]));

      const aRecevoir: { ligne: (typeof facture.lignes)[number]; quantite: number }[] = [];
      for (const demande of lignes) {
        const ligne = facture.lignes.find((l) => l.id === demande.ligneFactureId);
        if (!ligne) throw new ErreurMetier("Ligne de facture introuvable.", "LIGNE_INTROUVABLE");
        const reste = ligne.quantite - (deja.get(ligne.id) ?? 0);
        if (reste <= 0) continue; // déjà réceptionnée / rapprochée : jamais de second mouvement
        const q = Math.min(demande.quantite ?? reste, reste);
        if (q > 0) aRecevoir.push({ ligne, quantite: q });
      }
      if (aRecevoir.length === 0) return { dejaConfirmee: true, bonId: null as string | null, mouvementsCrees: 0 };

      const rang = await tx.bonLivraison.count({ where: { numero: { startsWith: `FACT-${facture.id}-` } } });
      const numero = `FACT-${facture.id}-${rang + 1}`;
      const bon = await creerBonLivraison(
        tx,
        {
          fournisseur: facture.fournisseur,
          numero,
          dateReception: new Date(),
          destination: destination.destination,
          chantierId: destination.chantierId ?? null,
          origine: "FACTURE_SANS_BL",
          observation: `Réception confirmée depuis la facture ${facture.numeroFacture ?? facture.id}`,
          lignes: aRecevoir.map(({ ligne, quantite }) => ({
            reference: ligne.reference,
            designation: ligne.designation,
            quantiteAnnoncee: quantite,
            quantiteRecue: quantite,
            prixDocument: prixDepuisFloat(ligne.prixUnitaire),
            creerArticle: true,
          })),
        },
        utilisateur,
      );
      if (bon.doublon) throw new ErreurMetier("Une réception existe déjà pour ce numéro : réessayer.", "DOUBLON");
      const res = await validerBonLivraison(tx, bon.bonId, utilisateur);

      const lignesLiv = await tx.ligneLivraison.findMany({ where: { bonId: bon.bonId }, orderBy: { createdAt: "asc" } });
      const allocations: AllocationEntree[] = lignesLiv.map((ll, i) => ({
        ligneFactureId: aRecevoir[i].ligne.id,
        ligneLivraisonId: ll.id,
        quantite: aRecevoir[i].quantite,
        methode: "MANUEL",
        confiance: 1,
      }));
      await appliquerRapprochements(tx, allocations, utilisateur);
      await tx.factureFournisseur.update({ where: { id: factureId }, data: { statutStock: "RECEPTION_CONFIRMEE" } });
      return { dejaConfirmee: false, bonId: bon.bonId, mouvementsCrees: res.mouvementsCrees };
    },
    { timeout: 60000, maxWait: 15000 },
  );
}
