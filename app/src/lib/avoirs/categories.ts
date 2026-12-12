/** Catégories d'avoir : module sans dépendance serveur (utilisable côté navigateur). */
export type CategorieAvoir =
  | "CORRECTION_TARIFAIRE"
  | "REMISE_COMMERCIALE"
  | "RETOUR_PHYSIQUE"
  | "NON_LIVRE"
  | "FACTURE_ANNULEE"
  | "FACTURATION_DOUBLE"
  | "ERREUR_QUANTITE"
  | "AUTRE"
  | "A_CONFIRMER";

export const CATEGORIES_AVOIR: CategorieAvoir[] = [
  "CORRECTION_TARIFAIRE",
  "REMISE_COMMERCIALE",
  "RETOUR_PHYSIQUE",
  "NON_LIVRE",
  "FACTURE_ANNULEE",
  "FACTURATION_DOUBLE",
  "ERREUR_QUANTITE",
  "AUTRE",
  "A_CONFIRMER",
];
