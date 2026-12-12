import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { cleReference } from "@/lib/article-matching";

export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;
export type DecimalValue = Prisma.Decimal.Value;

const SUFFIXES_SOCIETE = new Set([
  "SA",
  "SAS",
  "SARL",
  "EURL",
  "SASU",
  "SNC",
  "SCI",
  "FRANCE",
  "SOCIETE",
  "ETS",
  "ETABLISSEMENTS",
]);

/**
 * Clé normalisée d'un fournisseur : majuscules, sans accents, sans ponctuation ni forme juridique.
 * "Rexel France S.A." et "REXEL" donnent la même clé.
 */
export function cleFournisseur(nom: unknown): string {
  const mots = String(nom ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\./g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const utiles = mots.filter((m) => !SUFFIXES_SOCIETE.has(m));
  return (utiles.length > 0 ? utiles : mots).join("");
}

/**
 * Clé normalisée d'un numéro de document (BL, facture, avoir) : sans espaces ni ponctuation,
 * sans zéros initiaux ("BL-00123" == "bl 123"). Deux numéros ne différant que par la casse,
 * la ponctuation ou les zéros initiaux sont donc traités comme le même document (anti-doublon prudent).
 */
export function cleNumeroDocument(numero: unknown): string {
  const brut = cleReference(numero);
  return brut.replace(/^0+(?=[A-Z0-9])/, "").replace(/^([A-Z]+)0+(?=\d)/, "$1");
}

export function empreinteSha256(donnees: Buffer | Uint8Array): string {
  return crypto.createHash("sha256").update(donnees).digest("hex");
}

/** Arrondi financier unique : 2 décimales pour les montants, 4 pour les prix unitaires, demi supérieur. */
export function arrondiMontant(v: Prisma.Decimal.Value): Prisma.Decimal {
  return new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}
export function arrondiPrix(v: Prisma.Decimal.Value): Prisma.Decimal {
  return new Decimal(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
}

/** Convertit un nombre issu d'un document (virgule décimale, espaces, symbole €) en Decimal, ou null. */
export function lireMontant(v: unknown): Prisma.Decimal | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? new Decimal(v) : null;
  const s = String(v)
    .replace(/[€\s\u00a0]/g, "")
    .replace(/^\((.*)\)$/, "-$1")
    .replace(/,(?=\d{1,4}$)/, ".")
    .replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return new Decimal(s);
}

export type ConversionLigne = {
  /** Quantité physique en unités de stock (entier strictement positif). */
  quantiteUnites: number;
  /** Prix par unité de stock (4 décimales) ou null si inconnu. */
  prixUnitaire: Prisma.Decimal | null;
};

/**
 * Conditionnements : "10 boîtes de 100" avec un prix de 150 € la boîte
 * => 1000 unités à 1,5000 € l'unité. `conditionnement` = unités de stock par unité du document.
 * Lève une erreur si le résultat n'est pas un entier : on ne devine jamais une quantité physique.
 */
export function convertirLigneDocument(p: {
  quantiteDocument: number;
  conditionnement?: number | null;
  prixDocument?: Prisma.Decimal.Value | null;
}): ConversionLigne {
  const cond = p.conditionnement ?? 1;
  if (!Number.isInteger(cond) || cond < 1)
    throw new Error("Conditionnement invalide (entier >= 1 attendu).");
  if (!Number.isFinite(p.quantiteDocument) || p.quantiteDocument <= 0)
    throw new Error("Quantité invalide (> 0 attendu).");
  const q = new Decimal(p.quantiteDocument).times(cond);
  if (!q.isInteger())
    throw new Error(
      "La quantité physique obtenue n'est pas un entier : saisir la quantité en unités.",
    );
  const prix =
    p.prixDocument === null ||
    p.prixDocument === undefined ||
    new Decimal(p.prixDocument).lte(0)
      ? null
      : arrondiPrix(new Decimal(p.prixDocument).div(cond));
  return { quantiteUnites: q.toNumber(), prixUnitaire: prix };
}
