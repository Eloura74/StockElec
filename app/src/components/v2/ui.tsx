import type { ReactNode } from "react";

export const euro = (v: string | number | null | undefined) =>
  v === null || v === undefined || v === "" ? "—" : Number(v).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

export const dateFr = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "—");

const TONS: Record<string, string> = {
  gris: "bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200 border-slate-200 dark:border-white/10",
  bleu: "bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200 border-blue-200 dark:border-blue-800/50",
  vert: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/50",
  orange: "bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200 border-amber-200 dark:border-amber-800/50",
  rouge: "bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200 border-rose-200 dark:border-rose-800/50",
};

export function Badge({ ton = "gris", children, titre }: { ton?: keyof typeof TONS; children: ReactNode; titre?: string }) {
  return (
    <span title={titre} className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${TONS[ton]}`}>
      {children}
    </span>
  );
}

export function Carte({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111622] shadow-2xs ${className}`}>{children}</div>;
}

export function Kpi({ titre, valeur, aide, ton = "gris" }: { titre: string; valeur: ReactNode; aide?: string; ton?: "gris" | "orange" | "rouge" | "vert" | "bleu" }) {
  const bord = ton === "orange" ? "border-l-amber-500" : ton === "rouge" ? "border-l-rose-500" : ton === "vert" ? "border-l-emerald-500" : ton === "bleu" ? "border-l-blue-600" : "border-l-slate-300 dark:border-l-white/20";
  return (
    <Carte className={`p-3.5 border-l-4 ${bord}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{titre}</p>
      <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">{valeur}</p>
      {aide && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{aide}</p>}
    </Carte>
  );
}

export const classeBouton = {
  primaire:
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:bg-slate-500 disabled:opacity-100 transition-colors",
  secondaire:
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 px-4 py-2 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-50 transition-colors",
  danger:
    "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-rose-950/30 px-4 py-2 text-sm font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 disabled:cursor-not-allowed disabled:opacity-50 transition-colors",
} as const;

export const classeChamp =
  "w-full min-h-10 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#161d2d] px-3 py-2 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30";

export function EnTete({ etiquette, titre, sousTitre, actions }: { etiquette: string; titre: string; sousTitre?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div>
        <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/40">{etiquette}</span>
        <h1 className="mt-1 text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">{titre}</h1>
        {sousTitre && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-3xl">{sousTitre}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export const LIBELLE_ETAT: Record<string, { libelle: string; ton: keyof typeof TONS }> = {
  BROUILLON: { libelle: "Brouillon", ton: "gris" },
  ANNULE: { libelle: "Annulé", ton: "gris" },
  HISTORIQUE: { libelle: "Déjà comptabilisé", ton: "gris" },
  NON_FACTURE: { libelle: "Non facturé", ton: "orange" },
  PARTIELLEMENT_FACTURE: { libelle: "Partiellement facturé", ton: "bleu" },
  FACTURE: { libelle: "Facturé", ton: "vert" },
  ECART_DE_QUANTITE: { libelle: "Écart de quantité", ton: "rouge" },
  ECART_DE_PRIX: { libelle: "Écart de prix", ton: "orange" },
  A_VERIFIER: { libelle: "À vérifier", ton: "orange" },
  LITIGE: { libelle: "Litige", ton: "rouge" },
  REGULARISE: { libelle: "Régularisé", ton: "vert" },
};

export const LIBELLE_PRIX: Record<string, { libelle: string; ton: keyof typeof TONS; aide: string }> = {
  PRIX_INCONNU: { libelle: "Prix inconnu", ton: "rouge", aide: "Aucun prix disponible : ce n'est PAS un coût de 0 €, en attente de facture." },
  PRIX_ESTIME: { libelle: "Prix estimé", ton: "orange", aide: "Dernier prix d'achat ou prix catalogue." },
  PRIX_PROVISOIRE: { libelle: "Prix provisoire", ton: "bleu", aide: "Prix du bon de livraison, d'une commande ou saisi à la main." },
  PRIX_FACTURE: { libelle: "Prix facturé", ton: "vert", aide: "Confirmé par une facture rapprochée." },
  PRIX_REGULARISE: { libelle: "Prix régularisé", ton: "vert", aide: "Écart accepté ou compensé par un avoir." },
};

export const LIBELLE_STATUT_AVOIR: Record<string, { libelle: string; ton: keyof typeof TONS }> = {
  ATTENDU: { libelle: "Avoir attendu", ton: "orange" },
  RECU: { libelle: "Avoir reçu", ton: "bleu" },
  A_VERIFIER: { libelle: "À vérifier", ton: "orange" },
  RAPPROCHE: { libelle: "Rapproché", ton: "vert" },
  PARTIELLEMENT_RAPPROCHE: { libelle: "Partiellement rapproché", ton: "bleu" },
  NON_RAPPROCHE: { libelle: "Non rapproché", ton: "orange" },
  CONTESTE: { libelle: "Contesté / à régulariser", ton: "rouge" },
};

export const LIBELLE_CATEGORIE_AVOIR: Record<string, string> = {
  CORRECTION_TARIFAIRE: "Correction tarifaire",
  REMISE_COMMERCIALE: "Remise commerciale",
  RETOUR_PHYSIQUE: "Retour physique de matériel",
  NON_LIVRE: "Matériel facturé mais non livré",
  FACTURE_ANNULEE: "Facture annulée",
  FACTURATION_DOUBLE: "Facturation en double",
  ERREUR_QUANTITE: "Erreur de quantité",
  AUTRE: "Autre motif",
  A_CONFIRMER: "Motif à confirmer",
};
