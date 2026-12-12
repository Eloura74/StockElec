-- ============================================================================
-- MIGRATION V2.2 — ADDITIVE UNIQUEMENT (StockElec production)
-- Générée par `prisma migrate diff` (schéma prod dba9f43 -> schéma V2.2).
-- Validée : appliquée avec succès sur PostgreSQL 16 jetable x2, diff résiduel vide.
--
-- PRÉ-CONTRÔLES À EXÉCUTER SUR LA BASE CIBLE AVANT APPLICATION (lecture seule) :
--   1) SELECT COUNT(*) FROM "Mouvement"     -- baseline volumétrie
--   2) SELECT COUNT(*) FROM "FactureFournisseur"
--   3) SELECT to_regclass('public."BonLivraison"')  -- doit être NULL (absente)
--   4) Vérifier aucun lock : SELECT * FROM pg_locks WHERE NOT granted;
--
-- COMPATIBILITÉ : toutes les nouvelles colonnes sont NULL ou à défaut constant
-- -> écriture catalogue minimale sur PostgreSQL 12+, aucune réécriture de table.
-- Les @@unique portent sur des colonnes nouvelles (NULL partout) : aucun conflit
-- de doublon possible sur les données existantes.
--
-- APPLICATION : hors heures de charge. Si la base est sollicitée, remplacer les
-- CREATE INDEX par CREATE INDEX CONCURRENTLY (hors transaction, un par un).
-- AUCUN ordre DROP / DELETE / TRUNCATE / ALTER COLUMN TYPE dans ce fichier.
-- ============================================================================

-- Table technique du throttle de connexion (LOT A) — créée UNIQUEMENT ici :
-- le code applicatif n'effectue AUCUN DDL au runtime (repli mémoire si absente).
CREATE TABLE IF NOT EXISTS "LoginAttempt" (
    "id" BIGSERIAL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "ip" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "LoginAttempt_ip_createdAt_idx" ON "LoginAttempt" ("ip", "createdAt");

-- AlterTable
ALTER TABLE "Mouvement" ADD COLUMN     "cleIdempotence" TEXT,
ADD COLUMN     "ligneLivraisonId" TEXT,
ADD COLUMN     "origine" TEXT;

-- AlterTable
ALTER TABLE "FactureFournisseur" ADD COLUMN     "documentId" TEXT,
ADD COLUMN     "fournisseurCle" TEXT,
ADD COLUMN     "numeroCle" TEXT,
ADD COLUMN     "statutStock" TEXT NOT NULL DEFAULT 'HISTORIQUE';

-- CreateTable
CREATE TABLE "DocumentFournisseur" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "nomFichier" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "taille" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "stockage" TEXT NOT NULL DEFAULT 'POSTGRES',
    "cleStockage" TEXT NOT NULL,
    "moteur" TEXT,
    "classification" JSONB,
    "extraction" JSONB,
    "utilisateur" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentFournisseur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentContenu" (
    "documentId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "DocumentContenu_pkey" PRIMARY KEY ("documentId")
);

