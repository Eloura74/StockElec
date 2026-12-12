"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireGerant } from "@/lib/authz";

export async function createAlias(
  fournisseur: string,
  aliasFournisseur: string,
  referenceCanonique: string,
) {
  await requireGerant();
  try {
    const alias = await prisma.referenceAlias.upsert({
      where: {
        fournisseur_aliasFournisseur: {
          fournisseur,
          aliasFournisseur,
        },
      },
      update: {
        referenceCanonique,
      },
      create: {
        fournisseur,
        aliasFournisseur,
        referenceCanonique,
      },
    });

    revalidatePath("/fournisseurs");
    return { success: true, alias };
  } catch (error) {
    console.error("Erreur création alias:", error);
    return { success: false, error: "Erreur serveur" };
  }
}

export async function getAliases() {
  await requireGerant();
  try {
    return await prisma.referenceAlias.findMany({
      orderBy: { createdAt: "desc" },
    });
  } catch (error) {
    console.error("Erreur getAliases:", error);
    return [];
  }
}

export async function deleteAlias(id: string) {
  await requireGerant();
  try {
    await prisma.referenceAlias.delete({
      where: { id },
    });
    revalidatePath("/fournisseurs");
    return { success: true };
  } catch (error) {
    console.error("Erreur suppression alias:", error);
    return { success: false, error: "Erreur lors de la suppression" };
  }
}
