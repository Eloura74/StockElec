"use client";

/**
 * Instrumentation de démarrage (diagnostic performance uniquement).
 * - Aucune donnée personnelle, aucun identifiant, aucun token collecté.
 * - Rien n'est envoyé vers un service externe : les marques restent locales.
 * - Activation du rapport console : ajouter ?perf=1 à l'URL
 *   (ex. /?intro=1&perf=1) ou localStorage "stockelec_perf" = "1".
 */

const PERF_FLAG_KEY = "stockelec_perf";

export const perfEnabled = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return (
      new URLSearchParams(window.location.search).has("perf") ||
      localStorage.getItem(PERF_FLAG_KEY) === "1"
    );
  } catch {
    return false;
  }
};

/** performance.mark() protégé : jamais bloquant, jamais envoyé ailleurs. */
export const perfMark = (name: string): void => {
  try {
    performance.mark(name);
  } catch {
    /* indisponible : sans conséquence */
  }
};

const TIMELINE: { from: string; to: string; label: string }[] = [
  {
    from: "login:submit",
    to: "splash:mount",
    label: "auth + rendu serveur + navigation",
  },
  { from: "splash:mount", to: "video:playing", label: "démarrage de la vidéo" },
  {
    from: "splash:mount",
    to: "dashboard:hydrated",
    label: "hydratation du dashboard",
  },
  { from: "video:playing", to: "splash:dismiss", label: "lecture de la vidéo" },
  {
    from: "splash:dismiss",
    to: "splash:hidden",
    label: "fondu de sortie du splash",
  },
  {
    from: "login:submit",
    to: "dashboard:usable",
    label: "total connexion -> dashboard",
  },
];

/** Affiche la chronologie dans la console si la mesure est activée. */
export const perfSummary = (): void => {
  if (!perfEnabled()) return;
  try {
    const rows = TIMELINE.map(({ from, to, label }) => {
      const a = performance.getEntriesByName(from).at(-1)?.startTime;
      const b = performance.getEntriesByName(to).at(-1)?.startTime;
      return {
        étape: label,
        "durée (ms)": a != null && b != null ? Math.round(b - a) : "—",
      };
    });
    console.table(rows);
  } catch {
    /* sans conséquence */
  }
};
