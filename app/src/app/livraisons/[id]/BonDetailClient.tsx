"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { annulerBon, basculerLitigeBon, validerBon, type getBonDetail } from "@/app/actions/livraisons";
import { Badge, Carte, EnTete, LIBELLE_PRIX, classeBouton, classeChamp, dateFr, euro } from "@/components/v2/ui";

type Bon = NonNullable<Awaited<ReturnType<typeof getBonDetail>>>;

const STATUT_LIGNE: Record<string, string> = { OK: "Conforme", PARTIELLE: "Partielle", MANQUANTE: "Manquant", ENDOMMAGEE: "Endommagé", SUPPLEMENTAIRE: "Supplémentaire", REMPLACEE: "Remplacé" };

export function BonDetailClient({ bon }: { bon: Bon }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [motif, setMotif] = useState("");
  const [note, setNote] = useState(bon.noteLitige ?? "");

  const agir = async (fn: () => Promise<{ success: boolean; error?: string } & Record<string, unknown>>, ok: string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) return toast.error(r.error || "Action impossible.");
    toast.success(ok);
    router.refresh();
  };

  const totalRecu = bon.lignes.reduce((s, l) => s + l.quantiteRecue, 0);
  const totalFact = bon.lignes.reduce((s, l) => s + l.quantiteFacturee, 0);
  const estValide = bon.statut === "VALIDE";

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-4 pb-10 animate-in fade-in duration-200">
      <EnTete
        etiquette={`Bon de livraison · ${bon.origine.replace(/_/g, " ").toLowerCase()}`}
        titre={`BL ${bon.numero} — ${bon.fournisseur}`}
        sousTitre={`Réception du ${dateFr(bon.dateReception)}${bon.dateDocument ? ` · document du ${dateFr(bon.dateDocument)}` : ""}${bon.numeroCommande ? ` · commande ${bon.numeroCommande}` : ""}`}
        actions={
          <>
            {bon.document && (
              <a className={classeBouton.secondaire} href={`/api/documents/${bon.document.id}`} target="_blank" rel="noreferrer">
                Document original
              </a>
            )}
            <Link href="/livraisons" className={classeBouton.secondaire}>
              Liste
            </Link>
          </>
        }
      />

      <div className="flex flex-wrap gap-2">
        <Badge ton={bon.statut === "VALIDE" ? "vert" : bon.statut === "ANNULE" ? "rouge" : "orange"}>{bon.statut === "VALIDE" ? "Réception validée" : bon.statut === "ANNULE" ? "Annulé" : "Brouillon : aucun stock encore ajouté"}</Badge>
        {bon.destination === "CHANTIER" ? <Badge ton="bleu">Livraison directe : {bon.chantier?.nom}</Badge> : <Badge>Dépôt</Badge>}
        {bon.dejaComptabilise && <Badge ton="gris">Déjà comptabilisé par l&apos;ancien système : aucun mouvement</Badge>}
        {bon.litige && <Badge ton="rouge">Litige</Badge>}
        {bon.document?.moteur === "SIMULE" && <Badge ton="orange">Extraction SIMULÉE (document de test)</Badge>}
      </div>

      {bon.motifAnnulation && <p className="rounded-xl border border-slate-200 p-3 text-sm">Motif d&apos;annulation : {bon.motifAnnulation}</p>}

      <Carte className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-white/5 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Référence / désignation</th>
                <th className="px-3 py-2">Article StockElec</th>
                <th className="px-3 py-2 text-right">Annoncée</th>
                <th className="px-3 py-2 text-right">Reçue</th>
                <th className="px-3 py-2 text-right">Facturée</th>
                <th className="px-3 py-2 text-right">Stock actuel</th>
                <th className="px-3 py-2">Prix</th>
                <th className="px-3 py-2">Factures</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-white/5">
              {bon.lignes.map((l) => {
                const p = LIBELLE_PRIX[l.prixStatut];
                return (
                  <tr key={l.id} className="align-top">
                    <td className="px-3 py-2">
                      <div className="font-semibold">{l.reference}</div>
                      <div className="text-xs text-slate-500">{l.designation}</div>
                      {l.statutLigne !== "OK" && <Badge ton="orange">{STATUT_LIGNE[l.statutLigne] ?? l.statutLigne}</Badge>}
                      {l.observation && <div className="text-xs text-slate-500">{l.observation}</div>}
                    </td>
                    <td className="px-3 py-2">{l.article ? <>{l.article.reference}{l.creeArticle && <Badge ton="bleu">créé à la réception</Badge>}</> : <Badge ton="rouge">non rapproché</Badge>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.quantiteAnnoncee ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{l.quantiteRecue}{l.conditionnement > 1 && <div className="text-[11px] font-normal text-slate-500">conditionnement ×{l.conditionnement}</div>}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.quantiteFacturee}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.stockActuel ?? "—"}</td>
                    <td className="px-3 py-2">
                      <Badge ton={p?.ton ?? "gris"} titre={p?.aide}>{p?.libelle ?? l.prixStatut}</Badge>
                      <div className="text-xs tabular-nums mt-0.5">{l.prixUnitaire ? `${Number(l.prixUnitaire).toFixed(4)} € / u. (${l.prixSource?.toLowerCase().replace("_", " ")})` : "aucun prix : ce n'est pas 0 €"}</div>
                      {l.prixFacture && <div className="text-xs tabular-nums text-emerald-700 dark:text-emerald-300">facturé {Number(l.prixFacture).toFixed(4)} €</div>}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {l.factures.length === 0 ? "—" : l.factures.map((f) => (
                        <div key={f.id}>
                          <Link className="text-blue-700 dark:text-blue-300 underline" href={`/rapprochement/${f.factureId}`}>{f.numero ?? "facture"}</Link> · {f.quantite} u. · écart {euro(f.ecart)}
                        </div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50 dark:bg-white/5 text-sm font-semibold">
              <tr>
                <td className="px-3 py-2" colSpan={3}>Total</td>
                <td className="px-3 py-2 text-right tabular-nums">{totalRecu}</td>
                <td className="px-3 py-2 text-right tabular-nums">{totalFact}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      </Carte>

      <Carte className="p-4 space-y-3">
        <h2 className="text-sm font-bold">Actions</h2>
        <div className="flex flex-wrap gap-2 items-center">
          {bon.statut === "BROUILLON" && (
            <button type="button" className={classeBouton.primaire} disabled={busy} onClick={() => agir(() => validerBon(bon.id), "Réception validée : stock mis à jour.")}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Valider la réception
            </button>
          )}
          {estValide && (
            <>
              <input className={`${classeChamp} max-w-xs`} placeholder="Motif d'annulation (obligatoire)" value={motif} onChange={(e) => setMotif(e.target.value)} />
              <button type="button" className={classeBouton.danger} disabled={busy || !motif.trim()} onClick={() => agir(() => annulerBon(bon.id, motif), "Réception annulée par mouvements compensatoires.")}>
                Annuler la réception
              </button>
            </>
          )}
        </div>
        {estValide && <p className="text-xs text-slate-500">L&apos;annulation crée des mouvements inverses (l&apos;historique est conservé) et est refusée si le matériel a déjà été sorti ou si le bon est rapproché d&apos;une facture.</p>}
        {bon.statut !== "BROUILLON" && (
          <div className="flex flex-wrap gap-2 items-center border-t pt-3">
            <input className={`${classeChamp} max-w-xs`} placeholder="Note de litige fournisseur" value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className={bon.litige ? classeBouton.secondaire : classeBouton.danger} disabled={busy} onClick={() => agir(() => basculerLitigeBon(bon.id, !bon.litige, note), bon.litige ? "Litige levé." : "Litige signalé.")}>
              {bon.litige ? "Lever le litige" : "Signaler un litige"}
            </button>
          </div>
        )}
        <p className="text-[11px] text-slate-500">Saisi par {bon.utilisateur ?? "?"}{bon.validePar ? ` · validé par ${bon.validePar} le ${dateFr(bon.valideLe)}` : ""}.</p>
      </Carte>
    </div>
  );
}
