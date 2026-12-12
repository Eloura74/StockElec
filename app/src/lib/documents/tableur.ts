import { validerExtraction, type DocumentExtrait } from "./extraction";

/**
 * Transformation PURE d'un tableau (lignes/colonnes issues d'un Excel ou CSV) en extraction de bon de livraison.
 * La lecture du fichier lui-même (bibliothèque xlsx) se fait dans le NAVIGATEUR : le serveur ne parse jamais
 * de classeur envoyé par un tiers.
 */
const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

type Champ = "reference" | "referenceFabricant" | "codeBarre" | "designation" | "marque" | "quantiteCommandee" | "quantiteDocument" | "quantiteRestante" | "unite" | "conditionnement" | "prixUnitaire" | "observation";

const MOTIFS: [Champ, RegExp][] = [
  ["codeBarre", /^(ean|gtin|code barre|codebarre|code ean)/],
  ["referenceFabricant", /(ref(erence)? (fabricant|constructeur|fabriquant)|fabricant ref)/],
  ["quantiteCommandee", /(qte|quantite|qty) ?(commandee?|cde)|^commande/],
  ["quantiteRestante", /(reliquat|reste a livrer|restant|qte restante|quantite restante)/],
  ["quantiteDocument", /(qte|quantite|qty|nb|nombre)( livree?| recue?)?$|^livre|livree|^recu/],
  ["conditionnement", /(conditionnement|colisage|par boite|unites? par|qte par)/],
  ["unite", /^(unite|un|u)$|unite de vente|^uv$/],
  ["prixUnitaire", /(prix|pu|p u|tarif|cout)( unitaire| net| ht)?( ht)?$/],
  ["marque", /^(marque|fabricant|fabriquant|constructeur)$/],
  ["designation", /(designation|libelle|description|nom|produit|article$)/],
  ["reference", /^(ref|reference|code|code article|ref article|article|ref fournisseur|reference fournisseur)$/],
  ["observation", /(observation|remarque|commentaire|note)/],
];

export function extraireDepuisTableau(lignesBrutes: unknown[][]): DocumentExtrait {
  const avertissements: string[] = [];
  // Ligne d'en-tête = première ligne (parmi les 20 premières) qui contient au moins 2 colonnes reconnues
  let idxEntete = -1;
  let colonnes: Partial<Record<Champ, number>> = {};
  for (let i = 0; i < Math.min(20, lignesBrutes.length); i++) {
    const trouvees: Partial<Record<Champ, number>> = {};
    (lignesBrutes[i] ?? []).forEach((cellule, c) => {
      const n = norm(cellule);
      if (!n) return;
      for (const [champ, re] of MOTIFS) {
        if (trouvees[champ] === undefined && re.test(n)) {
          trouvees[champ] = c;
          break;
        }
      }
    });
    const n = Object.keys(trouvees).length;
    if (n >= 2 && (trouvees.reference !== undefined || trouvees.designation !== undefined) && (trouvees.quantiteDocument !== undefined || trouvees.quantiteCommandee !== undefined)) {
      idxEntete = i;
      colonnes = trouvees;
      break;
    }
  }
  if (idxEntete < 0) {
    return validerExtraction({
      type: "BON_LIVRAISON",
      lignes: [],
      avertissements: ["Colonnes non reconnues (référence, désignation, quantité attendues) : saisie manuelle nécessaire."],
    });
  }
  const lignes: Record<string, unknown>[] = [];
  for (const row of lignesBrutes.slice(idxEntete + 1)) {
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;
    const get = (c: Champ) => (colonnes[c] === undefined ? undefined : row[colonnes[c] as number]);
    const quantite = get("quantiteDocument") ?? get("quantiteCommandee");
    const l: Record<string, unknown> = {
      reference: get("reference"),
      referenceFabricant: get("referenceFabricant"),
      codeBarre: get("codeBarre"),
      designation: get("designation"),
      marque: get("marque"),
      quantiteCommandee: get("quantiteCommandee"),
      quantiteDocument: quantite,
      quantiteRestante: get("quantiteRestante"),
      unite: get("unite"),
      conditionnement: get("conditionnement"),
      prixUnitaire: get("prixUnitaire"),
      observation: get("observation"),
    };
    if (!String(l.reference ?? "").trim() && !String(l.designation ?? "").trim()) continue;
    lignes.push(l);
  }
  if (colonnes.quantiteDocument === undefined) avertissements.push("Colonne « quantité livrée » absente : la quantité commandée a été reprise, à vérifier.");
  const ext = validerExtraction({ type: "BON_LIVRAISON", lignes, confiance: 0.7 });
  ext.avertissements.unshift(...avertissements);
  return ext;
}
