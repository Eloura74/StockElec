import Link from "next/link";
import { pageGerant } from "@/lib/authz";
import { listerFacturesARapprocher } from "@/app/actions/rapprochement";
import { Badge, Carte, EnTete, classeBouton, dateFr, euro } from "@/components/v2/ui";

export const dynamic = "force-dynamic";

export default async function RapprochementPage() {
  await pageGerant();
  const factures = await listerFacturesARapprocher();
  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-4 pb-8 animate-in fade-in duration-200">
      <EnTete
        etiquette="Achats & Finance"
        titre="Rapprochement factures / livraisons"
        sousTitre="Une facture (souvent de fin de mois) regroupe plusieurs livraisons. Elle est rapprochée des bons déjà reçus : elle confirme le coût, elle n'ajoute jamais de stock. Les factures historiques (ancien système) ne sont pas concernées."
        actions={
          <>
            <Link href="/fournisseurs" className={classeBouton.secondaire}>Importer une facture</Link>
            <Link href="/livraisons" className={classeBouton.secondaire}>Livraisons</Link>
          </>
        }
      />
      <Carte className="overflow-hidden">
        {factures.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">Aucune facture à rapprocher. Importez une facture depuis « Fournisseurs » : elle apparaîtra ici.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-white/5 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2">Facture</th>
                  <th className="px-3 py-2">Fournisseur</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2 text-right">Total HT</th>
                  <th className="px-3 py-2 text-right">Quantités rapprochées</th>
                  <th className="px-3 py-2">État</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {factures.map((f) => {
                  const complet = f.quantiteRapprochee >= f.quantiteFacturee;
                  return (
                    <tr key={f.id}>
                      <td className="px-3 py-2 font-semibold"><Link className="text-blue-700 dark:text-blue-300 hover:underline" href={`/rapprochement/${f.id}`}>{f.numero ?? "(sans numéro)"}</Link></td>
                      <td className="px-3 py-2">{f.fournisseur}</td>
                      <td className="px-3 py-2">{dateFr(f.date)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{euro(f.totalHT)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{f.quantiteRapprochee} / {f.quantiteFacturee}</td>
                      <td className="px-3 py-2">{complet ? <Badge ton="vert">Rapprochée</Badge> : f.quantiteRapprochee > 0 ? <Badge ton="bleu">Partielle</Badge> : <Badge ton="orange">À rapprocher</Badge>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Carte>
    </div>
  );
}
