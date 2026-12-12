/**
 * SCRIPT DE SAUVEGARDE COMPLÈTE DE LA BASE DE DONNÉES
 *
 * Exporte l'intégralité des tables dans un fichier JSON horodaté :
 * dossier : app/backups/backup-YYYY-MM-DD_HH-mm-ss.json
 *
 * UTILISATION :
 * npm run backup
 * ou : npx tsx scripts/backup-db.ts
 */

import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { getDatabaseUrl } from "./_db-url";

dotenv.config();

const pgUrl = getDatabaseUrl();

const prisma = new PrismaClient({
  datasources: { db: { url: pgUrl } },
});

async function main() {
  console.log(
    "=================================================================",
  );
  console.log("💾 CRÉATION D'UN INSTANTANÉ COMPLET DE LA BASE DE DONNÉES");
  console.log(
    "=================================================================",
  );
  console.log(`Base ciblée : ${pgUrl.split("@")[1] || "PostgreSQL"}\n`);

  const [
    users,
    factures,
    lignesFactures,
    chantiers,
    outillages,
    mouvementsOutillage,
    articles,
    mouvements,
    configMail,
    aliases,
    documents,
    documentsContenu,
    bonsLivraison,
    lignesLivraison,
    rapprochements,
    avoirs,
    lignesAvoir,
    imputationsAvoir,
    retoursFournisseur,
    loginAttempts,
  ] = await Promise.all([
    prisma.user.findMany(),
    prisma.factureFournisseur.findMany(),
    prisma.ligneFactureFournisseur.findMany(),
    prisma.chantier.findMany(),
    prisma.outillage.findMany(),
    prisma.mouvementOutillage.findMany(),
    prisma.article.findMany(),
    prisma.mouvement.findMany(),
    prisma.configMail.findMany(),
    prisma.referenceAlias.findMany(),
    // Tables V2 (documents, livraisons, rapprochements, avoirs, retours)
    prisma.documentFournisseur.findMany(),
    prisma.documentContenu.findMany(),
    prisma.bonLivraison.findMany(),
    prisma.ligneLivraison.findMany(),
    prisma.rapprochementLivraisonFacture.findMany(),
    prisma.avoirFournisseur.findMany(),
    prisma.ligneAvoir.findMany(),
    prisma.imputationAvoir.findMany(),
    prisma.retourFournisseur.findMany(),
    prisma.$queryRaw`SELECT * FROM "LoginAttempt"`,
  ]);

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupsDir = path.resolve(__dirname, "../backups");

  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }

  const backupFilePath = path.join(backupsDir, `backup-${timestamp}.json`);

  const payload = {
    metadata: {
      date: new Date().toISOString(),
      version: "1.0",
      database: pgUrl.split("@")[1] || "PostgreSQL",
      counts: {
        users: users.length,
        factures: factures.length,
        lignesFactures: lignesFactures.length,
        chantiers: chantiers.length,
        outillages: outillages.length,
        mouvementsOutillage: mouvementsOutillage.length,
        articles: articles.length,
        mouvements: mouvements.length,
        configMail: configMail.length,
        aliases: aliases.length,
        documents: documents.length,
        documentsContenu: documentsContenu.length,
        bonsLivraison: bonsLivraison.length,
        lignesLivraison: lignesLivraison.length,
        rapprochements: rapprochements.length,
        avoirs: avoirs.length,
        lignesAvoir: lignesAvoir.length,
        imputationsAvoir: imputationsAvoir.length,
        retoursFournisseur: retoursFournisseur.length,
        loginAttempts: Array.isArray(loginAttempts) ? loginAttempts.length : 0,
      },
    },
    tables: {
      users,
      factures,
      lignesFactures,
      chantiers,
      outillages,
      mouvementsOutillage,
      articles,
      mouvements,
      configMail,
      aliases,
      documents,
      documentsContenu,
      bonsLivraison,
      lignesLivraison,
      rapprochements,
      avoirs,
      lignesAvoir,
      imputationsAvoir,
      retoursFournisseur,
      loginAttempts,
    },
  };

  fs.writeFileSync(backupFilePath, JSON.stringify(payload, null, 2), "utf-8");
  const stats = fs.statSync(backupFilePath);
  const sizeKB = Math.round(stats.size / 1024);

  console.log("--- STATISTIQUES DE LA SAUVEGARDE ---");
  console.log(`• Utilisateurs :            ${users.length}`);
  console.log(`• Factures :                ${factures.length}`);
  console.log(`• Lignes de factures :      ${lignesFactures.length}`);
  console.log(`• Chantiers :               ${chantiers.length}`);
  console.log(`• Outillage :               ${outillages.length}`);
  console.log(`• Articles en stock :       ${articles.length}`);
  console.log(`• Mouvements de stock :     ${mouvements.length}`);
  console.log(`• Bons de livraison :       ${bonsLivraison.length}`);
  console.log(`• Rapprochements :          ${rapprochements.length}`);
  console.log(`• Avoirs :                  ${avoirs.length}`);
  console.log(`• Documents fournisseurs :  ${documents.length}`);
  console.log(`• Fichier généré :          ${backupFilePath}`);
  console.log(`• Taille de l'archive :     ${sizeKB} Ko`);
  console.log("-------------------------------------");
  console.log("✅ Sauvegarde réalisée avec succès !");
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
