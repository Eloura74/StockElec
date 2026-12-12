import { PrismaClient } from "@prisma/client";
import { stockDepot, stockSurChantier } from "../../src/lib/livraisons/db";

/**
 * Tests d'intégration : base PostgreSQL LOCALE JETABLE uniquement.
 * Garde-fou : refuse toute URL qui n'est pas 127.0.0.1/localhost avec la base "stockelec_test".
 * Ces tests ne touchent jamais Neon (staging) ni la production.
 */
const url = process.env.TEST_DATABASE_URL || "postgresql://test:test_only_local@127.0.0.1:5544/stockelec_test";
const u = new URL(url);
if (!["127.0.0.1", "localhost"].includes(u.hostname) || u.pathname !== "/stockelec_test") {
  throw new Error("Tests d'intégration refusés : base non locale ou nom de base inattendu.");
}

export const db = new PrismaClient({ datasources: { db: { url } } });

let compteur = 0;
export const unique = (prefixe: string) => `${prefixe}-${Date.now().toString(36)}-${(compteur++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

export async function creerArticle(p: { reference?: string; stockInitial?: number; prixUnitaire?: number | null; fournisseur?: string } = {}) {
  return db.article.create({
    data: {
      reference: p.reference ?? unique("ART"),
      designation: "Article de test",
      stockInitial: p.stockInitial ?? 0,
      prixUnitaire: p.prixUnitaire === undefined ? null : p.prixUnitaire,
      fournisseur: p.fournisseur ?? null,
    },
  });
}

export async function creerChantier() {
  return db.chantier.create({ data: { nom: unique("CHANTIER TEST") } });
}

export const stock = (articleId: string) => stockDepot(db, articleId);
export const stockChantier = (articleId: string, chantierId: string) => stockSurChantier(db, articleId, chantierId);
export const nbMouvements = (articleId: string) => db.mouvement.count({ where: { articleId } });

export async function creerFacture(p: {
  fournisseur: string;
  numero: string;
  statutStock?: string;
  lignes: { reference: string; quantite: number; prixUnitaire: number }[];
}) {
  return db.factureFournisseur.create({
    data: {
      fournisseur: p.fournisseur,
      numeroFacture: p.numero,
      statutStock: p.statutStock ?? "SANS_STOCK",
      lignes: { create: p.lignes.map((l) => ({ reference: l.reference, designation: "Ligne test", quantite: l.quantite, prixUnitaire: l.prixUnitaire })) },
    },
    include: { lignes: true },
  });
}

export async function deconnecter() {
  await db.$disconnect();
}
