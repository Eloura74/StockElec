import { Decimal, arrondiMontant, arrondiPrix, type DecimalValue } from "./normalisation";

/**
 * RÈGLE D'ATTRIBUTION DES COÛTS AUX CHANTIERS (modèle événementiel, sans lots) :
 * le matériel sorti vers un chantier est valorisé au COÛT MOYEN PONDÉRÉ (CUMP) des réceptions validées de l'article.
 *  - prix d'une réception = prix FACTURÉ s'il existe (confirmé), sinon prix provisoire/estimé ;
 *  - une réception sans aucun prix n'est PAS valorisée à 0 € : ses unités sont comptées « sans valorisation » ;
 *  - le coût d'un article est « confirmé » uniquement si TOUTES les réceptions valorisées qui le composent le sont.
 * Quand plusieurs réceptions sont mélangées, le coût exact d'une unité n'est pas connu : on affiche une moyenne, étiquetée.
 * Cette méthode complète (et ne remplace pas) le calcul par facture existant ; elle ne modifie aucun mouvement physique.
 */
export type ReceptionCout = { quantite: number; prixFacture: DecimalValue | null; prixUnitaire: DecimalValue | null };

export type CoutArticle = {
  cump: Decimal | null;
  confirme: boolean;
  quantiteValorisee: number;
  quantiteSansPrix: number;
};

const positif = (v: DecimalValue | null | undefined) => (v === null || v === undefined ? null : new Decimal(v).gt(0) ? new Decimal(v) : null);

export function coutMoyenArticle(receptions: ReceptionCout[]): CoutArticle {
  let somme = new Decimal(0);
  let q = 0;
  let sansPrix = 0;
  let toutConfirme = true;
  for (const r of receptions) {
    if (r.quantite <= 0) continue;
    const facture = positif(r.prixFacture);
    const prix = facture ?? positif(r.prixUnitaire);
    if (!prix) {
      sansPrix += r.quantite;
      continue;
    }
    if (!facture) toutConfirme = false;
    somme = somme.plus(prix.times(r.quantite));
    q += r.quantite;
  }
  return { cump: q > 0 ? arrondiPrix(somme.div(q)) : null, confirme: q > 0 && toutConfirme, quantiteValorisee: q, quantiteSansPrix: sansPrix };
}

export type CoutChantier = {
  confirme: Decimal;
  estime: Decimal;
  /** Unités sorties sur le chantier dont le coût est inconnu (aucune réception valorisée). */
  quantiteSansValorisation: number;
};

export function coutChantier(lignes: { quantite: number; cout: CoutArticle }[]): CoutChantier {
  let confirme = new Decimal(0);
  let estime = new Decimal(0);
  let sans = 0;
  for (const l of lignes) {
    if (l.quantite <= 0) continue;
    if (!l.cout.cump) {
      sans += l.quantite;
      continue;
    }
    const v = l.cout.cump.times(l.quantite);
    if (l.cout.confirme) confirme = confirme.plus(v);
    else estime = estime.plus(v);
  }
  return { confirme: arrondiMontant(confirme), estime: arrondiMontant(estime), quantiteSansValorisation: sans };
}
