import { Decimal, arrondiMontant, type DecimalValue } from "./normalisation";

/**
 * Rapprochement facture <-> livraison : logique PURE (sans base de données), testable.
 * Rien n'est jamais appliqué ici ; ces fonctions ne font que PROPOSER. L'écriture se fait dans un service
 * transactionnel qui revérifie toutes les quantités sous verrou.
 */

export type LigneLivraisonOuverte = {
  id: string;
  bonId: string;
  bonNumeroCle: string;
  dateReception: Date;
  createdAt?: Date;
  articleId: string | null;
  /** Toutes les clés d'identité normalisées (cleReference) de la ligne : référence interne, fournisseur, fabricant, EAN, originale. */
  cles: string[];
  quantiteRecue: number;
  quantiteDejaFacturee: number;
  prixProvisoire: DecimalValue | null;
  /** Bon importé après coup et déjà comptabilisé par l'ancien système (achat par facture) : jamais rapprochable. */
  bonDejaComptabilise: boolean;
  bonAnnule?: boolean;
};

export type LigneFactureARapprocher = {
  id: string;
  reference: string;
  referenceCle: string;
  quantite: number;
  quantiteDejaRapprochee: number;
  prixUnitaire: DecimalValue;
};

export type Methode = "NUMERO_BL" | "REFERENCE" | "FIFO_PROPOSE";

export type Allocation = {
  ligneFactureId: string;
  ligneLivraisonId: string;
  bonId: string;
  quantite: number;
  methode: Methode;
  confiance: number;
  /** Vrai : le gérant DOIT confirmer (jamais appliqué automatiquement). */
  ambigu: boolean;
  raison: string;
};

export type PropositionLigne = {
  ligneFactureId: string;
  allocations: Allocation[];
  quantiteNonCouverte: number;
  /** Plusieurs articles/bons plausibles : aucun choix automatique, la liste est soumise au gérant. */
  choixAmbigus: { ligneLivraisonId: string; articleId: string | null; bonId: string }[];
  anomalies: string[];
};

const restant = (l: LigneLivraisonOuverte) => Math.max(0, l.quantiteRecue - l.quantiteDejaFacturee);

export function proposerRapprochements(p: {
  lignesFacture: LigneFactureARapprocher[];
  ouvertes: LigneLivraisonOuverte[];
  /** Clés (cleNumeroDocument) des numéros de BL cités par la facture. */
  numerosBlCites?: string[];
}): PropositionLigne[] {
  const cites = new Set(p.numerosBlCites ?? []);
  // Consommation simulée : deux lignes de facture ne peuvent pas se partager le même reste de livraison
  const consomme = new Map<string, number>();
  const reste = (l: LigneLivraisonOuverte) => restant(l) - (consomme.get(l.id) ?? 0);

  return p.lignesFacture.map((lf) => {
    const aCouvrir = Math.max(0, lf.quantite - lf.quantiteDejaRapprochee);
    const anomalies: string[] = [];
    const base = p.ouvertes.filter(
      (o) => !o.bonDejaComptabilise && !o.bonAnnule && reste(o) > 0 && lf.referenceCle !== "" && o.cles.includes(lf.referenceCle),
    );
    if (aCouvrir === 0) {
      return { ligneFactureId: lf.id, allocations: [], quantiteNonCouverte: 0, choixAmbigus: [], anomalies: ["Ligne déjà entièrement rapprochée."] };
    }
    if (base.length === 0) {
      const historique = p.ouvertes.some((o) => o.bonDejaComptabilise && o.cles.includes(lf.referenceCle));
      anomalies.push(
        historique
          ? "Livraison déjà comptabilisée par l'ancien système : aucun rapprochement (pas de doublon)."
          : "Aucune livraison réceptionnée ouverte pour cette référence (facturé mais jamais réceptionné ?).",
      );
      return { ligneFactureId: lf.id, allocations: [], quantiteNonCouverte: aCouvrir, choixAmbigus: [], anomalies };
    }

    // Plusieurs articles distincts derrière la même clé : on ne choisit pas
    const articles = new Set(base.map((o) => o.articleId ?? `?${o.id}`));
    if (articles.size > 1) {
      anomalies.push("Plusieurs articles correspondent à cette référence : choix manuel requis.");
      return {
        ligneFactureId: lf.id,
        allocations: [],
        quantiteNonCouverte: aCouvrir,
        choixAmbigus: base.map((o) => ({ ligneLivraisonId: o.id, articleId: o.articleId, bonId: o.bonId })),
        anomalies,
      };
    }

    const parNumero = cites.size > 0 ? base.filter((o) => cites.has(o.bonNumeroCle)) : [];
    const candidats = parNumero.length > 0 ? parNumero : base;
    const methodeBase: Methode = parNumero.length > 0 ? "NUMERO_BL" : candidats.length === 1 ? "REFERENCE" : "FIFO_PROPOSE";
    const ordonnes = [...candidats].sort(
      (a, b) => a.dateReception.getTime() - b.dateReception.getTime() || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
    );

    const allocations: Allocation[] = [];
    let manque = aCouvrir;
    for (const o of ordonnes) {
      if (manque <= 0) break;
      const q = Math.min(manque, reste(o));
      if (q <= 0) continue;
      allocations.push({
        ligneFactureId: lf.id,
        ligneLivraisonId: o.id,
        bonId: o.bonId,
        quantite: q,
        methode: methodeBase,
        confiance: 0,
        ambigu: false,
        raison: "",
      });
      consomme.set(o.id, (consomme.get(o.id) ?? 0) + q);
      manque -= q;
    }

    const bonsDistincts = new Set(allocations.map((a) => a.bonId));
    const multiBons = bonsDistincts.size > 1;
    for (const a of allocations) {
      if (a.methode === "NUMERO_BL") {
        a.confiance = 0.95;
        a.ambigu = false;
        a.raison = "Numéro de bon de livraison cité par la facture";
      } else if (a.methode === "REFERENCE" && !multiBons) {
        a.confiance = 0.85;
        a.ambigu = false;
        a.raison = "Référence identique, une seule livraison ouverte";
      } else {
        a.confiance = 0.65;
        a.ambigu = true;
        a.raison = "Plusieurs livraisons compatibles : répartition chronologique proposée, à confirmer";
      }
    }
    if (manque > 0) anomalies.push(`Quantité facturée supérieure aux quantités réceptionnées (${manque} non couvertes) : aucune entrée de stock automatique.`);
    return { ligneFactureId: lf.id, allocations, quantiteNonCouverte: Math.max(0, manque), choixAmbigus: [], anomalies };
  });
}

