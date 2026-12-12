import {
  Decimal,
  arrondiMontant,
  arrondiPrix,
  type DecimalValue,
} from "./normalisation";

export type PrixStatut =
  | "PRIX_INCONNU"
  | "PRIX_ESTIME"
  | "PRIX_PROVISOIRE"
  | "PRIX_FACTURE"
  | "PRIX_REGULARISE";
export type PrixSource =
  | "BON_LIVRAISON"
  | "COMMANDE"
  | "DERNIER_ACHAT"
  | "CATALOGUE"
  | "MANUEL"
  | "AUCUN";

export type PrixChoisi = {
  prix: Decimal | null;
  source: PrixSource;
  statut: PrixStatut;
  /** Fiabilité : un prix inconnu n'est JAMAIS présenté comme un coût de 0 €. */
  fiabilite: "CONFIRME" | "PROVISOIRE" | "ESTIME" | "INCONNU";
};

const positif = (v: DecimalValue | null | undefined): Decimal | null => {
  if (v === null || v === undefined) return null;
  const d = new Decimal(v);
  return d.gt(0) ? arrondiPrix(d) : null;
};

/**
 * Stratégie de prix à la réception (ordre de priorité du cahier des charges) :
 * 1. prix explicite du bon de livraison, 2. prix de commande/devis, 3. dernier prix d'achat FACTURÉ du fournisseur,
 * 4. prix catalogue, 5. prix saisi manuellement, 6. inconnu. Une valeur <= 0 est traitée comme "absente"
 * (le catalogue historique contient 0 par défaut : ce n'est pas un prix).
 */
export function choisirPrixProvisoire(p: {
  prixBonLivraison?: DecimalValue | null;
  prixCommande?: DecimalValue | null;
  dernierAchatFacture?: DecimalValue | null;
  prixCatalogue?: DecimalValue | null;
  prixManuel?: DecimalValue | null;
}): PrixChoisi {
  const bl = positif(p.prixBonLivraison);
  if (bl)
    return {
      prix: bl,
      source: "BON_LIVRAISON",
      statut: "PRIX_PROVISOIRE",
      fiabilite: "PROVISOIRE",
    };
  const cmd = positif(p.prixCommande);
  if (cmd)
    return {
      prix: cmd,
      source: "COMMANDE",
      statut: "PRIX_PROVISOIRE",
      fiabilite: "PROVISOIRE",
    };
  const dernier = positif(p.dernierAchatFacture);
  if (dernier)
    return {
      prix: dernier,
      source: "DERNIER_ACHAT",
      statut: "PRIX_ESTIME",
      fiabilite: "ESTIME",
    };
  const cat = positif(p.prixCatalogue);
  if (cat)
    return {
      prix: cat,
      source: "CATALOGUE",
      statut: "PRIX_ESTIME",
      fiabilite: "ESTIME",
    };
  const man = positif(p.prixManuel);
  if (man)
    return {
      prix: man,
      source: "MANUEL",
      statut: "PRIX_PROVISOIRE",
      fiabilite: "PROVISOIRE",
    };
  return {
    prix: null,
    source: "AUCUN",
    statut: "PRIX_INCONNU",
    fiabilite: "INCONNU",
  };
}

/**
 * Écart financier d'une régularisation : (prix facturé - prix provisoire) x quantité, en € HT.
 * Retourne null si aucun prix provisoire n'existait (aucun écart calculable : surtout pas "tout le montant").
 */
export function ecartFinancier(
  prixProvisoire: DecimalValue | null | undefined,
  prixFacture: DecimalValue,
  quantite: number,
): Decimal | null {
  const pp = positif(prixProvisoire);
  if (!pp) return null;
  return arrondiMontant(new Decimal(prixFacture).minus(pp).times(quantite));
}

/** Valeur d'un stock (quantité x prix) avec séparation explicite confirmé / estimé / sans prix. */
export type LotValorisable = {
  quantite: number;
  prix: DecimalValue | null;
  statut: PrixStatut;
};

export function valoriserLots(lots: LotValorisable[]) {
  let confirme = new Decimal(0);
  let estime = new Decimal(0);
  let quantiteSansPrix = 0;
  for (const l of lots) {
    const prix = positif(l.prix);
    if (!prix) {
      quantiteSansPrix += l.quantite;
      continue;
    }
    const v = prix.times(l.quantite);
    if (l.statut === "PRIX_FACTURE" || l.statut === "PRIX_REGULARISE")
      confirme = confirme.plus(v);
    else estime = estime.plus(v);
  }
  return {
    confirme: arrondiMontant(confirme),
    estime: arrondiMontant(estime),
    quantiteSansPrix,
  };
}
