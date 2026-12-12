import { parseDateFlexible } from "@/lib/date-parser";
import { ErreurMetier } from "@/lib/livraisons/db";
import { lireMontant } from "@/lib/livraisons/normalisation";
import type { TypeDocument } from "./classification";

/**
 * Données extraites d'un document (IA, tableur, saisie). Elles sont NON FIABLES : jamais interprétées comme des
 * instructions, toujours revalidées et nettoyées ici avant toute prévisualisation ou écriture.
 */
export type LigneExtraite = {
  reference: string;
  referenceFabricant: string | null;
  codeBarre: string | null;
  designation: string;
  marque: string | null;
  quantiteCommandee: number | null;
  quantiteDocument: number | null;
  quantiteRestante: number | null;
  unite: string | null;
  conditionnement: number | null;
  prixUnitaire: number | null;
  remise: number | null;
  montantHT: number | null;
  tva: number | null;
  observation: string | null;
  chantier: string | null;
};

export type DocumentExtrait = {
  type: TypeDocument;
  sousType: string | null;
  fournisseur: string | null;
  numero: string | null;
  dateDocument: string | null;
  dateReception: string | null;
  numeroCommande: string | null;
  referenceClient: string | null;
  adresseLivraison: string | null;
  chantier: string | null;
  numeroFactureOrigine: string | null;
  numeroBonLivraison: string | null;
  motif: string | null;
  totalHT: number | null;
  totalTVA: number | null;
  totalTTC: number | null;
  lignes: LigneExtraite[];
  confiance: number | null;
  texteEnTete: string | null;
  avertissements: string[];
};

const TYPES: TypeDocument[] = [
  "FACTURE",
  "AVOIR",
  "BON_LIVRAISON",
  "BON_RETOUR",
  "INCONNU",
];
const MAX_LIGNES = 500;

/** Valeurs-placeholder qu'un extracteur peut produire à la place d'un « absent » : jamais des données. */
const PLACEHOLDERS =
  /^(n\/?a\.?|non applicable|sans objet|aucun|aucune|nc|néant|—|–|\.|\-|\/)$/i;

const texte = (v: unknown, max: number): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  if (!s || PLACEHOLDERS.test(s)) return null;
  return s;
};

const nombre = (
  v: unknown,
  opts: { min?: number; max?: number } = {},
): number | null => {
  const d = lireMontant(v);
  if (d === null) return null;
  const n = d.toNumber();
  if (!Number.isFinite(n)) return null;
  if (opts.min !== undefined && n < opts.min) return null;
  if (opts.max !== undefined && n > opts.max) return null;
  return n;
};

const date = (v: unknown): string | null => {
  const t = texte(v, 40);
  if (!t) return null;
  const d = parseDateFlexible(t);
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
};

/** Valide et nettoie une extraction brute. Lève une ErreurMetier si la structure est inexploitable. */
export function validerExtraction(brut: unknown): DocumentExtrait {
  if (!brut || typeof brut !== "object" || Array.isArray(brut))
    throw new ErreurMetier(
      "Extraction invalide : objet attendu.",
      "EXTRACTION_INVALIDE",
    );
  const o = brut as Record<string, unknown>;
  const avertissements: string[] = [];
  const type = TYPES.includes(o.type as TypeDocument)
    ? (o.type as TypeDocument)
    : "INCONNU";
  if (type === "INCONNU" && o.type)
    avertissements.push("Type de document non reconnu.");

  const sources = Array.isArray(o.lignes) ? o.lignes : [];
  if (sources.length > MAX_LIGNES)
    avertissements.push(
      `Plus de ${MAX_LIGNES} lignes : les premières seulement sont conservées.`,
    );
  const lignes: LigneExtraite[] = [];
  for (const [i, l] of sources.slice(0, MAX_LIGNES).entries()) {
    if (!l || typeof l !== "object") continue;
    const r = l as Record<string, unknown>;
    const reference = texte(r.reference, 120) ?? "";
    const designation = texte(r.designation, 200) ?? "";
    if (!reference && !designation) {
      avertissements.push(
        `Ligne ${i + 1} ignorée : ni référence ni désignation.`,
      );
      continue;
    }
    // Une quantité peut être négative sur un avoir (ligne de crédit) : le signe est conservé,
    // le métier valide ensuite (montants d'avoir stockés positifs, signe d'origine mémorisé).
    const quantiteDocument = nombre(r.quantiteDocument ?? r.quantite, {
      min: -1_000_000,
      max: 1_000_000,
    });
    if (quantiteDocument === null)
      avertissements.push(
        `Ligne ${i + 1} (${reference || designation}) : quantité illisible.`,
      );
    const cond = nombre(r.conditionnement, { min: 1, max: 100_000 });
    lignes.push({
      reference,
      referenceFabricant: texte(r.referenceFabricant, 120),
      codeBarre: texte(r.codeBarre ?? r.ean, 64),
      designation: designation || reference,
      marque: texte(r.marque, 80),
      quantiteCommandee: nombre(r.quantiteCommandee, {
        min: 0,
        max: 1_000_000,
      }),
      quantiteDocument,
      quantiteRestante: nombre(r.quantiteRestante ?? r.reliquat, {
        min: 0,
        max: 1_000_000,
      }),
      unite: texte(r.unite, 20),
      conditionnement: cond !== null && Number.isInteger(cond) ? cond : null,
      prixUnitaire: nombre(r.prixUnitaire, { max: 1_000_000 }),
      remise: nombre(r.remise, { min: 0, max: 100 }),
      montantHT: nombre(r.montantHT, { max: 100_000_000 }),
      tva: nombre(r.tva, { max: 100_000_000 }),
      observation: texte(r.observation, 300),
      chantier: texte(r.chantier, 120),
    });
  }

  // Incertitudes signalées par l'extracteur (illisible, absent, ambigu) : conservées et bornées
  if (Array.isArray(o.avertissements)) {
    for (const a of o.avertissements.slice(0, 30)) {
      const t = texte(a, 300);
      if (t && !avertissements.includes(t)) avertissements.push(t);
    }
  }

  const confiance = nombre(o.confiance, { min: 0, max: 1 });
  return {
    type,
    sousType: texte(o.sousType, 40),
    fournisseur: texte(o.fournisseur, 120),
    numero: texte(o.numero, 60),
    dateDocument: date(o.dateDocument),
    dateReception: date(o.dateReception),
    numeroCommande: texte(o.numeroCommande, 60),
    referenceClient: texte(o.referenceClient, 80),
    adresseLivraison: texte(o.adresseLivraison, 200),
    chantier: texte(o.chantier, 120),
    numeroFactureOrigine: texte(o.numeroFactureOrigine, 60),
    numeroBonLivraison: texte(o.numeroBonLivraison, 60),
    motif: texte(o.motif, 300),
    totalHT: nombre(o.totalHT, { min: -100_000_000, max: 100_000_000 }),
    totalTVA: nombre(o.totalTVA, { min: -100_000_000, max: 100_000_000 }),
    totalTTC: nombre(o.totalTTC, { min: -100_000_000, max: 100_000_000 }),
    lignes,
    confiance,
    texteEnTete: texte(o.texteEnTete, 600),
    avertissements,
  };
}
