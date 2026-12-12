import {
  cleReference,
  normaliserTexteDesignation,
  trouverArticleCatalogue,
  construireIndexCatalogue,
  type ArticleMinimal,
} from "@/lib/article-matching";
import type { DocumentExtrait, LigneExtraite } from "./extraction";

// sharp et pdf-parse sont des dépendances lourdes (binaires natifs / pdfjs-dist).
// Import DYNAMIQUE et tolérant : si l'environnement serveur ne les fournit pas,
// l'analyse qualité se dégrade en niveau INCONNU au lieu de faire échouer la route.
async function chargerSharp() {
  try {
    return (await import("sharp")).default;
  } catch {
    return null;
  }
}
async function chargerPdfParse() {
  try {
    return (await import("pdf-parse")).PDFParse;
  } catch {
    return null;
  }
}

/**
 * Couche DÉTERMINISTE de contrôle des extractions documentaires.
 *
 * Indépendante de Gemini : elle ne fait jamais confiance ni au score `confiance` ni aux
 * `avertissements` déclarés par le modèle (un LLM peut lire un chiffre de travers avec une
 * confiance affichée élevée — cas réellement observé). Elle applique des règles vérifiables :
 * qualité réelle du fichier (pixels, couche texte), champs manquants, unités inconnues,
 * incohérences arithmétiques, références douteuses, correspondances catalogue.
 *
 * Fonctions PUSS — aucune écriture, aucun accès réseau : réutilisable telle quelle sur les
 * extractions anciennes rejouées depuis le stockage (compatibilité des versions).
 */

// ---------------------------------------------------------------------------
// Seuils — tous calibrés sur les fixtures de tests/e2e/docs-fixtures.
// Chaque seuil est documenté ; ajuster ici revient à recalibrer la suite.
// ---------------------------------------------------------------------------
export const SEUILS = {
  /** Netteté : variance du Laplacien du niveau de gris (< seuil → flou marqué). Calibré : photo nette ≥ 250, flou 3 px ≈ 30-120. */
  netteteMin: 150,
  /** Contraste : écart-type moyen des canaux (0-255) (< seuil → document terne/illuminé mal). */
  contrasteMin: 35,
  /** Résolution minimale du plus petit côté en pixels (sous ce seuil les caractères deviennent illisibles). */
  largeurMinPx: 400,
  /** Écart relatif maximal toléré pour les incohérences de montants (|a-b|/max(|a|,|b|)). */
  ecartRelatif: 0.02,
  /** Écart absolu toléré en plus (arrondis de centimes sur les totaux). */
  ecartAbsoluEur: 0.05,
  /** Distance d'édition max entre deux références pour un signal « presque identiques ». */
  distanceRefSimilaire: 2,
  /** Distance d'édition max pour soupçonner une référence catalogue mal lue. */
  distanceRefCatalogue: 3,
  /** Quantité documentaire jugée anormale (pas invalide : signalée pour relecture). */
  quantiteAnormale: 9999,
  /** Longueur minimale plausible d'une référence fournisseur. */
  refMinLongueur: 4,
  /** Score déterministe sous lequel un avertissement global est forcé même sans avertissement IA. */
  scoreMinFiable: 0.7,
  /** Qualité DEGRADE plafonne la fiabilité déclarée à cette valeur. */
  fiabiliteMaxQualiteDegradee: 0.6,
  /** Nombre d'incertitudes au-delà duquel la fiabilité bascule FAIBLE. */
  incertitudesMaxMoyenne: 4,
} as const;

export type NiveauQualite = "OK" | "DEGRADE" | "ILLISIBLE" | "INCONNU";

export type QualiteDoc = {
  niveau: NiveauQualite;
  raisons: string[];
  metriques: {
    largeur?: number;
    hauteur?: number;
    nettete?: number;
    contraste?: number;
    /** true = le PDF porte une couche texte exploitable ; false = scan image pur. */
    coucheTexte?: boolean;
    pages?: number;
  };
};

export type ChampIncertain = {
  /** "document" (en-tête) ou "ligne" (avec numeroLigne 1-based). */
  cible: "document" | "ligne";
  numeroLigne?: number;
  champ: string;
  motif: string;
  /** bloquant = confirmation explicite requise avant validation. */
  severite: "bloquant" | "avertissement";
};

export type ResultatCatalogue = {
  statut: "CONNU" | "PROCHE" | "INCONNU";
  suggestion?: string;
};

