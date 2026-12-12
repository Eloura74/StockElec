import { headers } from "next/headers";
import prisma from "./prisma";

/**
 * Limitation des tentatives de connexion (anti force brute).
 *
 * - 5 échecs / 15 min pour un couple (identifiant, adresse IP) ;
 * - 20 échecs / 15 min pour une même adresse IP (tous identifiants confondus).
 * Aucun verrouillage global par identifiant : un tiers ne peut donc pas bloquer le compte
 * d'un utilisateur légitime depuis une autre adresse.
 *
 * Persistance : table additive "LoginAttempt", créée UNIQUEMENT par la
 * migration autorisée (docs/v22-transfert/migration-v2.sql). AUCUN DDL au
 * runtime : aucune création de table au login, au démarrage ou au build.
 * Si la table est absente (code déployé avant la migration) ou la base
 * indisponible, repli sur un compteur en mémoire (par instance) pour ne
 * jamais ouvrir l'accès ni bloquer la connexion légitime.
 */
const WINDOW_MINUTES = 15;
const MAX_PER_ACCOUNT_IP = 5;
const MAX_PER_IP = 20;

const memory = new Map<string, number[]>();

function memoryFailures(key: string): number[] {
  const limit = Date.now() - WINDOW_MINUTES * 60_000;
  const recent = (memory.get(key) || []).filter((t) => t > limit);
  memory.set(key, recent);
  return recent;
}

export async function getClientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || h.get("x-real-ip") || "unknown").slice(0, 64);
}

export type ThrottleState = { blocked: boolean };

export async function isLoginBlocked(
  username: string,
  ip: string,
): Promise<ThrottleState> {
  const user = username.slice(0, 64);
  try {
    const rows = await prisma.$queryRawUnsafe<
      { byAccount: bigint; byIp: bigint }[]
    >(
      `SELECT
         COUNT(*) FILTER (WHERE "username" = $1) AS "byAccount",
         COUNT(*) AS "byIp"
       FROM "LoginAttempt"
       WHERE "ip" = $2 AND "createdAt" > now() - ($3 || ' minutes')::interval`,
      user,
      ip,
      String(WINDOW_MINUTES),
    );
    const byAccount = Number(rows[0]?.byAccount ?? 0);
    const byIp = Number(rows[0]?.byIp ?? 0);
    return { blocked: byAccount >= MAX_PER_ACCOUNT_IP || byIp >= MAX_PER_IP };
  } catch (error) {
    console.error("[login-throttle] base indisponible, repli mémoire");
    return {
      blocked:
        memoryFailures(`${user}|${ip}`).length >= MAX_PER_ACCOUNT_IP ||
        memoryFailures(`ip|${ip}`).length >= MAX_PER_IP,
    };
  }
}

export async function recordLoginFailure(
  username: string,
  ip: string,
): Promise<void> {
  const user = username.slice(0, 64);
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "LoginAttempt" ("username", "ip") VALUES ($1, $2)`,
      user,
      ip,
    );
    // Purge opportuniste des tentatives expirées (uniquement cette table technique)
    await prisma.$executeRawUnsafe(
      `DELETE FROM "LoginAttempt" WHERE "createdAt" < now() - interval '1 day'`,
    );
  } catch {
    for (const key of [`${user}|${ip}`, `ip|${ip}`]) {
      memoryFailures(key).push(Date.now());
    }
  }
}

export async function clearLoginFailures(
  username: string,
  ip: string,
): Promise<void> {
  const user = username.slice(0, 64);
  memory.delete(`${user}|${ip}`);
  try {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "LoginAttempt" WHERE "username" = $1 AND "ip" = $2`,
      user,
      ip,
    );
  } catch {
    /* sans incidence sur la connexion */
  }
}
