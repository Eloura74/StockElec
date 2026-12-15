import { notFound } from "next/navigation";
import { pageGerant } from "@/lib/authz";
import { getFactureRapprochement } from "@/app/actions/rapprochement";
import { getChantiers } from "@/app/actions/chantiers";
import { RapprochementClient } from "./RapprochementClient";

export const dynamic = "force-dynamic";

export default async function RapprochementFacturePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ bl?: string }>;
}) {
  await pageGerant();
  const { id } = await params;
  const { bl } = await searchParams;
  const numeros = (bl ?? "").split(/[,;\s]+/).filter(Boolean);
  const [detail, chantiers] = await Promise.all([
    getFactureRapprochement(id, numeros),
    getChantiers(),
  ]);
  if (!detail) notFound();
  return (
    <RapprochementClient
      detail={detail}
      numerosBl={bl ?? ""}
      chantiers={chantiers
        .filter((c: { statut: string }) => c.statut === "Actif")
        .map((c: { id: string; nom: string }) => ({ id: c.id, nom: c.nom }))}
    />
  );
}