export type ControleDocument = {
  /** Score déterministe 0..1 — pas une probabilité IA : proportion de règles vérifiables respectées. */
  score: number;
  fiabilite: "FORTE" | "MOYENNE" | "FAIBLE";
  qualite: QualiteDoc;
  incertitudes: ChampIncertain[];
  /** Avertissements GÉNÉRÉS par le contrôle (à fusionner dans extraction.avertissements côté appelant). */
  avertissements: string[];
  /** Résultat par référence extraite (clé = référence telle qu'imprimée). */
  catalogue: Record<string, ResultatCatalogue>;
};

const UNITES_CONNUES = new Set([
  "u",
  "pce",
  "pc",
  "pcs",
  "pièce",
  "piece",
  "unité",
  "unite",
  "unit",
  "m",
  "ml",
  "mètre",
  "metre",
  "boîte",
  "boite",
  "bt",
  "bte",
  "box",
  "lot",
  "sachet",
  "carton",
  "ctn",
  "couronne",
  "bobine",
  "touret",
  "rouleau",
  "kg",
  "g",
  "l",
  "paquet",
  "set",
  "jeu",
  "barre",
  "fut",
]);

/** Distance d'édition (Levenshtein) bornée — uniquement pour des références courtes. */
export function distanceEdition(
  a: string,
  b: string,
  max: number = SEUILS.distanceRefCatalogue,
): number {
  if (a === b) return 0;
  const la = a.length,
    lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la > 64 || lb > 64) return max + 1;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur = [i];
    let minLigne = i;
    for (let j = 1; j <= lb; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (cur[j] < minLigne) minLigne = cur[j];
    }
    if (minLigne > max) return max + 1; // abandon anticipé
    prev = cur;
  }
  return prev[lb];
}

// ---------------------------------------------------------------------------
// Qualité du fichier — pixels réels pour les images, couche texte pour les PDF.
// Jamais d'exception : un échec d'analyse se traduit par niveau INCONNU, pas par un crash.
// ---------------------------------------------------------------------------
export async function analyserQualite(
  octets: Buffer,
  mime: string,
): Promise<QualiteDoc> {
  const metriques: QualiteDoc["metriques"] = {};
  const raisons: string[] = [];
  try {
    if (mime.startsWith("image/")) {
      const sharpLib = await chargerSharp();
      if (!sharpLib) {
        return {
          niveau: "INCONNU",
          raisons: ["Analyse d'image indisponible sur cet environnement."],
          metriques,
        };
      }
      const img = sharpLib(octets, { failOn: "none" });
      const meta = await img.metadata();
      metriques.largeur = meta.width;
      metriques.hauteur = meta.height;
      const petitCote = Math.min(meta.width ?? 0, meta.height ?? 0);
      if (petitCote < SEUILS.largeurMinPx)
        raisons.push(
          `Résolution faible (${petitCote} px < ${SEUILS.largeurMinPx} px) : texte potentiellement illisible.`,
        );

      // Contraste : écart-type des canaux sur la vue réduite
      const stats = await img.stats();
      metriques.contraste = stats.channels.length
        ? stats.channels.reduce((s, c) => s + c.stdev, 0) /
          stats.channels.length
        : 0;
      if (metriques.contraste < SEUILS.contrasteMin)
        raisons.push(
          `Contraste faible (${metriques.contraste.toFixed(0)} < ${SEUILS.contrasteMin}) : lecture incertaine.`,
        );

      // Netteté : variance du Laplacien (noyau 3x3) sur image réduite en niveaux de gris
      const { data, info } = await sharpLib(octets, { failOn: "none" })
        .resize(256, 256, { fit: "fill" })
        .grayscale()
        .convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0] })
        .raw()
        .toBuffer({ resolveWithObject: true });
      let somme = 0,
        somme2 = 0;
      for (let i = 0; i < data.length; i++) {
        const v = data[i];
        somme += v;
        somme2 += v * v;
      }
      const n = data.length || 1;
      metriques.nettete = Math.round(somme2 / n - (somme / n) ** 2);
      if (metriques.nettete < SEUILS.netteteMin)
        raisons.push(
          `Image floue (netteté ${metriques.nettete} < ${SEUILS.netteteMin}) : reprenez la photo de préférence.`,
        );

      const niveau: NiveauQualite =
        metriques.nettete !== undefined &&
        metriques.nettete < SEUILS.netteteMin / 3
          ? "ILLISIBLE"
          : raisons.length > 0
            ? "DEGRADE"
            : "OK";
      return { niveau, raisons, metriques };
    }

    if (mime === "application/pdf") {
      const PDFParse = await chargerPdfParse();
      if (!PDFParse) {
        return {
          niveau: "INCONNU",
          raisons: ["Analyse PDF indisponible sur cet environnement."],
          metriques,
        };
      }
      const pdf = new PDFParse({ data: octets });
      // Appels séquentiels : l'instance partage son état de chargement interne
      const texte = await pdf.getText();
      const info = await pdf.getInfo();
      metriques.pages = info.total ?? info.pages;
      const lettres = (texte.text ?? "").replace(/\s+/g, "").length;
      metriques.coucheTexte = lettres > 100;
      if (!metriques.coucheTexte)
        raisons.push(
          "PDF sans couche texte exploitable : document scanné — la lecture repose sur l'image seule.",
        );
      return { niveau: "OK", raisons, metriques };
    }
  } catch {
    return {
      niveau: "INCONNU",
      raisons: ["Qualité du fichier non mesurable."],
      metriques,
    };
  }
  return { niveau: "INCONNU", raisons, metriques };
}

