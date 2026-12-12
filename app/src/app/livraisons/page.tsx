import { pageGerant } from "@/lib/authz";
import { listerBons } from "@/app/actions/livraisons";
import { getChantiers } from "@/app/actions/chantiers";
import { LivraisonsClient } from "./LivraisonsClient";

export const dynamic = "force-dynamic";

export default async function LivraisonsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await pageGerant();
  const p = await searchParams;
  const filtres = { q: p.q, fournisseur: p.fournisseur, statut: p.statut, du: p.du, au: p.au, chantierId: p.chantierId };
  const [res, chantiers] = await Promise.all([listerBons(filtres), getChantiers()]);
  return (
    <LivraisonsClient
      bons={res.bons}
      synthese={res.synthese}
      erreur={res.success ? null : res.error}
      filtres={filtres}
      chantiers={chantiers.map((c: { id: string; nom: string }) => ({ id: c.id, nom: c.nom }))}
    />
  );
}
