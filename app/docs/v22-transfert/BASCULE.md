# BASCULE V2.2 — Livraisons → stock, factures → rapprochement

Stratégie de transition de l'ancien système (entrées de stock par factures) vers
le nouveau (stock par bons de livraison, factures = régularisation financière).
Document d'exploitation — aucune action automatique sur les données.

## 1. Principes garantis par le code

- **Stock physique unique** : le moteur `Mouvement` reste la seule source de
  vérité. Un BL validé crée un `Mouvement` type `Achat` avec
  `origine="BON_LIVRAISON"`, `ligneLivraisonId` et `cleIdempotence` (unique).
- **Une facture ne recrée JAMAIS un Achat** pour une quantité déjà réceptionnée :
  `appliquerRapprochements` écrit `RapprochementLivraisonFacture` + prix
  définitifs sur `LigneLivraison`, zéro mouvement de stock.
- **Prix inconnu ≠ gratuit** : `prixStatut` reste `PRIX_INCONNU` tant qu'aucun
  prix fiable n'existe ; `PRIX_PROVISOIRE` = estimation documentée ; `PRIX_FACTURE`
  = définitif. L'historique de chaque prix est conservé (`historiquePrix`).
- **Idempotence persistée** : `cleIdempotence` unique sur `Mouvement`,
  `@@unique(fournisseurCle, numeroCle)` sur `FactureFournisseur` et
  `AvoirFournisseur`, `cleIdempotence` sur `ImputationAvoir` et
  `RetourFournisseur`. Aucun registre mémoire n'est requis.

## 2. Données historiques — traitement automatique à la migration

- Toutes les `FactureFournisseur` existantes reçoivent `statutStock='HISTORIQUE'`
  (défaut de colonne). Effet : elles sont exclues des flux neufs —
  `appliquerRapprochements` refuse `DEJA_COMPTABILISE` et
  `confirmerReceptionFacture` refuse `FACTURE_HISTORIQUE`. Leurs mouvements
  Achat historiques **restent tels quels** : rien n'est recréé, recalculé ou
  supprimé.
- Aucune migration de données : les stocks, articles, chantiers, mouvements et
  utilisateurs sont lus tels quels par le nouveau code (colonnes ajoutées NULL).
- Vérifié sur base jetable : comptes identiques et stocks inchangés avant/après
  `migration-v2.sql`.

## 3. Livraisons reçues avant la bascule, facture pas encore arrivée

Deux cas, traités à la main par le gérant (aucun import automatique) :

- **Livraison déjà comptabilisée par l'ancien système** (un Achat existe déjà) :
  saisir le BL avec `dejaComptabilise=true` / `origine="HISTORIQUE"` — le bon est
  enregistré pour le suivi mais **zéro mouvement** créé (TEST 20). Quand la
  facture arrive : rapprochement possible sur ce BL si la facture n'est pas
  HISTORIQUE, sinon refus explicite.
- **Livraison NON comptabilisée** (matériel reçu, jamais entré) : saisir le BL
  normalement — la validation crée le stock. Quand la facture arrive :
  rapprochement classique, prix régularisés.
- **Situation ambiguë** (on ne sait pas si l'Achat existe) : NE PAS saisir.
  Le rapprochement `FIFO_PROPOSE` marque `ambigu=true` et exige une
  confirmation explicite du gérant (`CONFIRMATION_REQUISE`, TEST 22).

## 4. Ordre de déploiement

La migration est **additive et rétrocompatible avec le code actuel** (colonnes
et tables nouvelles, rien de modifié ni supprimé) :

1. Sauvegarde restaurable (§5) — obligatoire avant toute chose.
2. Pré-contrôles lecture seule (en-tête de `migration-v2.sql`) :
   `SELECT COUNT(*)` sur Mouvement/FactureFournisseur (baseline),
   `to_regclass('public."BonLivraison"')` doit être NULL,
   vérifier `pg_locks` (aucun lock non accordé).
3. Appliquer `docs/v22-transfert/migration-v2.sql` sur la base production
   (hors heures de charge ; si base sollicitée : `CREATE INDEX CONCURRENTLY`
   à la place des CREATE INDEX, un par un, hors transaction).
4. Post-contrôles : mêmes COUNT(*) qu'en (2), stocks recalculés identiques,
   `statutStock='HISTORIQUE'` sur les factures existantes.
5. Déployer `integration/v2.2-bl-stock` (merge → main → Vercel).
   **Règle** : migration AVANT le déploiement — le nouveau code attend les
   tables V2 ; l'ancien code ignore les nouvelles colonnes (rollback possible).
6. Vérification post-déploiement : `/livraisons/nouvelle`, saisie d'un BL de
   test réel, annulation contrôlée.

Rollback : redéployer `9462c60` (les nouvelles tables/colonnes sont ignorées
par l'ancien code) — les données V2 restent en base, intactes, réutilisables
au prochain déploiement.

## 5. Sauvegarde restaurable

### Niveau 1 — dump PostgreSQL (recommandé, restauration fidèle)

```powershell
pg_dump -h <host> -U <user> -d <base> -Fc -f stockelec-prod-YYYYMMDD.dump
# Restauration : pg_restore -h <host> -U <user> -d <base_vierge> --clean stockelec-prod-YYYYMMDD.dump
```

Tester la restauration sur une base jetable AVANT la migration :
`pg_restore -d base_test stockelec-prod-YYYYMMDD.dump` + comparaison des COUNT(*).

### Niveau 2 — export JSON applicatif (complément)

```powershell
npm run backup   # scripts/backup-db.ts -> app/backups/backup-*.json (toutes tables V1+V2)
```

### Niveau 3 — sauvegarde planifiée existante

La route `/api/cron/backup` historique reste inchangée (comportement CRON_SECRET
conditionnel conservé dans cette fusion).

## 6. Ce qui n'est PAS fait automatiquement

- Aucune réimportation d'anciennes factures.
- Aucun recalcul destructif des stocks.
- Aucune création rétroactive de BL pour les mouvements historiques
  (décision gérant, cas §3).
- Aucune activation de `ENABLE_DOCUMENT_AI` (en attente, décision séparée).
