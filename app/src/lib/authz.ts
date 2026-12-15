import { cache } from "react";
import { redirect } from "next/navigation";
import { getSession } from "./auth";
import prisma from "./prisma";

export type Role = "GERANT" | "CHEF_EQUIPE";

export type AuthorizedSession = {
  userId: string;
  username: string;
  role: Role;
};

const lireCompte = cache((userId: string) =>
  prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, role: true },
  }),
);

/**
 * Contrôle d'autorisation unique pour les Server Actions et les routes API.
 * - la session JWT doit être valide ;
 * - le compte doit toujours exister (un compte supprimé perd l'accès immédiatement) ;
 * - le rôle est relu en base (une rétrogradation est effective immédiatement).
 * Lève une erreur générique si l'accès est refusé (fail-closed).
 */
async function authorize(allowed: readonly Role[]): Promise<AuthorizedSession> {
  const session = await getSession();
  if (!session?.userId) throw new Error("Non autorisé");

  const user = await lireCompte(String(session.userId));
  if (!user) throw new Error("Non autorisé");

  const role = user.role as Role;
  if (!allowed.includes(role)) throw new Error("Non autorisé");

  return { userId: user.id, username: user.username, role };
}

/** Tout utilisateur connecté (GERANT ou CHEF_EQUIPE). */
export function requireSession(): Promise<AuthorizedSession> {
  return authorize(["GERANT", "CHEF_EQUIPE"]);
}

/** Réservé au gérant. */
export function requireGerant(): Promise<AuthorizedSession> {
  return authorize(["GERANT"]);
}

/** Garde des PAGES gérant : redirige au lieu de lever une erreur (défense en profondeur après le middleware). */
export async function pageGerant(): Promise<AuthorizedSession> {
  try {
    return await requireGerant();
  } catch {
    redirect("/login");
  }
}

/** Variantes pour les routes API : renvoient null (au lieu de lever) si l'accès est refusé. */
export async function optionalSession(): Promise<AuthorizedSession | null> {
  return requireSession().catch(() => null);
}

export async function optionalGerant(): Promise<AuthorizedSession | null> {
  return requireGerant().catch(() => null);
}
