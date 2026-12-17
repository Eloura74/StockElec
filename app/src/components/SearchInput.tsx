"use client";

import { Search, X, Loader2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

/**
 * Calcule l'URL de recherche du catalogue.
 * - `null` si la saisie est identique au `q` déjà présent dans l'URL :
 *   aucune navigation inutile, les autres filtres (catégorie, fournisseur,
 *   statut) ne sont jamais écrasés au montage ou par une navigation externe.
 * - Sinon retourne l'URL avec `q` mis à jour en préservant tous les autres
 *   paramètres (`c`, `f`, `stock`, `alert`), la pagination étant réinitialisée.
 * Exporté pour les tests de non-régression.
 */
export function resolveSearchHref(
  currentSearch: string,
  query: string,
): string | null {
  const params = new URLSearchParams(currentSearch);
  const currentQuery = params.get("q") || "";
  if (query === currentQuery) return null;

  if (query) {
    params.set("q", query);
  } else {
    params.delete("q");
  }
  params.delete("p");

  const qs = params.toString();
  return qs ? `/catalogue?${qs}` : "/catalogue";
}

export function SearchInput() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentQuery = searchParams.get("q") || "";

  const [query, setQuery] = useState(currentQuery);
  const [isPending, startTransition] = useTransition();

  // Params les plus récents, lus au moment du push sans réarmer l'effet sur
  // les changements d'URL externes (retour/avant navigateur, autres filtres).
  const searchParamsStr = searchParams.toString();
  const latestParamsRef = useRef(searchParamsStr);
  useEffect(() => {
    latestParamsRef.current = searchParamsStr;
  }, [searchParamsStr]);

  // Debounce search : ne navigue que si la saisie diffère réellement du `q`
  // dans l'URL (sinon la catégorie/les filtres arrivés via l'URL étaient
  // effacés ~300 ms après le montage).
  useEffect(() => {
    const timeout = setTimeout(() => {
      const href = resolveSearchHref(latestParamsRef.current, query);
      if (!href) return;
      startTransition(() => {
        router.push(href);
      });
    }, 300);

    return () => clearTimeout(timeout);
  }, [query, router]);

  return (
    <div className="relative w-full md:max-w-md">
      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none">
        {isPending ? (
          <Loader2 className="h-4 w-4 text-blue-500 animate-spin" />
        ) : (
          <Search className="h-4 w-4 text-slate-400 dark:text-zinc-500" />
        )}
      </div>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="block w-full pl-10 pr-10 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-xl placeholder:text-slate-400 dark:placeholder:text-zinc-500 text-slate-900 dark:text-zinc-100 shadow-2xs hover:border-slate-300 dark:hover:border-zinc-700 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
        placeholder="Chercher un article, une référence..."
      />
      {query && (
        <button
          type="button"
          onClick={() => setQuery("")}
          className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 dark:text-zinc-500 hover:text-slate-600 dark:hover:text-zinc-300 transition-colors"
          aria-label="Effacer la recherche"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
