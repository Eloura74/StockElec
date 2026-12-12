import { notFound } from "next/navigation";
import { pageGerant } from "@/lib/authz";
import { getBonDetail } from "@/app/actions/livraisons";
import { BonDetailClient } from "./BonDetailClient";

export const dynamic = "force-dynamic";

export default async function BonPage({ params }: { params: Promise<{ id: string }> }) {
  await pageGerant();
  const { id } = await params;
  const bon = await getBonDetail(id);
  if (!bon) notFound();
  return <BonDetailClient bon={bon} />;
}