// ---------------------------------------------------------------------------
// Contrôles de contenu — règles déterministes sur l'extraction normalisée.
// ---------------------------------------------------------------------------
const estQuantitePhysiqueNegative = (l: LigneExtraite) =>
  (l.quantiteDocument ?? 0) < 0 || (l.quantiteRestante ?? 0) < 0;

export function controlerExtraction(
  x: DocumentExtrait,
  opts: { qualite?: QualiteDoc; catalogue?: ArticleMinimal[] } = {},
): ControleDocument {
  const incertitudes: ChampIncertain[] = [];
  const avertissements: string[] = [];
  const catalogue: Record<string, ResultatCatalogue> = {};

  const signaler = (
    cible: "document" | "ligne",
    champ: string,
    motif: string,
    severite: ChampIncertain["severite"] = "avertissement",
    numeroLigne?: number,
  ) =>
    incertitudes.push({
      cible,
      champ,
      motif,
      severite,
      ...(numeroLigne !== undefined ? { numeroLigne } : {}),
    });

  // -- 1. Informations manquantes (en-tête) -----------------------------------
  if (!x.fournisseur)
    signaler(
      "document",
      "fournisseur",
      "Fournisseur non lu sur le document.",
      "bloquant",
    );
  if (!x.numero)
    signaler(
      "document",
      "numero",
      "Numéro de document non lu — nécessaire à l'anti-doublon.",
      "bloquant",
    );
  if (!x.dateDocument)
    signaler(
      "document",
      "dateDocument",
      "Date du document absente ou illisible.",
    );
  if (x.lignes.length === 0)
    signaler(
      "document",
      "lignes",
      "Aucune ligne d'article extraite.",
      "bloquant",
    );

  // -- 2. Incohérences & anomalies par ligne ----------------------------------
  for (const [i, l] of x.lignes.entries()) {
    const n = i + 1;
    const nom = l.reference || l.designation || `ligne ${n}`;

    if (!l.reference)
      signaler(
        "ligne",
        "reference",
        `Ligne ${n} : référence absente — rapprochement manuel requis.`,
        "bloquant",
        n,
      );
    else if (cleReference(l.reference).length < SEUILS.refMinLongueur)
      signaler(
        "ligne",
        "reference",
        `Ligne ${n} (${nom}) : référence très courte, lecture douteuse.`,
        "avertissement",
        n,
      );

    if (l.quantiteDocument === null)
      signaler(
        "ligne",
        "quantiteDocument",
        `Ligne ${n} (${nom}) : quantité illisible — à saisir manuellement.`,
        "bloquant",
        n,
      );
    else if (l.quantiteDocument > SEUILS.quantiteAnormale)
      signaler(
        "ligne",
        "quantiteDocument",
        `Ligne ${n} (${nom}) : quantité ${l.quantiteDocument} anormalement élevée.`,
        "avertissement",
        n,
      );
    else if (!Number.isInteger(l.quantiteDocument))
      signaler(
        "ligne",
        "quantiteDocument",
        `Ligne ${n} (${nom}) : quantité non entière ${l.quantiteDocument} — vérifier unité/conditionnement.`,
        "avertissement",
        n,
      );
    else if (estQuantitePhysiqueNegative(l) && x.type !== "AVOIR")
      signaler(
        "ligne",
        "quantiteDocument",
        `Ligne ${n} (${nom}) : quantité négative sur un ${x.type.replace("_", " ").toLowerCase()} — invalide pour une réception.`,
        "bloquant",
        n,
      );

    if (l.unite && !UNITES_CONNUES.has(l.unite.toLowerCase().trim()))
      signaler(
        "ligne",
        "unite",
        `Ligne ${n} (${nom}) : unité « ${l.unite} » inconnue.`,
        "avertissement",
        n,
      );

    if (
      l.conditionnement !== null &&
      (l.conditionnement < 1 || l.conditionnement > 100_000)
    )
      signaler(
        "ligne",
        "conditionnement",
        `Ligne ${n} (${nom}) : conditionnement ${l.conditionnement} invraisemblable.`,
        "avertissement",
        n,
      );

    // Prix : un prix inconnu reste inconnu ; un prix LU mais incohérent est signalé
    if (l.prixUnitaire !== null && l.prixUnitaire <= 0 && x.type !== "AVOIR")
      signaler(
        "ligne",
        "prixUnitaire",
        `Ligne ${n} (${nom}) : prix unitaire ${l.prixUnitaire} € ≤ 0 sur un document non-avoir.`,
        "avertissement",
        n,
      );

    // Arithmétique de ligne : qte × prix ≈ montant HT (quand les trois sont lus)
    if (l.montantHT !== null && l.quantiteDocument && l.prixUnitaire !== null) {
      const attendu = l.quantiteDocument * l.prixUnitaire;
      if (!cohere(attendu, l.montantHT))
        signaler(
          "ligne",
          "montantHT",
          `Ligne ${n} (${nom}) : ${l.quantiteDocument} × ${l.prixUnitaire} € = ${attendu.toFixed(2)} € ≠ montant lu ${l.montantHT} €.`,
          "avertissement",
          n,
        );
    }
    // Reliquat : livré + restant ≈ commandé
    if (
      l.quantiteCommandee !== null &&
      l.quantiteDocument !== null &&
      l.quantiteRestante !== null
    ) {
      const attendu = l.quantiteDocument + l.quantiteRestante;
      if (attendu !== l.quantiteCommandee)
        signaler(
          "ligne",
          "quantiteRestante",
          `Ligne ${n} (${nom}) : livré ${l.quantiteDocument} + restant ${l.quantiteRestante} ≠ commandé ${l.quantiteCommandee}.`,
          "avertissement",
          n,
        );
    }
  }

  // -- 3. Références presque identiques ENTRE elles (fusion illisible ?) ------
  const refs = x.lignes
    .map((l) => l.reference)
    .filter((r) => cleReference(r).length >= SEUILS.refMinLongueur);
  for (let i = 0; i < refs.length; i++)
    for (let j = i + 1; j < refs.length; j++) {
      const d = distanceEdition(
        cleReference(refs[i]),
        cleReference(refs[j]),
        SEUILS.distanceRefSimilaire,
      );
      if (d > 0 && d <= SEUILS.distanceRefSimilaire)
        avertissements.push(
          `Références très proches « ${refs[i]} » / « ${refs[j]} » (écart ${d}) : vérifier qu'aucune ligne n'a été fusionnée.`,
        );
    }

  // -- 4. Correspondances catalogue -------------------------------------------
  if (opts.catalogue?.length) {
    const index = construireIndexCatalogue(opts.catalogue);
    const clesCatalogue = opts.catalogue
      .map((a) => cleReference(a.reference))
      .filter(Boolean);
    for (const [i, l] of x.lignes.entries()) {
      const ref = l.reference;
      if (!ref || cleReference(ref).length < SEUILS.refMinLongueur) continue;
      const r = trouverArticleCatalogue(index, {
        reference: ref,
        referenceFournisseur: l.referenceFabricant,
        codeBarre: l.codeBarre,
        fournisseur: x.fournisseur,
      });
      if (r.article) {
        catalogue[ref] = { statut: "CONNU" };
        continue;
      }
      // Pas de correspondance exacte : une référence catalogue à distance 1-2 est SUSPECTE
      // (chiffre lu de travers) — jamais fusionnée automatiquement, signalée pour choix manuel.
      let meilleure: { cle: string; d: number } | null = null;
      for (const cle of clesCatalogue) {
        const d = distanceEdition(
          cleReference(ref),
          cle,
          SEUILS.distanceRefCatalogue,
        );
        if (
          d > 0 &&
          d <= SEUILS.distanceRefSimilaire &&
          (!meilleure || d < meilleure.d)
        )
          meilleure = { cle, d };
      }
      if (meilleure) {
        const origine = opts.catalogue.find(
          (a) => cleReference(a.reference) === meilleure!.cle,
        );
        catalogue[ref] = { statut: "PROCHE", suggestion: origine?.reference };
        signaler(
          "ligne",
          "reference",
          `Ligne ${i + 1} : « ${ref} » ressemble à la référence catalogue « ${origine?.reference} » — lecture douteuse, confirmez l'article exact (jamais fusionné automatiquement).`,
          "bloquant",
          i + 1,
        );
      } else {
        catalogue[ref] = { statut: "INCONNU" };
      }
    }
  }

  // -- 5. Incohérences arithmétiques de total ---------------------------------
  const montantsLus = x.lignes.filter((l) => l.montantHT !== null);
  if (
    x.totalHT !== null &&
    montantsLus.length === x.lignes.length &&
    x.lignes.length > 0
  ) {
    const somme = montantsLus.reduce((s, l) => s + (l.montantHT ?? 0), 0);
    if (!cohere(somme, x.totalHT))
      avertissements.push(
        `Somme des lignes (${somme.toFixed(2)} € HT) ≠ total HT lu (${x.totalHT} €) : extraction à revérifier.`,
      );
  }
  if (x.totalHT !== null && x.totalTVA !== null && x.totalTTC !== null) {
    const attendu = x.totalHT + x.totalTVA;
    if (!cohere(attendu, x.totalTTC))
      avertissements.push(
        `HT ${x.totalHT} + TVA ${x.totalTVA} = ${attendu.toFixed(2)} € ≠ TTC lu ${x.totalTTC} €.`,
      );
  }

  // -- 6. Qualité du fichier → fiabilité forcée -------------------------------
  const qualite = opts.qualite ?? {
    niveau: "INCONNU" as const,
    raisons: [],
    metriques: {},
  };
  for (const r of qualite.raisons)
    avertissements.push(`Qualité document : ${r}`);
  if (qualite.niveau === "ILLISIBLE")
    signaler(
      "document",
      "qualite",
      "Document quasi illisible : chaque valeur doit être relue sur l'original.",
      "bloquant",
    );
  else if (qualite.niveau === "DEGRADE")
    signaler(
      "document",
      "qualite",
      "Qualité d'image dégradée : les champs lus à travers le flou peuvent être faux.",
      "avertissement",
    );

  // -- 7. Score déterministe ---------------------------------------------------
  // Règle documentée : 1 point départ. −0,12 par incertitude bloquante, −0,05 par
  // avertissement simple, −0,15 si qualité DEGRADE, −0,35 si ILLISIBLE. Plancher 0.
  // Un score < scoreMinFiable génère un avertissement MÊME si le modèle n'en a fourni aucun.
  let score = 1;
  score -= incertitudes.filter((c) => c.severite === "bloquant").length * 0.12;
  score -=
    incertitudes.filter((c) => c.severite === "avertissement").length * 0.05;
  if (qualite.niveau === "DEGRADE") score -= 0.15;
  if (qualite.niveau === "ILLISIBLE") score -= 0.35;
  score = Math.max(0, Math.round(score * 100) / 100);

  const nbBloquants = incertitudes.filter(
    (c) => c.severite === "bloquant",
  ).length;
  let fiabilite: ControleDocument["fiabilite"];
  if (
    qualite.niveau === "ILLISIBLE" ||
    nbBloquants >= 2 ||
    score < SEUILS.scoreMinFiable - 0.2
  )
    fiabilite = "FAIBLE";
  else if (
    qualite.niveau === "DEGRADE" ||
    nbBloquants >= 1 ||
    incertitudes.length > SEUILS.incertitudesMaxMoyenne ||
    score < SEUILS.scoreMinFiable
  )
    fiabilite = "MOYENNE";
  else fiabilite = "FORTE";

  // Confiance globale insuffisante (déclarée OU mesurée) → avertissement forcé
  if (score < SEUILS.scoreMinFiable || fiabilite !== "FORTE")
    avertissements.push(
      `Fiabilité d'extraction ${fiabilite.toLowerCase()} (score déterministe ${score}) : chaque champ doit être contrôlé avant validation.`,
    );

  return { score, fiabilite, qualite, incertitudes, avertissements, catalogue };
}

const cohere = (attendu: number, lu: number): boolean =>
  Math.abs(attendu - lu) <=
  Math.max(SEUILS.ecartAbsoluEur, Math.abs(attendu) * SEUILS.ecartRelatif);

/** Utile aux tests : désignation normalisée partagée (réutilise le vocabulaire du matching). */
export { normaliserTexteDesignation };
