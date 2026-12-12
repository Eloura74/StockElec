/**
 * Classification d'un document fournisseur à partir de son CONTENU (texte extrait ou fourni par le moteur),
 * jamais uniquement du nom du fichier ni du signe d'un montant. Fonction pure et déterministe.
 */
export type TypeDocument =
  | "FACTURE"
  | "AVOIR"
  | "BON_LIVRAISON"
  | "BON_RETOUR"
  | "INCONNU";

export type SousTypeAvoir = "TOTAL" | "PARTIEL" | "COMMERCIAL" | "NOTE_DE_CREDIT" | null;

export type ResultatClassification = {
  type: TypeDocument;
  sousType: SousTypeAvoir;
  confiance: number; // 0..1
  indices: string[];
  /** Vrai si deux types plausibles sont proches : le gérant doit confirmer le type. */
  ambigu: boolean;
};

const normaliser = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[\u2018\u2019']/g, "'")
    .replace(/\s+/g, " ");

type Regle = { type: Exclude<TypeDocument, "INCONNU">; motif: RegExp; poids: number; libelle: string; entete?: boolean };

const REGLES: Regle[] = [
  // Avoirs : un titre explicite est la preuve la plus forte
  { type: "AVOIR", motif: /\bFACTURE D'AVOIR\b/, poids: 6, libelle: "titre « facture d'avoir »", entete: true },
  { type: "AVOIR", motif: /\bNOTE DE CREDIT\b/, poids: 6, libelle: "titre « note de crédit »", entete: true },
  { type: "AVOIR", motif: /\bAVOIR (N|NO|N°|NUMERO)\b|\bN° D'AVOIR\b|\bNUMERO D'AVOIR\b/, poids: 5, libelle: "numéro d'avoir", entete: true },
  { type: "AVOIR", motif: /^\s*AVOIR\b/m, poids: 5, libelle: "mot « AVOIR » en tête de ligne", entete: true },
  { type: "AVOIR", motif: /\bCREDIT NOTE\b/, poids: 5, libelle: "credit note", entete: true },
  { type: "AVOIR", motif: /\bAVOIR SUR FACTURE\b|\bRELATIF A LA FACTURE\b|\bANNULE ET REMPLACE LA FACTURE\b/, poids: 2, libelle: "renvoi à une facture d'origine" },
  // Bons de livraison
  { type: "BON_LIVRAISON", motif: /\bBON DE LIVRAISON\b/, poids: 6, libelle: "titre « bon de livraison »", entete: true },
  { type: "BON_LIVRAISON", motif: /\bBL (N|NO|N°)\b|\bN° BL\b|\bDELIVERY NOTE\b|\bBORDEREAU DE LIVRAISON\b/, poids: 5, libelle: "numéro / bordereau de livraison", entete: true },
  { type: "BON_LIVRAISON", motif: /\bQTE (LIVREE|COMMANDEE|RESTANTE)\b|\bQUANTITE LIVREE\b|\bRELIQUAT\b|\bRESTE A LIVRER\b/, poids: 2, libelle: "colonnes de livraison" },
  // Bons de retour
  { type: "BON_RETOUR", motif: /\bBON DE RETOUR\b|\bRETURN (NOTE|AUTHORI[SZ]ATION)\b|\bRMA\b/, poids: 6, libelle: "titre « bon de retour »", entete: true },
  // Factures
  { type: "FACTURE", motif: /\bFACTURE\b(?! D'AVOIR)/, poids: 4, libelle: "mot « facture »", entete: true },
  { type: "FACTURE", motif: /\bECHEANCE\b|\bMODE DE REGLEMENT\b|\bNET A PAYER\b|\bTOTAL TTC\b/, poids: 2, libelle: "mentions de paiement" },
];

export function classifierDocument(p: {
  texte: string;
  nomFichier?: string | null;
  /** Montant total HT signé tel que lu sur le document (indice faible uniquement). */
  totalHT?: number | null;
}): ResultatClassification {
  const texte = normaliser(p.texte || "");
  if (texte.trim().length < 10) {
    return { type: "INCONNU", sousType: null, confiance: 0, indices: ["contenu insuffisant"], ambigu: false };
  }
  const debut = texte.slice(0, 600);
  const scores: Record<string, number> = { FACTURE: 0, AVOIR: 0, BON_LIVRAISON: 0, BON_RETOUR: 0 };
  const indices: string[] = [];

  for (const r of REGLES) {
    const zone = r.entete ? debut : texte;
    if (r.motif.test(zone)) {
      scores[r.type] += r.poids;
      indices.push(`${r.type}: ${r.libelle}`);
    } else if (r.entete && r.motif.test(texte)) {
      scores[r.type] += r.poids / 3;
      indices.push(`${r.type}: ${r.libelle} (hors en-tête)`);
    }
  }

  // Indices faibles : jamais décisifs seuls
  if (typeof p.totalHT === "number" && p.totalHT < 0) {
    scores.AVOIR += 1;
    indices.push("AVOIR: total négatif (indice faible)");
  }
  const nom = normaliser(p.nomFichier || "");
  if (/\bAVOIR\b|\bAV[-_ ]?\d/.test(nom)) {
    scores.AVOIR += 0.5;
    indices.push("AVOIR: nom de fichier (indice très faible)");
  } else if (/\bBL\b|LIVRAISON/.test(nom)) {
    scores.BON_LIVRAISON += 0.5;
    indices.push("BON_LIVRAISON: nom de fichier (indice très faible)");
  }

  // Un avoir cite toujours « facture » : le titre d'avoir l'emporte sur le mot facture
  if (scores.AVOIR >= 5) scores.FACTURE = Math.min(scores.FACTURE, scores.AVOIR - 1);

  const classes = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [meilleur, score] = classes[0];
  const second = classes[1][1];
  if (score < 3) {
    return { type: "INCONNU", sousType: null, confiance: Math.min(0.3, score / 10), indices, ambigu: false };
  }
  const type = meilleur as TypeDocument;
  const marge = score - second;
  const confiance = Math.max(0.3, Math.min(0.99, 0.5 + marge / 12));
  const ambigu = marge < 2;

  let sousType: SousTypeAvoir = null;
  if (type === "AVOIR") {
    if (/\bNOTE DE CREDIT\b/.test(texte)) sousType = "NOTE_DE_CREDIT";
    else if (/\bAVOIR (COMMERCIAL|DE REMISE)\b|\bREMISE (DE FIN D'ANNEE|COMMERCIALE)\b|\bRFA\b|\bRISTOURNE\b/.test(texte)) sousType = "COMMERCIAL";
    else if (/\bAVOIR (TOTAL|INTEGRAL)\b|\bANNULATION TOTALE\b|\bANNULE (ET REMPLACE )?LA FACTURE\b/.test(texte)) sousType = "TOTAL";
    else if (/\bAVOIR PARTIEL\b|\bPARTIELLEMENT\b/.test(texte)) sousType = "PARTIEL";
  }
  return { type, sousType, confiance: Number(confiance.toFixed(2)), indices, ambigu };
}
