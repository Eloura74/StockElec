"use client";

import Link from "next/link";
import { Download, FileText, Plus, Search } from "lucide-react";
import type { BonResume, FiltresLivraisons } from "@/app/actions/livraisons";
import { Badge, Carte, EnTete, Kpi, LIBELLE_ETAT, classeBouton, classeChamp, dateFr, euro } from "@/components/v2/ui";

type Synthese = {
  bonsRecus: number;
  nonFactures: number;
  partiellementFactures: number;
  factures: number;
  litigesBons: number;
  valeurEstimeeNonFacturee: string;
  unitesSansPrix: number;
  montantFactureConfirme: string;
  ecartsTarifairesTotal: string;
  lignesFactureNonRapprochees: number;
  avoirsAttendus: string;
  avoirsRecus: string;
  avoirsImputes: string;
  avoirsAVerifier: number;
  litigesAvoirs: number;
} | null;

export function LivraisonsClient({ bons, synthese, erreur, filtres, chantiers }: { bons: BonResume[]; synthese: Synthese; erreur: string | null; filtres: FiltresLivraisons; chantiers: { id: string; nom: string }[] }) {
  const exporter = async () => {
    // Chargement à la demande : xlsx n'entre pas dans le bundle initial.
    const XLSX = await import("xlsx");
    const lignes = bons.map((b) => ({
      "N° bon": b.numero,
      Fournisseur: b.fournisseur,
      "Date de réception": dateFr(b.dateReception),
      Statut: b.statut,
      Facturation: LIBELLE_ETAT[b.etatFacturation]?.libelle ?? b.etatFacturation,
      Destination: b.destination === "CHANTIER" ? `Chantier : ${b.chantier ?? ""}` : "Dépôt",
      Origine: b.origine,
      "Qté reçue": b.quantiteRecue,
      "Qté facturée": b.quantiteFacturee,
      "Valeur estimée restante à facturer (€ HT, estimation)": Number(b.valeurEstimeeRestante),
      "Unités sans prix": b.unitesSansPrix,
      Litige: b.litige ? "oui" : "non",
    }));
    const ws = XLSX.utils.json_to_sheet(lignes);
    const synth = synthese
      ? [
          { Indicateur: "Bons reçus (validés)", Valeur: synthese.bonsRecus },
          { Indicateur: "Non facturés", Valeur: synthese.nonFactures },
          { Indicateur: "Partiellement facturés", Valeur: synthese.partiellementFactures },
          { Indicateur: "Entièrement facturés", Valeur: synthese.factures },
          { Indicateur: "ESTIMÉ - valeur des livraisons non facturées (€ HT)", Valeur: Number(synthese.valeurEstimeeNonFacturee) },
          { Indicateur: "Unités reçues sans prix disponible", Valeur: synthese.unitesSansPrix },
          { Indicateur: "CONFIRMÉ - montant facturé rapproché (€ HT)", Valeur: Number(synthese.montantFactureConfirme) },
          { Indicateur: "Écarts tarifaires cumulés (€ HT)", Valeur: Number(synthese.ecartsTarifairesTotal) },
          { Indicateur: "Avoirs attendus (€ HT)", Valeur: Number(synthese.avoirsAttendus) },
          { Indicateur: "Avoirs reçus (€ HT)", Valeur: Number(synthese.avoirsRecus) },
          { Indicateur: "Avoirs imputés (€ HT)", Valeur: Number(synthese.avoirsImputes) },
        ]
      : [];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(synth), "Synthèse");
    XLSX.utils.book_append_sheet(wb, ws, "Bons de livraison");
    XLSX.writeFile(wb, `suivi-livraisons-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-4 sm:space-y-6 pb-8 animate-in fade-in duration-200">
      <EnTete
        etiquette="Logistique & Flux"
        titre="Réceptions & Bons de livraison"
        sousTitre="Le bon de livraison est la preuve de la réception physique : il met le stock à jour immédiatement. La facture, reçue plus tard, vient confirmer le coût sans jamais ajouter une seconde fois le matériel."
        actions={
          <>
            <button type="button" onClick={exporter} className={classeBouton.secondaire}>
              <Download className="h-4 w-4" /> Export Excel
            </button>
            <Link href="/rapprochement" className={classeBouton.secondaire}>
              Rapprochement factures
            </Link>
            <Link href="/livraisons/nouvelle" className={classeBouton.primaire}>
              <Plus className="h-4 w-4" /> Nouvelle réception
            </Link>
          </>
        }
      />

      {erreur && <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{erreur}</p>}

      {synthese && (
        <section aria-label="Suivi fournisseurs" className="space-y-2">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi titre="Bons reçus" valeur={synthese.bonsRecus} aide={`${synthese.nonFactures} non facturés · ${synthese.partiellementFactures} partiels · ${synthese.factures} facturés`} ton="bleu" />
            <Kpi titre="Estimé non facturé" valeur={euro(synthese.valeurEstimeeNonFacturee)} aide="ESTIMATION HT des livraisons non encore facturées" ton="orange" />
            <Kpi titre="Unités sans prix" valeur={synthese.unitesSansPrix} aide="Reçues sans aucun prix : en attente de facture" ton={synthese.unitesSansPrix > 0 ? "rouge" : "gris"} />
            <Kpi titre="Facturé confirmé" valeur={euro(synthese.montantFactureConfirme)} aide="Montants HT rapprochés avec des factures" ton="vert" />
            <Kpi titre="Écarts tarifaires" valeur={euro(synthese.ecartsTarifairesTotal)} aide="Prix facturé − prix provisoire (HT)" ton={Number(synthese.ecartsTarifairesTotal) !== 0 ? "orange" : "gris"} />
            <Kpi titre="Lignes facturées sans réception" valeur={synthese.lignesFactureNonRapprochees} aide="Écarts de quantité à examiner" ton={synthese.lignesFactureNonRapprochees > 0 ? "orange" : "gris"} />
            <Kpi titre="Avoirs attendus / reçus" valeur={`${euro(synthese.avoirsAttendus)} / ${euro(synthese.avoirsRecus)}`} aide={`${euro(synthese.avoirsImputes)} imputés · ${synthese.avoirsAVerifier} à vérifier`} />
            <Kpi titre="Litiges" valeur={synthese.litigesBons + synthese.litigesAvoirs} aide={`${synthese.litigesBons} bon(s) · ${synthese.litigesAvoirs} avoir(s)`} ton={synthese.litigesBons + synthese.litigesAvoirs > 0 ? "rouge" : "gris"} />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Les montants « estimés » (prix provisoires) sont toujours distingués des montants « confirmés » (factures rapprochées) : ils ne sont jamais additionnés.</p>
        </section>
      )}

      <Carte className="p-3 sm:p-4">
        <form method="get" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <label className="lg:col-span-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
            Recherche (n° bon, référence, article, chantier…)
            <div className="relative mt-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input name="q" defaultValue={filtres.q ?? ""} className={`${classeChamp} pl-9`} placeholder="ex : BL-4412 ou disjoncteur" />
            </div>
          </label>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Fournisseur
            <input name="fournisseur" defaultValue={filtres.fournisseur ?? ""} className={`${classeChamp} mt-1`} />
          </label>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Statut
            <select name="statut" defaultValue={filtres.statut ?? "TOUS"} className={`${classeChamp} mt-1`}>
              <option value="TOUS">Tous</option>
              {["BROUILLON", "NON_FACTURE", "PARTIELLEMENT_FACTURE", "FACTURE", "ECART_DE_PRIX", "ECART_DE_QUANTITE", "LITIGE", "HISTORIQUE", "ANNULE"].map((s) => (
                <option key={s} value={s}>
                  {LIBELLE_ETAT[s]?.libelle ?? s}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Chantier
            <select name="chantierId" defaultValue={filtres.chantierId ?? ""} className={`${classeChamp} mt-1`}>
              <option value="">Tous</option>
              {chantiers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nom}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2 sm:col-span-2 lg:col-span-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Du
              <input type="date" name="du" defaultValue={filtres.du ?? ""} className={`${classeChamp} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Au
              <input type="date" name="au" defaultValue={filtres.au ?? ""} className={`${classeChamp} mt-1`} />
            </label>
          </div>
          <div className="sm:col-span-2 lg:col-span-6 flex gap-2">
            <button type="submit" className={classeBouton.primaire}>
              Filtrer
            </button>
            <Link href="/livraisons" className={classeBouton.secondaire}>
              Réinitialiser
            </Link>
          </div>
        </form>
      </Carte>

      <Carte className="overflow-hidden">
        {bons.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">Aucun bon de livraison pour ces critères. Commencez par « Nouvelle réception ».</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-white/5 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-3 py-2">Bon</th>
                  <th className="px-3 py-2">Fournisseur</th>
                  <th className="px-3 py-2">Réception</th>
                  <th className="px-3 py-2">Destination</th>
                  <th className="px-3 py-2 text-right">Reçu</th>
                  <th className="px-3 py-2 text-right">Facturé</th>
                  <th className="px-3 py-2 text-right">Estimé restant</th>
                  <th className="px-3 py-2">État</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {bons.map((b) => {
                  const e = LIBELLE_ETAT[b.etatFacturation] ?? { libelle: b.etatFacturation, ton: "gris" as const };
                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.03]">
                      <td className="px-3 py-2 font-semibold">
                        <Link href={`/livraisons/${b.id}`} className="text-blue-700 dark:text-blue-300 hover:underline">
                          {b.numero}
                        </Link>
                        {b.documentId && <FileText className="inline ml-1 h-3.5 w-3.5 text-slate-400" aria-label="Document joint" />}
                        <div className="text-[11px] font-normal text-slate-500">{b.origine.replace(/_/g, " ").toLowerCase()}</div>
                      </td>
                      <td className="px-3 py-2">{b.fournisseur}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{dateFr(b.dateReception)}</td>
                      <td className="px-3 py-2">{b.destination === "CHANTIER" ? <Badge ton="bleu">Chantier : {b.chantier}</Badge> : <Badge>Dépôt</Badge>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.quantiteRecue}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{b.quantiteFacturee}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {b.statut === "VALIDE" && !b.dejaComptabilise ? euro(b.valeurEstimeeRestante) : "—"}
                        {b.unitesSansPrix > 0 && <div className="text-[11px] text-rose-700 dark:text-rose-300">{b.unitesSansPrix} u. sans prix</div>}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1">
                          <Badge ton={e.ton}>{e.libelle}</Badge>
                          {b.litige && <Badge ton="rouge">Litige</Badge>}
                        </div>
                      </td>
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
