import { Prisma, type PrismaClient } from "@prisma/client";
import { calculerStocksDepuisAgregats } from "@/lib/stockUtils";

/**
 * Les services métier reçoivent le client Prisma en paramètre (injection) : ils s'exécutent à l'identique
 * avec le client de l'application (staging protégé par staging-config) et avec une base jetable en test.
 */
export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

export class ErreurMetier extends Error {
  constructor(
    message: string,
    public code: string = "ERREUR_METIER",
  ) {
    super(message);
    this.name = "ErreurMetier";
  }
}

/**
 * Exécute `fn` dans une transaction : en ouvre une si on reçoit le client, réutilise celle en cours si on reçoit déjà
 * un client transactionnel (composition atomique de plusieurs services). Le test `typeof` (et non `in`) est voulu :
 * le client de l'application est un Proxy.
 */
export async function avecTransaction<T>(
  db: Db | Tx,
  fn: (tx: Tx) => Promise<T>,
  options?: { timeout?: number; maxWait?: number },
): Promise<T> {
  if (typeof (db as Db).$transaction === "function")
    return (db as Db).$transaction(fn, options);
  return fn(db as Tx);
}

/** Verrouille des lignes (FOR UPDATE) dans un ordre déterministe : évite les interblocages et sérialise les écritures concurrentes. */
export async function verrouiller(
  tx: Tx,
  table:
    | "Article"
    | "LigneLivraison"
    | "LigneFactureFournisseur"
    | "AvoirFournisseur"
    | "FactureFournisseur",
  ids: string[],
) {
  const uniques = Array.from(new Set(ids)).sort();
  if (uniques.length === 0) return;
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM ${Prisma.raw(`"${table}"`)} WHERE "id" IN (${Prisma.join(uniques)}) ORDER BY "id" FOR UPDATE`,
  );
}

/** Stock dépôt courant d'un article, calculé depuis le journal des mouvements (source unique de vérité). */
export async function stockDepot(
  tx: Tx | Db,
  articleId: string,
): Promise<number> {
  const art = await tx.article.findUnique({
    where: { id: articleId },
    select: { stockInitial: true },
  });
  const agg = await tx.mouvement.groupBy({
    by: ["articleId", "type", "chantierId"],
    where: { articleId },
    _sum: { quantite: true },
  });
  const s = calculerStocksDepuisAgregats(agg).get(articleId);
  return (art?.stockInitial ?? 0) + (s?.stockDepot ?? 0);
}

/** Matériel présent sur un chantier donné pour un article (Départs - Retours - Consommé - Perdu), jamais négatif. */
export async function stockSurChantier(
  tx: Tx | Db,
  articleId: string,
  chantierId: string,
): Promise<number> {
  const agg = await tx.mouvement.groupBy({
    by: ["type"],
    where: { articleId, chantierId },
    _sum: { quantite: true },
  });
  let q = 0;
  for (const a of agg) {
    const s = a._sum.quantite ?? 0;
    if (a.type === "Depart") q += s;
    else if (a.type === "Retour" || a.type === "Consomme" || a.type === "Perte")
      q -= s;
  }
  return Math.max(0, q);
}

export const nombreDepuisDecimal = (
  d: Prisma.Decimal | null | undefined,
): number | null => (d === null || d === undefined ? null : d.toNumber());
