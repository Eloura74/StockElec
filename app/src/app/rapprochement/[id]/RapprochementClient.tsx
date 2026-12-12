"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { annulerRapprochementAction, appliquerPropositions, confirmerReceptionAction, rapprocherAutomatiquement, regulariserPrixAction, type DetailRapprochement } from "@/app/actions/rapprochement";
import { Badge, Carte, EnTete, classeBouton, classeChamp, dateFr, euro } from "@/components/v2/ui";

export function RapprochementClient({ detail, numerosBl, chantiers }: { detail: DetailRapprochement; numerosBl: string; chantiers: { id: string; nom: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [bl, setBl] = useState(numerosBl);
  const [destination, setDestination] = useState<"DEPOT" | "CHANTIER">("DEPOT");
  const [chantierId, setChantierId] = useState("");
  const [manuel, setManuel] = useState<Record<string, { ligneLivraisonId: string; quantite: number }>>({});

  const agir = async <T extends { success: boolean; error?: string }>(fn: () => Promise<T>, ok: (r: T) => string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r.success) return toast.error(r.error || "Action impossible.");
    toast.success(ok(r));
    router.refresh();
  };

  const nonRapprochees = detail.lignes.filter((l) => l.rapprochee < l.quantite);
  const propositionsAmbigues = detail.lignes.flatMap((l) => l.proposition.allocations.filter((a) => a.ambigu));

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-4 pb-10 animate-in fade-in duration-200">
      <EnTete
        etiquette="Rapprochement"
        titre={`Facture ${detail.numero ?? "(sans numéro)"} — ${detail.fournisseur}`}
        sousTitre={`Facture du ${dateFr(detail.date)} · total HT ${euro(detail.totalHT)}`}
        actions={<Link href="/rapprochement" className={classeBouton.secondaire}>Retour</Link>}
      />

      {detail.historique ? (
        <p className="rounded-xl border border-slate-300 bg-slate-50 dark:bg-white/5 p-3 text-sm">Facture historique : son stock a déjà été comptabilisé par l&apos;ancien système. Aucun rapprochement ni nouvelle entrée n&apos;est possible (pas de doublon).</p>
      ) : (
        <>
          <Carte className="p-4 space-y-3">
            <h2 className="text-sm font-bold">Bons de livraison cités par la facture (facultatif)</h2>
            <form method="get" className="flex flex-wrap gap-2">
              <input name="bl" value={bl} onChange={(e) => setBl(e.target.value)} placeholder="ex : 884412, 884530" className={`${classeChamp} max-w-md`} />
              <button className={classeBouton.secondaire} type="submit">Rechercher</button>
            </form>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={classeBouton.primaire} disabled={busy} onClick={() => agir(() => rapprocherAutomatiquement(detail.id, bl.split(/[,;\s]+/).filter(Boolean)), (r) => `${r.success && "crees" in r ? r.crees : 0} rapprochement(s) appliqué(s) ; ${"ignorees" in r ? r.ignorees : 0} proposition(s) à confirmer.`)}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Appliquer les correspondances exactes
              </button>
              {propositionsAmbigues.length > 0 && (
                <button
                  type="button"
                  className={classeBouton.secondaire}
                  disabled={busy}
                  onClick={() =>
                    agir(
                      () => appliquerPropositions(propositionsAmbigues.map((a) => ({ ligneFactureId: a.ligneFactureId, ligneLivraisonId: a.ligneLivraisonId, quantite: a.quantite, methode: a.methode, confiance: a.confiance, ambigu: true })), true),
                      (r) => `${"crees" in r ? r.crees : 0} rapprochement(s) confirmé(s).`,
                    )
                  }
                >
                  Confirmer la répartition chronologique proposée ({propositionsAmbigues.length})
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500">Seules les correspondances exactes (numéro de bon cité, référence identique avec une seule livraison) sont appliquées d&apos;un clic. Une répartition entre plusieurs livraisons ou plusieurs articles possibles reste soumise à votre confirmation.</p>
          </Carte>

          {detail.ecarts.length > 0 && (
            <Carte className="p-4">
              <h2 className="text-sm font-bold mb-2">Écarts détectés (aucune correction physique automatique)</h2>
              <ul className="space-y-1 text-sm">
                {detail.ecarts.map((e, i) => (
                  <li key={i} className="flex gap-2">
                    <Badge ton={e.code === "PRIX_ANORMAL" ? "orange" : "rouge"}>{e.code.replace(/_/g, " ").toLowerCase()}</Badge>
                    <span>{e.message}</span>
                  </li>
                ))}
              </ul>
            </Carte>
          )}

          <Carte className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-white/5 text-left text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Ligne facturée</th>
                    <th className="px-3 py-2 text-right">Facturé</th>
                    <th className="px-3 py-2 text-right">Rapproché</th>
                    <th className="px-3 py-2 text-right">Prix facturé</th>
                    <th className="px-3 py-2">Proposition / rapprochements</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                  {detail.lignes.map((l) => (
                    <tr key={l.id} className="align-top">
                      <td className="px-3 py-2"><div className="font-semibold">{l.reference}</div><div className="text-xs text-slate-500">{l.designation}</div></td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.quantite}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.rapprochee}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{euro(l.prixUnitaire)}</td>
                      <td className="px-3 py-2 space-y-1.5">
                        {detail.rapprochements.filter((r) => r.ligneFactureId === l.id).map((r) => (
                          <div key={r.id} className="flex flex-wrap items-center gap-2 text-xs">
                            <Badge ton="vert">BL {r.bonNumero}</Badge> {r.quantite} u. · provisoire {r.prixProvisoire ? Number(r.prixProvisoire).toFixed(4) : "inconnu"} → facturé {Number(r.prixFacture).toFixed(4)} · écart {Number(r.ecart) === 0 && !r.prixProvisoire ? "non calculable" : euro(r.ecart)}
                            <button type="button" className="underline text-rose-700" disabled={busy} onClick={() => agir(() => annulerRapprochementAction(r.id), () => "Rapprochement annulé.")}>annuler</button>
                            {r.prixProvisoire && Number(r.ecart) !== 0 && (
                              <button type="button" className="underline text-blue-700" disabled={busy} onClick={() => agir(() => regulariserPrixAction(r.ligneLivraisonId), () => "Écart marqué régularisé.")}>marquer régularisé</button>
                            )}
                          </div>
                        ))}
                        {l.rapprochee < l.quantite && (
                          <>
                            {l.proposition.allocations.map((a) => (
                              <div key={a.ligneLivraisonId} className="flex flex-wrap items-center gap-2 text-xs">
                                <Badge ton={a.ambigu ? "orange" : "bleu"} titre={a.raison}>{a.ambigu ? "À confirmer" : "Exact"} · {Math.round((a.confiance ?? 0) * 100)} %</Badge>
                                BL {a.bonNumero} ({dateFr(a.bonDate)}) : {a.quantite} u.
                              </div>
                            ))}
                            {l.proposition.choixAmbigus.length > 0 && <p className="text-xs text-amber-800 dark:text-amber-300">Plusieurs articles possibles : choisissez manuellement ci-dessous ({l.proposition.choixAmbigus.map((c) => `BL ${c.bonNumero}`).join(", ")}).</p>}
                            {l.proposition.anomalies.map((a) => <p key={a} className="text-xs text-rose-700 dark:text-rose-300">⚠ {a}</p>)}
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <select aria-label="Livraison à rapprocher" className={`${classeChamp} !min-h-8 !w-auto text-xs`} value={manuel[l.id]?.ligneLivraisonId ?? ""} onChange={(e) => setManuel((m) => ({ ...m, [l.id]: { ligneLivraisonId: e.target.value, quantite: m[l.id]?.quantite ?? Math.max(1, l.quantite - l.rapprochee) } }))}>
                                <option value="">Rapprochement manuel…</option>
                                {detail.ouvertes.map((o) => <option key={o.id} value={o.id}>BL {o.bonNumero} · reste {o.reste}</option>)}
                              </select>
                              <input aria-label="Quantité" type="number" min={1} className={`${classeChamp} !min-h-8 !w-20 text-xs`} value={manuel[l.id]?.quantite ?? ""} onChange={(e) => setManuel((m) => ({ ...m, [l.id]: { ligneLivraisonId: m[l.id]?.ligneLivraisonId ?? "", quantite: Number(e.target.value) } }))} />
                              <button type="button" className={classeBouton.secondaire} disabled={busy || !manuel[l.id]?.ligneLivraisonId} onClick={() => agir(() => appliquerPropositions([{ ligneFactureId: l.id, ligneLivraisonId: manuel[l.id].ligneLivraisonId, quantite: manuel[l.id].quantite, methode: "MANUEL" }], true), () => "Rapprochement enregistré.")}>Rapprocher</button>
                            </div>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Carte>

          {nonRapprochees.length > 0 && (
            <Carte className="p-4 space-y-3 border-amber-300 dark:border-amber-800">
              <h2 className="text-sm font-bold">Facture sans bon de livraison : confirmer la réception physique</h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">Uniquement si le matériel des lignes non rapprochées a bien été reçu et qu&apos;aucun bon ne l&apos;a déjà enregistré (achat comptoir, facture accompagnant le matériel…). Une réception traçable est alors créée, une seule fois. Sans cette confirmation, la facture n&apos;ajoute aucun stock.</p>
              <div className="flex flex-wrap items-center gap-2">
                <select className={`${classeChamp} !w-auto`} value={destination} onChange={(e) => setDestination(e.target.value as "DEPOT" | "CHANTIER")}>
                  <option value="DEPOT">Dépôt</option>
                  <option value="CHANTIER">Livré directement sur chantier</option>
                </select>
                {destination === "CHANTIER" && (
                  <select className={`${classeChamp} !w-auto`} value={chantierId} onChange={(e) => setChantierId(e.target.value)}>
                    <option value="">— chantier —</option>
                    {chantiers.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
                  </select>
                )}
                <button type="button" className={classeBouton.primaire} disabled={busy || (destination === "CHANTIER" && !chantierId)} onClick={() => agir(() => confirmerReceptionAction(detail.id, nonRapprochees.map((l) => l.id), destination, chantierId || null), (r) => ("dejaConfirmee" in r && r.dejaConfirmee ? "Déjà confirmée : aucun mouvement ajouté." : `Réception confirmée : ${"mouvementsCrees" in r ? r.mouvementsCrees : 0} mouvement(s).`))}>
                  J&apos;atteste la réception de {nonRapprochees.length} ligne(s)
                </button>
              </div>
            </Carte>
          )}
        </>
      )}
    </div>
  );
}
