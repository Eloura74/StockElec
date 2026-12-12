"use client";

import { useState } from "react";
import {
  FileUp,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  FileText,
  ScanSearch,
} from "lucide-react";
import type { ResultatAnalyse } from "@/lib/documents/moteur";
import type { LigneExtraite } from "@/lib/documents/extraction";
import type { ControleDocument } from "@/lib/documents/controle";
import { toast } from "sonner";

type ReponseAnalyse = {
  nomFichier: string;
  mime: string;
  taille: number;
  resultat: ResultatAnalyse;
  error?: string;
};

const LIBELLES_TYPE: Record<string, string> = {
  FACTURE: "Facture fournisseur",
  AVOIR: "Facture d'avoir",
  BON_LIVRAISON: "Bon de livraison",
  BON_RETOUR: "Bon de retour",
  INCONNU: "Type non identifié",
};

const LIBELLES_MOTEUR: Record<string, string> = {
  GEMINI: "Analyse IA",
  SIMULE: "Document de test",
  MANUEL: "Lecture automatique indisponible",
};

function BadgeFiabilite({ controle }: { controle: ControleDocument }) {
  const styles: Record<string, string> = {
    FORTE:
      "bg-emerald-50 text-emerald-700 border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/40",
    MOYENNE:
      "bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/40",
    FAIBLE:
      "bg-rose-50 text-rose-700 border-rose-200/70 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/40",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${styles[controle.fiabilite]}`}
    >
      Fiabilité {controle.fiabilite.toLowerCase()} — score{" "}
      {Math.round(controle.score * 100)}%
    </span>
  );
}

function Champ({ label, valeur }: { label: string; valeur: unknown }) {
  if (valeur === null || valeur === undefined || valeur === "") return null;
  return (
    <div>
      <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
        {label}
      </dt>
      <dd className="text-sm font-semibold text-slate-800 dark:text-slate-100">
        {typeof valeur === "number" ? valeur.toLocaleString("fr-FR") : String(valeur)}
      </dd>
    </div>
  );
}

function montant(v: number | null) {
  return v === null ? null : `${v.toLocaleString("fr-FR")} €`;
}

export function AnalyseDocClient() {
  const [chargement, setChargement] = useState(false);
  const [reponse, setReponse] = useState<ReponseAnalyse | null>(null);

  const analyser = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setChargement(true);
    setReponse(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/documents/analyser", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as ReponseAnalyse;
      if (!res.ok) {
        toast.error(data.error ?? "Analyse impossible.");
        return;
      }
      setReponse(data);
    } catch {
      toast.error("Erreur réseau pendant l'analyse.");
    } finally {
      setChargement(false);
    }
  };

  const ex = reponse?.resultat.extraction ?? null;
  const controle = reponse?.resultat.controle ?? null;

  return (
    <div className="space-y-5">
      <div className="prestige-card bg-white dark:bg-[#111622] p-10 rounded-2xl border-2 border-dashed border-slate-200 dark:border-white/[0.1] flex flex-col items-center justify-center text-center hover:border-blue-500 dark:hover:border-blue-500/50 transition-all cursor-pointer relative group">
        <input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          onChange={analyser}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          aria-label="Choisir un document à analyser"
        />
        <div className="w-14 h-14 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/70 dark:border-blue-800/40 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
          {chargement ? (
            <Loader2 className="w-7 h-7 animate-spin" />
          ) : (
            <ScanSearch className="w-7 h-7" />
          )}
        </div>
        <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
          {chargement
            ? "Analyse en cours…"
            : "Déposer un BL, une facture ou un avoir (PDF / photo)"}
        </h3>
        <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
          Prévisualisation uniquement — aucun enregistrement en base.
        </p>
      </div>

      {reponse && (
        <div className="space-y-5 animate-in fade-in duration-200">
          {/* En-tête résultat */}
          <div className="prestige-card bg-white dark:bg-[#111622] p-5 rounded-2xl border border-slate-200/80 dark:border-white/[0.08] flex flex-wrap items-center gap-3">
            <FileText className="w-5 h-5 text-slate-400" />
            <span className="text-sm font-bold text-slate-800 dark:text-slate-100 break-all">
              {reponse.nomFichier}
            </span>
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/70 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/40">
              {LIBELLES_MOTEUR[reponse.resultat.moteur]}
            </span>
            {ex && (
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200/70 dark:bg-white/[0.06] dark:text-slate-200 dark:border-white/10">
                {LIBELLES_TYPE[ex.type]}
                {ex.sousType ? ` — ${ex.sousType}` : ""}
              </span>
            )}
            {controle && <BadgeFiabilite controle={controle} />}
            {controle?.qualite.niveau && controle.qualite.niveau !== "OK" && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/70 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/40">
                <AlertTriangle className="w-3 h-3" />
                Qualité {controle.qualite.niveau.toLowerCase()}
              </span>
            )}
          </div>

          {reponse.resultat.message && (
            <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/40 rounded-xl p-4 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              {reponse.resultat.message}
            </div>
          )}

          {ex && (
            <>
              {/* Champs document */}
              <div className="prestige-card bg-white dark:bg-[#111622] p-5 rounded-2xl border border-slate-200/80 dark:border-white/[0.08]">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
                  Informations reconnues
                </h3>
                <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  <Champ label="Fournisseur" valeur={ex.fournisseur} />
                  <Champ label="N° document" valeur={ex.numero} />
                  <Champ label="Date" valeur={ex.dateDocument} />
                  <Champ
                    label="Facture d'origine"
                    valeur={ex.numeroFactureOrigine}
                  />
                  <Champ label="N° BL lié" valeur={ex.numeroBonLivraison} />
                  <Champ label="N° commande" valeur={ex.numeroCommande} />
                  <Champ label="Motif" valeur={ex.motif} />
                  <Champ label="Chantier" valeur={ex.chantier} />
                  <Champ label="Total HT" valeur={montant(ex.totalHT)} />
                  <Champ label="TVA" valeur={montant(ex.totalTVA)} />
                  <Champ label="Total TTC" valeur={montant(ex.totalTTC)} />
                  <Champ label="Confiance IA" valeur={ex.confiance} />
                </dl>
              </div>

              {/* Lignes */}
              {ex.lignes.length > 0 && (
                <div className="prestige-card bg-white dark:bg-[#111622] rounded-2xl border border-slate-200/80 dark:border-white/[0.08] overflow-hidden">
                  <div className="p-4 border-b border-slate-200/70 dark:border-white/[0.06] bg-slate-50/70 dark:bg-white/[0.02]">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {ex.lignes.length} ligne{ex.lignes.length > 1 ? "s" : ""}{" "}
                      reconnue{ex.lignes.length > 1 ? "s" : ""}
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-[#161d2d] border-b border-slate-200/70 dark:border-white/[0.06]">
                        <tr>
                          {[
                            "Référence",
                            "Désignation",
                            "Qté",
                            "Cond.",
                            "PU",
                            "Montant HT",
                            "Catalogue",
                          ].map((h) => (
                            <th
                              key={h}
                              className="px-4 py-3 font-bold uppercase tracking-wider text-[10px] text-slate-400"
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-white/[0.04]">
                        {ex.lignes.map((l: LigneExtraite, i: number) => {
                          const match = controle?.catalogue?.[l.reference];
                          return (
                            <tr key={i}>
                              <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-white">
                                {l.reference || "—"}
                              </td>
                              <td className="px-4 py-3 text-slate-600 dark:text-slate-300 max-w-xs truncate">
                                {l.designation}
                              </td>
                              <td className="px-4 py-3 font-bold tabular-nums">
                                {l.quantiteDocument ?? l.quantiteCommandee ?? "—"}
                              </td>
                              <td className="px-4 py-3 tabular-nums">
                                {l.conditionnement ?? "—"}
                              </td>
                              <td className="px-4 py-3 tabular-nums">
                                {l.prixUnitaire === null
                                  ? "—"
                                  : `${l.prixUnitaire.toLocaleString("fr-FR")} €`}
                              </td>
                              <td className="px-4 py-3 tabular-nums">
                                {l.montantHT === null
                                  ? "—"
                                  : `${l.montantHT.toLocaleString("fr-FR")} €`}
                              </td>
                              <td className="px-4 py-3">
                                {match ? (
                                  match.statut === "CONNU" ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/40">
                                      <CheckCircle2 className="w-3 h-3" /> Connu
                                    </span>
                                  ) : match.statut === "PROCHE" ? (
                                    <span
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/70 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/40"
                                      title={match.suggestion}
                                    >
                                      <AlertTriangle className="w-3 h-3" />{" "}
                                      Proche{match.suggestion ? ` : ${match.suggestion}` : ""}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200/70 dark:bg-white/[0.06] dark:text-slate-300 dark:border-white/10">
                                      Inconnu
                                    </span>
                                  )
                                ) : (
                                  "—"
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Incertitudes + avertissements */}
              {(controle?.incertitudes.length ?? 0) > 0 && (
                <div className="bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/40 rounded-xl p-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300 mb-2 flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4" /> Champs à confirmer
                    manuellement
                  </h4>
                  <ul className="text-xs text-rose-700 dark:text-rose-300/90 list-disc pl-5 space-y-1">
                    {controle!.incertitudes.map((c, i) => (
                      <li key={i}>
                        <strong>
                          {c.cible === "ligne" ? `Ligne ${c.numeroLigne} — ` : ""}
                          {c.champ}
                        </strong>{" "}
                        : {c.motif}
                        {c.severite === "bloquant" && " (bloquant)"}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {(ex.avertissements.length ?? 0) > 0 && (
                <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/40 rounded-xl p-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 mb-2">
                    Avertissements
                  </h4>
                  <ul className="text-xs text-amber-700 dark:text-amber-300/90 list-disc pl-5 space-y-1">
                    {ex.avertissements.map((a, i) => (
                      <li key={i}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          <p className="text-[11px] text-slate-400 dark:text-slate-500 text-center">
            Analyse en mémoire uniquement : le fichier n&apos;a pas été
            enregistré et aucune écriture n&apos;a été faite en base. Pour
            exploiter un BL, utilisez{" "}
            <a href="/reception-magique" className="underline font-semibold">
              Réception Factures
            </a>
            .
          </p>
        </div>
      )}
    </div>
  );
}
