// Garde-fou anti-double-comptabilisation, indépendant du flag client.
// Le schéma original n'a pas de table de rapprochement BL ↔ facture :
// ce registre EN MÉMOIRE (sans écriture DB) mémorise l'empreinte des lignes
// extraites d'un document et interdit leur entrée en stock tant que le
// risque de doublon persiste. Une simple case client ne suffit pas.
//
// Limites assumées : mémoire de process (sans schéma ajouté) — réinitialisée
// au redémarrage, non partagée entre instances serverless. L'interface bloque
// en première ligne ; ce garde-fou couvre le contournement accidentel.

import crypto from "crypto";

const TTL_MS = 1000 * 60 * 60 * 12; // 12 h — couvre le délai réception → facture

type Empreinte = { expire: number; lignes: Set<string> };

const registre = new Map<string, Empreinte>();

function cleLigne(reference: string, quantite: number): string {
  return `${reference.trim().toUpperCase()}|${quantite}`;
}

function purger() {
  const now = Date.now();
  for (const [k, v] of registre) if (v.expire < now) registre.delete(k);
}

/** Appelé par /api/documents/analyser : mémorise les lignes reconnues. */
export function enregistrerEmpreintesDocument(
  lignes: { reference?: string; quantiteDocument?: number | null; quantiteCommandee?: number | null }[],
): void {
  purger();
  const set = new Set<string>();
  for (const l of lignes) {
    const ref = String(l.reference ?? "").trim();
    const q = Number(l.quantiteDocument ?? l.quantiteCommandee ?? 0);
    if (ref && q > 0) set.add(cleLigne(ref, q));
  }
  if (set.size === 0) return;
  const doc = crypto.createHash("sha256").update([...set].sort().join(";")).digest("hex");
  registre.set(doc, { expire: Date.now() + TTL_MS, lignes: set });
}

/**
 * true si TOUTES les lignes correspondent à un document analysé récemment
 * (même subset) → la réception provient du parcours document et doit être
 * bloquée quoi qu'envoie le client.
 */
export function lignesCorrespondentADocumentAnalyse(
  items: { reference: string; quantite: number }[],
): boolean {
  purger();
  if (items.length === 0) return false;
  const cles = new Set(items.map((i) => cleLigne(i.reference, i.quantite)));
  for (const { lignes } of registre.values()) {
    if ([...cles].every((c) => lignes.has(c))) return true;
  }
  return false;
}