-- CreateTable
CREATE TABLE "BonLivraison" (
    "id" TEXT NOT NULL,
    "fournisseur" TEXT NOT NULL,
    "fournisseurCle" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "numeroCle" TEXT NOT NULL,
    "dateDocument" TIMESTAMP(3),
    "dateReception" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "numeroCommande" TEXT,
    "referenceClient" TEXT,
    "destination" TEXT NOT NULL DEFAULT 'DEPOT',
    "chantierId" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'BROUILLON',
    "origine" TEXT NOT NULL DEFAULT 'SAISIE',
    "dejaComptabilise" BOOLEAN NOT NULL DEFAULT false,
    "litige" BOOLEAN NOT NULL DEFAULT false,
    "noteLitige" TEXT,
    "observation" TEXT,
    "documentId" TEXT,
    "utilisateur" TEXT,
    "validePar" TEXT,
    "valideLe" TIMESTAMP(3),
    "annulePar" TEXT,
    "annuleLe" TIMESTAMP(3),
    "motifAnnulation" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BonLivraison_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LigneLivraison" (
    "id" TEXT NOT NULL,
    "bonId" TEXT NOT NULL,
    "articleId" TEXT,
    "referenceOriginale" TEXT NOT NULL,
    "referenceFabricant" TEXT,
    "codeBarre" TEXT,
    "designationOriginale" TEXT NOT NULL,
    "marque" TEXT,
    "quantiteAnnoncee" INTEGER,
    "quantiteRecue" INTEGER NOT NULL,
    "uniteDocument" TEXT,
    "conditionnement" INTEGER NOT NULL DEFAULT 1,
    "statutLigne" TEXT NOT NULL DEFAULT 'OK',
    "observation" TEXT,
    "creeArticle" BOOLEAN NOT NULL DEFAULT false,
    "prixUnitaire" DECIMAL(14,4),
    "prixSource" TEXT,
    "prixStatut" TEXT NOT NULL DEFAULT 'PRIX_INCONNU',
    "prixFacture" DECIMAL(14,4),
    "datePrixConfirme" TIMESTAMP(3),
    "historiquePrix" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LigneLivraison_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RapprochementLivraisonFacture" (
    "id" TEXT NOT NULL,
    "ligneLivraisonId" TEXT NOT NULL,
    "ligneFactureId" TEXT NOT NULL,
    "quantite" INTEGER NOT NULL,
    "prixProvisoire" DECIMAL(14,4),
    "prixFacture" DECIMAL(14,4) NOT NULL,
    "montantEcart" DECIMAL(14,2) NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'VALIDE',
    "methode" TEXT NOT NULL,
    "confiance" DOUBLE PRECISION,
    "utilisateur" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RapprochementLivraisonFacture_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AvoirFournisseur" (
    "id" TEXT NOT NULL,
    "fournisseur" TEXT NOT NULL,
    "fournisseurCle" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "numeroCle" TEXT NOT NULL,
    "dateAvoir" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "categorie" TEXT NOT NULL DEFAULT 'A_CONFIRMER',
    "statut" TEXT NOT NULL DEFAULT 'A_VERIFIER',
    "totalHT" DECIMAL(14,2) NOT NULL,
    "totalTVA" DECIMAL(14,2),
    "totalTTC" DECIMAL(14,2),
    "montantAttendu" DECIMAL(14,2),
    "signeSource" TEXT,
    "numeroFactureOrigine" TEXT,
    "factureOrigineId" TEXT,
    "numeroBonLivraison" TEXT,
    "motif" TEXT,
    "confiance" DOUBLE PRECISION,
    "documentId" TEXT,
    "utilisateur" TEXT,
    "historique" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AvoirFournisseur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LigneAvoir" (
    "id" TEXT NOT NULL,
    "avoirId" TEXT NOT NULL,
    "ligneFactureId" TEXT,
    "articleId" TEXT,
    "reference" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "quantite" INTEGER,
    "prixUnitaire" DECIMAL(14,4),
    "montantHT" DECIMAL(14,2) NOT NULL,
    "tva" DECIMAL(14,2),
    "motif" TEXT,
    "retourId" TEXT,

    CONSTRAINT "LigneAvoir_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImputationAvoir" (
    "id" TEXT NOT NULL,
    "avoirId" TEXT NOT NULL,
    "factureId" TEXT,
    "ligneFactureId" TEXT,
    "montant" DECIMAL(14,2) NOT NULL,
    "cleIdempotence" TEXT NOT NULL,
    "utilisateur" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImputationAvoir_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetourFournisseur" (
    "id" TEXT NOT NULL,
    "fournisseur" TEXT NOT NULL,
    "articleId" TEXT NOT NULL,
    "quantite" INTEGER NOT NULL,
    "motif" TEXT,
    "dateRetour" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "statut" TEXT NOT NULL DEFAULT 'ENREGISTRE',
    "statutAvoir" TEXT NOT NULL DEFAULT 'AVOIR_ATTENDU',
    "mouvementId" TEXT,
    "avoirId" TEXT,
    "cleIdempotence" TEXT NOT NULL,
    "utilisateur" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RetourFournisseur_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentFournisseur_sha256_key" ON "DocumentFournisseur"("sha256");

-- CreateIndex
CREATE INDEX "BonLivraison_statut_idx" ON "BonLivraison"("statut");

-- CreateIndex
CREATE INDEX "BonLivraison_dateReception_idx" ON "BonLivraison"("dateReception");

-- CreateIndex
CREATE UNIQUE INDEX "BonLivraison_fournisseurCle_numeroCle_key" ON "BonLivraison"("fournisseurCle", "numeroCle");

-- CreateIndex
CREATE INDEX "LigneLivraison_bonId_idx" ON "LigneLivraison"("bonId");

-- CreateIndex
CREATE INDEX "LigneLivraison_articleId_idx" ON "LigneLivraison"("articleId");

-- CreateIndex
CREATE INDEX "RapprochementLivraisonFacture_ligneFactureId_idx" ON "RapprochementLivraisonFacture"("ligneFactureId");

-- CreateIndex
CREATE UNIQUE INDEX "RapprochementLivraisonFacture_ligneLivraisonId_ligneFacture_key" ON "RapprochementLivraisonFacture"("ligneLivraisonId", "ligneFactureId");

-- CreateIndex
CREATE INDEX "AvoirFournisseur_statut_idx" ON "AvoirFournisseur"("statut");

-- CreateIndex
CREATE UNIQUE INDEX "AvoirFournisseur_fournisseurCle_numeroCle_key" ON "AvoirFournisseur"("fournisseurCle", "numeroCle");

-- CreateIndex
CREATE INDEX "LigneAvoir_avoirId_idx" ON "LigneAvoir"("avoirId");

-- CreateIndex
CREATE UNIQUE INDEX "ImputationAvoir_cleIdempotence_key" ON "ImputationAvoir"("cleIdempotence");

-- CreateIndex
CREATE INDEX "ImputationAvoir_avoirId_idx" ON "ImputationAvoir"("avoirId");

-- CreateIndex
CREATE UNIQUE INDEX "RetourFournisseur_mouvementId_key" ON "RetourFournisseur"("mouvementId");

-- CreateIndex
CREATE UNIQUE INDEX "RetourFournisseur_cleIdempotence_key" ON "RetourFournisseur"("cleIdempotence");

-- CreateIndex
CREATE INDEX "RetourFournisseur_fournisseur_idx" ON "RetourFournisseur"("fournisseur");

-- CreateIndex
CREATE UNIQUE INDEX "Mouvement_cleIdempotence_key" ON "Mouvement"("cleIdempotence");

-- CreateIndex
CREATE INDEX "Mouvement_ligneLivraisonId_idx" ON "Mouvement"("ligneLivraisonId");

-- CreateIndex
CREATE UNIQUE INDEX "FactureFournisseur_fournisseurCle_numeroCle_key" ON "FactureFournisseur"("fournisseurCle", "numeroCle");

-- AddForeignKey
ALTER TABLE "Mouvement" ADD CONSTRAINT "Mouvement_ligneLivraisonId_fkey" FOREIGN KEY ("ligneLivraisonId") REFERENCES "LigneLivraison"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactureFournisseur" ADD CONSTRAINT "FactureFournisseur_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "DocumentFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentContenu" ADD CONSTRAINT "DocumentContenu_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "DocumentFournisseur"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BonLivraison" ADD CONSTRAINT "BonLivraison_chantierId_fkey" FOREIGN KEY ("chantierId") REFERENCES "Chantier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BonLivraison" ADD CONSTRAINT "BonLivraison_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "DocumentFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LigneLivraison" ADD CONSTRAINT "LigneLivraison_bonId_fkey" FOREIGN KEY ("bonId") REFERENCES "BonLivraison"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LigneLivraison" ADD CONSTRAINT "LigneLivraison_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapprochementLivraisonFacture" ADD CONSTRAINT "RapprochementLivraisonFacture_ligneLivraisonId_fkey" FOREIGN KEY ("ligneLivraisonId") REFERENCES "LigneLivraison"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RapprochementLivraisonFacture" ADD CONSTRAINT "RapprochementLivraisonFacture_ligneFactureId_fkey" FOREIGN KEY ("ligneFactureId") REFERENCES "LigneFactureFournisseur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvoirFournisseur" ADD CONSTRAINT "AvoirFournisseur_factureOrigineId_fkey" FOREIGN KEY ("factureOrigineId") REFERENCES "FactureFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AvoirFournisseur" ADD CONSTRAINT "AvoirFournisseur_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "DocumentFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LigneAvoir" ADD CONSTRAINT "LigneAvoir_avoirId_fkey" FOREIGN KEY ("avoirId") REFERENCES "AvoirFournisseur"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LigneAvoir" ADD CONSTRAINT "LigneAvoir_ligneFactureId_fkey" FOREIGN KEY ("ligneFactureId") REFERENCES "LigneFactureFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LigneAvoir" ADD CONSTRAINT "LigneAvoir_retourId_fkey" FOREIGN KEY ("retourId") REFERENCES "RetourFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImputationAvoir" ADD CONSTRAINT "ImputationAvoir_avoirId_fkey" FOREIGN KEY ("avoirId") REFERENCES "AvoirFournisseur"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImputationAvoir" ADD CONSTRAINT "ImputationAvoir_factureId_fkey" FOREIGN KEY ("factureId") REFERENCES "FactureFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImputationAvoir" ADD CONSTRAINT "ImputationAvoir_ligneFactureId_fkey" FOREIGN KEY ("ligneFactureId") REFERENCES "LigneFactureFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetourFournisseur" ADD CONSTRAINT "RetourFournisseur_articleId_fkey" FOREIGN KEY ("articleId") REFERENCES "Article"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetourFournisseur" ADD CONSTRAINT "RetourFournisseur_mouvementId_fkey" FOREIGN KEY ("mouvementId") REFERENCES "Mouvement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RetourFournisseur" ADD CONSTRAINT "RetourFournisseur_avoirId_fkey" FOREIGN KEY ("avoirId") REFERENCES "AvoirFournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

