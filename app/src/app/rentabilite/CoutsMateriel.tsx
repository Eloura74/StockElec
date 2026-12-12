import { Badge, Carte, euro } from "@/components/v2/ui";
import type { CoutMaterielChantier } from "@/app/actions/rentabilite";

/** Coût du matériel sorti du stock par chantier : confirmé (factures) et estimé (prix provisoires) toujours séparés. */
export function CoutsMateriel({ donnees }: { donnees: CoutMaterielChantier[] }) {
  return (
    <section aria-label="Coût du matériel sorti du stock" className="space-y-2">
      <div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Matériel sorti du stock — coût confirmé et coût à confirmer</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-3xl">
          Le matériel peut être consommé avant la réception de la facture. Valorisation au coût moyen pondéré des réceptions : le <strong>confirmé</strong> vient de factures rapprochées, l&apos;<strong>estimé</strong> de prix provisoires ou du dernier achat, et les unités <strong>sans aucun prix</strong> ne sont jamais comptées à 0 €. Lorsqu&apos;une facture confirme un prix, ces montants sont recalculés sans modifier aucun mouvement physique.
        </p>
      </div>
      <Carte className="overflow-x-auto">
        {donnees.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500">Aucun matériel sorti vers un chantier pour le moment.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-white/5 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Chantier</th>
                <th className="px-3 py-2 text-right">Unités sorties</th>
                <th className="px-3 py-2 text-right">Coût confirmé</th>
                <th className="px-3 py-2 text-right">Coût estimé (à confirmer)</th>
                <th className="px-3 py-2">Non valorisé</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {donnees.map((c) => (
                <tr key={c.chantierId}>
                  <td className="px-3 py-2 font-semibold">{c.nom}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.quantiteSortie}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-emerald-700 dark:text-emerald-300">{euro(c.confirme)}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-amber-700 dark:text-amber-300">{euro(c.estime)}</td>
                  <td className="px-3 py-2">{c.quantiteSansValorisation > 0 ? <Badge ton="rouge" titre="Aucun prix disponible : jamais valorisé à 0 €">{c.quantiteSansValorisation} unité(s) sans prix</Badge> : <Badge ton="vert">Tout valorisé</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Carte>
    </section>
  );
}
