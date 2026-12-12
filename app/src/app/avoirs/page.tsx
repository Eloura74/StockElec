import { pageGerant } from "@/lib/authz";
import { listerAvoirs, retoursSansAvoir } from "@/app/actions/avoirs";
import { AvoirsClient } from "./AvoirsClient";

export const dynamic = "force-dynamic";

export default async function AvoirsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await pageGerant();
  const p = await searchParams;
  const [avoirs, retours] = await Promise.all([listerAvoirs({ statut: p.statut, fournisseur: p.fournisseur, q: p.q }), retoursSansAvoir()]);
  return <AvoirsClient avoirs={avoirs} retours={retours} filtres={{ statut: p.statut ?? "TOUS", fournisseur: p.fournisseur ?? "", q: p.q ?? "" }} />;
}
