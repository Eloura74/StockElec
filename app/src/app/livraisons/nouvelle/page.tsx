import { pageGerant } from "@/lib/authz";
import { getChantiers } from "@/app/actions/chantiers";
import { NouvelleReceptionClient } from "./NouvelleReceptionClient";

export const dynamic = "force-dynamic";

export default async function NouvelleReceptionPage() {
  await pageGerant();
  const chantiers = await getChantiers();
  return <NouvelleReceptionClient chantiers={chantiers.filter((c: { statut: string }) => c.statut === "Actif").map((c: { id: string; nom: string }) => ({ id: c.id, nom: c.nom }))} />;
}
