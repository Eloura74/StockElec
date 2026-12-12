import {
  Decimal,
  arrondiMontant,
  lireMontant,
  type DecimalValue,
} from "@/lib/livraisons/normalisation";

/**
 * RÈGLE COMPTABLE FONDAMENTALE : un avoir est stocké avec des montants POSITIFS et représente une
 * DIMINUTION du montant dû. Quel que soit le signe imprimé par le fournisseur (positif, négatif ou mixte),
 * on prend la valeur absolue UNE SEULE FOIS ici ; l'effet comptable (-|x|) est appliqué à l'affichage
 * et dans les agrégats, jamais ré-inversé. Aucun autre module ne doit appliquer de signe aux avoirs stockés.
 */
export type SigneSource = "POSITIF" | "NEGATIF" | "MIXTE" | "NUL";

export type LigneAvoirBrute = {
  reference?: string;
  designation?: string;
  quantite?: number | null;
  montantHT: unknown;
  tva?: unknown;
};

export type AvoirNormalise = {
  signeSource: SigneSource;
  totalHT: Decimal;
  totalTVA: Decimal | null;
  totalTTC: Decimal | null;
  lignes: {
    reference: string;
    designation: string;
    quantite: number | null;
    montantHT: Decimal;
    tva: Decimal | null;
  }[];
  anomalies: string[];
};

export function normaliserAvoir(p: {
  totalHT?: unknown;
  totalTVA?: unknown;
  totalTTC?: unknown;
  lignes: LigneAvoirBrute[];
}): AvoirNormalise {
  const anomalies: string[] = [];
  const lignes = p.lignes.map((l) => {
    const m = lireMontant(l.montantHT);
    if (m === null)
      anomalies.push(
        `Montant illisible pour la ligne « ${l.reference || l.designation || "?"} »`,
      );
    return { brut: m, l };
  });
  const vus = lignes
    .map((x) => x.brut)
    .filter((m): m is Decimal => m !== null && !m.isZero());
  const neg = vus.filter((m) => m.isNeg()).length;
  const pos = vus.length - neg;
  const totalBrut = lireMontant(p.totalHT);
  let signeSource: SigneSource;
  if (vus.length === 0) {
    signeSource =
      totalBrut === null || totalBrut.isZero()
        ? "NUL"
        : totalBrut.isNeg()
          ? "NEGATIF"
          : "POSITIF";
  } else if (neg > 0 && pos > 0) {
    signeSource = "MIXTE";
    anomalies.push(
      "Lignes de signes mélangés : vérification manuelle requise (aucune ligne n'est recalculée automatiquement).",
    );
  } else signeSource = neg > 0 ? "NEGATIF" : "POSITIF";

  const abs = (v: Decimal | null) =>
    v === null ? null : arrondiMontant(v.abs());
  const lignesNorm = lignes.map(({ brut, l }) => ({
    reference: String(l.reference ?? "").trim(),
    designation: String(l.designation ?? "").trim(),
    quantite:
      typeof l.quantite === "number" ? Math.abs(Math.trunc(l.quantite)) : null,
    montantHT: abs(brut) ?? new Decimal(0),
    tva: abs(lireMontant(l.tva)),
  }));

  const somme = lignesNorm.reduce(
    (acc, l) => acc.plus(l.montantHT),
    new Decimal(0),
  );
  const totalHT = abs(totalBrut) ?? arrondiMontant(somme);
  if (
    totalBrut !== null &&
    lignesNorm.length > 0 &&
    !arrondiMontant(somme).equals(totalHT)
  ) {
    const ecart = totalHT.minus(somme).abs();
    if (ecart.gt(0.05)) {
      anomalies.push(
        `Total HT (${totalHT.toFixed(2)}) différent de la somme des lignes (${arrondiMontant(somme).toFixed(2)}).`,
      );
    }
  }
  const totalTVA = abs(lireMontant(p.totalTVA));
  const totalTTC = abs(lireMontant(p.totalTTC));
  if (
    totalTTC !== null &&
    totalTVA !== null &&
    !arrondiMontant(totalHT.plus(totalTVA)).equals(totalTTC) &&
    totalHT.plus(totalTVA).minus(totalTTC).abs().gt(0.05)
  ) {
    anomalies.push("HT + TVA ne correspond pas au TTC.");
  }
  if (totalHT.isZero() && lignesNorm.length === 0)
    anomalies.push("Avoir sans montant ni ligne.");
  return {
    signeSource,
    totalHT,
    totalTVA,
    totalTTC,
    lignes: lignesNorm,
    anomalies,
  };
}

import { CATEGORIES_AVOIR, type CategorieAvoir } from "./categories";
export { CATEGORIES_AVOIR, type CategorieAvoir };

/** Catégories qui supposent un mouvement PHYSIQUE (la sortie doit exister avant ou être confirmée à part). */
export const CATEGORIES_AVEC_SORTIE_PHYSIQUE: CategorieAvoir[] = [
  "RETOUR_PHYSIQUE",
];

/** Proposition de catégorie d'après le motif : jamais appliquée sans validation du gérant. */
export function proposerCategorieAvoir(motif: string | null | undefined): {
  categorie: CategorieAvoir;
  confiance: number;
} {
  const t = String(motif ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  const tests: [RegExp, CategorieAvoir, number][] = [
    [
      /doublon|double facturation|facture en double|facture deux fois/,
      "FACTURATION_DOUBLE",
      0.85,
    ],
    [
      /annulation de (la )?facture|facture annulee|annule la facture/,
      "FACTURE_ANNULEE",
      0.85,
    ],
    [/non livr|manquant|jamais livr|pas livr/, "NON_LIVRE", 0.8],
    [/retour|renvoye|repris|reprise/, "RETOUR_PHYSIQUE", 0.8],
    [
      /remise|ristourne|rfa|geste commercial|escompte/,
      "REMISE_COMMERCIALE",
      0.8,
    ],
    [
      /erreur de prix|prix|tarif|conditions tarifaires/,
      "CORRECTION_TARIFAIRE",
      0.75,
    ],
    [/quantite|qte|erreur de comptage/, "ERREUR_QUANTITE", 0.7],
  ];
  for (const [re, cat, conf] of tests)
    if (re.test(t)) return { categorie: cat, confiance: conf };
  return {
    categorie: t.trim() ? "AUTRE" : "A_CONFIRMER",
    confiance: t.trim() ? 0.3 : 0,
  };
}

export type StatutAvoir =
  | "ATTENDU"
  | "RECU"
  | "A_VERIFIER"
  | "RAPPROCHE"
  | "PARTIELLEMENT_RAPPROCHE"
  | "NON_RAPPROCHE"
  | "CONTESTE";

/**
 * Statut dérivé des montants réellement imputés. `CONTESTE` et `ATTENDU` sont posés explicitement par le gérant
 * et ne sont jamais écrasés par ce calcul.
 */
export function statutDepuisImputations(p: {
  totalHT: DecimalValue;
  impute: DecimalValue;
  statutActuel: StatutAvoir;
}): StatutAvoir {
  if (p.statutActuel === "CONTESTE" || p.statutActuel === "ATTENDU")
    return p.statutActuel;
  const total = new Decimal(p.totalHT);
  const impute = new Decimal(p.impute);
  if (impute.lte(0))
    return p.statutActuel === "A_VERIFIER" ? "A_VERIFIER" : "NON_RAPPROCHE";
  return impute.gte(total) ? "RAPPROCHE" : "PARTIELLEMENT_RAPPROCHE";
}