/** Sous-ensemble sûr à appliquer sans confirmation : jamais d'ambiguïté, confiance élevée. */
export function allocationsAutomatiques(propositions: PropositionLigne[]): Allocation[] {
  return propositions.flatMap((p) => p.allocations.filter((a) => !a.ambigu && a.confiance >= 0.85));
}

export type StatutRapprochement =
  | "NON_FACTURE"
  | "PARTIELLEMENT_FACTURE"
  | "FACTURE"
  | "ECART_DE_QUANTITE"
  | "ECART_DE_PRIX"
  | "A_VERIFIER"
  | "LITIGE"
  | "REGULARISE";

/**
 * Statut dérivé UNIQUEMENT des quantités et montants réellement rapprochés (jamais stocké à la main),
 * sauf litige explicitement posé par le gérant.
 */
export function statutRapprochementLigne(p: {
  quantiteRecue: number;
  quantiteFacturee: number;
  ecartPrixTotal?: DecimalValue | null;
  ecartRegularise?: boolean;
  litige?: boolean;
  aVerifier?: boolean;
}): StatutRapprochement {
  if (p.litige) return "LITIGE";
  if (p.quantiteFacturee > p.quantiteRecue) return "ECART_DE_QUANTITE";
  if (p.aVerifier) return "A_VERIFIER";
  if (p.quantiteFacturee <= 0) return "NON_FACTURE";
  if (p.quantiteFacturee < p.quantiteRecue) return "PARTIELLEMENT_FACTURE";
  const ecart = p.ecartPrixTotal === null || p.ecartPrixTotal === undefined ? null : new Decimal(p.ecartPrixTotal);
  if (ecart && !ecart.isZero()) return p.ecartRegularise ? "REGULARISE" : "ECART_DE_PRIX";
  return "FACTURE";
}

export type AnomalieFacture = { code: string; ligneFactureId?: string; message: string };

/** Contrôles d'écarts au niveau d'une facture (diagnostic : n'effectue AUCUNE correction physique). */
export function detecterEcartsFacture(p: {
  lignes: { id: string; reference: string; quantite: number; prixUnitaire: DecimalValue; quantiteRapprochee: number; prixMoyenProvisoire: DecimalValue | null }[];
  seuilPrixRelatif?: number;
}): AnomalieFacture[] {
  const seuil = p.seuilPrixRelatif ?? 0.05;
  const res: AnomalieFacture[] = [];
  for (const l of p.lignes) {
    if (l.quantiteRapprochee === 0) {
      res.push({ code: "FACTURE_SANS_RECEPTION", ligneFactureId: l.id, message: `« ${l.reference} » facturé sans réception rapprochée.` });
    } else if (l.quantite > l.quantiteRapprochee) {
      res.push({
        code: "FACTURE_SUPERIEURE_LIVRAISON",
        ligneFactureId: l.id,
        message: `« ${l.reference} » : ${l.quantite} facturé(s) pour ${l.quantiteRapprochee} réceptionné(s). Aucune entrée de stock automatique.`,
      });
    } else if (l.quantite < l.quantiteRapprochee) {
      res.push({ code: "FACTURE_INFERIEURE_LIVRAISON", ligneFactureId: l.id, message: `« ${l.reference} » : facturation partielle (${l.quantite} sur ${l.quantiteRapprochee}).` });
    }
    if (l.prixMoyenProvisoire !== null) {
      const pp = new Decimal(l.prixMoyenProvisoire);
      if (pp.gt(0) && new Decimal(l.prixUnitaire).minus(pp).abs().div(pp).gt(seuil)) {
        res.push({ code: "PRIX_ANORMAL", ligneFactureId: l.id, message: `« ${l.reference} » : prix facturé ${new Decimal(l.prixUnitaire).toFixed(4)} contre ${pp.toFixed(4)} estimé.` });
      }
    }
  }
  return res;
}

export function montantRapproche(quantite: number, prix: DecimalValue): Decimal {
  return arrondiMontant(new Decimal(prix).times(quantite));
}
