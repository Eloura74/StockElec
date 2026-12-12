# SAUVEGARDE PROFESSIONNELLE + VALIDATION SUR COPIE — StockElec production

Procédure à exécuter **par l'utilisateur** (commandes prêtes, secrets saisis
interactivement — jamais écrits dans un fichier ni journalisés).
Aucune de ces commandes ne touche la base de production en écriture.

## 0. Prérequis outillage PostgreSQL

```powershell
# Vérifier la présence de pg_dump / pg_restore / psql (même version majeure que la base, 16+)
pg_dump --version
pg_restore --version
psql --version
# Si absents : installer "PostgreSQL 16 — Command Line Tools" via
# https://www.postgresql.org/download/windows/ (ETDB Installer, composant "psql" suffit)
# puis ouvrir un NOUVEAU terminal pour le PATH.
```

Le conteneur local `stockelec-prodtest-db` contient déjà `psql` (utilisable
pour la restauration de contrôle, étape 5).

## 1. Dossier de sauvegarde sécurisé

```powershell
$backupDir = "A:\99-SAUVETAGES\StockElec"
New-Item -ItemType Directory -Force $backupDir | Out-Null
# Hors Git (vérifier) :
git -C $backupDir rev-parse 2>$null; if ($LASTEXITCODE -eq 0) { throw "Le dossier est dans un dépôt Git !" }
# IMPORTANT : ce dossier ne doit pas être synchronisé (OneDrive/Drive) tant que
# les sauvegardes y résident — elles contiennent des données professionnelles.
```

## 2. Sauvegarde complète (pg_dump, format custom)

```powershell
# Saisie interactive du mot de passe — jamais affiché, jamais dans un fichier
$pgHost = Read-Host "Hôte PostgreSQL prod (ex: xxx.neon.tech ou IP)"
$pgUser = Read-Host "Utilisateur"
$pgDb   = Read-Host "Nom de la base"
$sec = Read-Host "Mot de passe" -AsSecureString
$env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
$sec = $null

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dumpFile = "$backupDir\stockelec-prod-$stamp.dump"

# Format custom (-Fc) : tout inclus (schéma, données, contraintes, index, séquences)
pg_dump -h $pgHost -U $pgUser -d $pgDb -Fc -v -f $dumpFile 2> "$backupDir\dump-$stamp.log"
if ($LASTEXITCODE -ne 0) { throw "pg_dump a échoué — voir dump-$stamp.log" }
$env:PGPASSWORD = $null   # purge mémoire

# Contrôle taille (alerte si < 10 Ko = dump suspect)
$size = (Get-Item $dumpFile).Length
if ($size -lt 10KB) { throw "Dump anormalement petit : $size octets" }
Write-Output "Dump : $([math]::Round($size/1KB)) Ko"

# Empreinte SHA-256 — CONSERVER la sortie (preuve d'intégrité de la sauvegarde)
Get-FileHash -Algorithm SHA256 $dumpFile

# Vérification du contenu (listage, sans restauration)
pg_restore --list $dumpFile | Measure-Object -Line
pg_restore --list $dumpFile | Select-String "TABLE DATA" | Measure-Object -Line
```

## 3. Baseline volumétrie AVANT migration (conserver la sortie)

```powershell
$env:PGPASSWORD = Read-Host "Mot de passe (reprisé)"   # ou refaire la saisie sécurisée ci-dessus
$sql = @'
SELECT 'Article', COUNT(*) FROM "Article"
UNION ALL SELECT 'Mouvement', COUNT(*) FROM "Mouvement"
UNION ALL SELECT 'Chantier', COUNT(*) FROM "Chantier"
UNION ALL SELECT 'User', COUNT(*) FROM "User"
UNION ALL SELECT 'FactureFournisseur', COUNT(*) FROM "FactureFournisseur"
UNION ALL SELECT 'LigneFactureFournisseur', COUNT(*) FROM "LigneFactureFournisseur"
UNION ALL SELECT 'Outillage', COUNT(*) FROM "Outillage"
UNION ALL SELECT 'MouvementOutillage', COUNT(*) FROM "MouvementOutillage"
UNION ALL SELECT 'ReferenceAlias', COUNT(*) FROM "ReferenceAlias"
UNION ALL SELECT 'ConfigMail', COUNT(*) FROM "ConfigMail";
-- Stock par article (référence avant/après) :
SELECT a.id, a.reference,
  a."stockInitial" + COALESCE(SUM(CASE WHEN m.type IN ('Depart','Consomme','Perdu','Retour')
    THEN -m.quantite ELSE m.quantite END), 0) AS stock
FROM "Article" a LEFT JOIN "Mouvement" m ON m."articleId" = a.id
GROUP BY a.id ORDER BY a.reference;
'@
$sql | Out-File $env:TEMP\baseline-prod.sql -Encoding ascii
type $env:TEMP\baseline-prod.sql | psql -h $pgHost -U $pgUser -d $pgDb -f - > "$backupDir\baseline-prod-$stamp.txt"
$env:PGPASSWORD = $null
```

## 4. Pré-contrôles migration (lecture seule)

```powershell
$sql = @'
SELECT to_regclass('public."BonLivraison"') AS bl_absent_attendu;  -- doit être NULL
SELECT COUNT(*) AS locks FROM pg_locks WHERE NOT granted;         -- doit être 0
'@
$sql | Out-File $env:TEMP\precheck.sql -Encoding ascii
$env:PGPASSWORD = Read-Host "Mot de passe"
type $env:TEMP\precheck.sql | psql -h $pgHost -U $pgUser -d $pgDb -f -
$env:PGPASSWORD = $null
```

## 5. Restauration réelle dans une base locale isolée (contrôle)

```powershell
# Utiliser le conteneur jetable existant (port 5545) — AUCUNE donnée prod ne quitte la machine
docker exec stockelec-prodtest-db psql -U test -c "DROP DATABASE IF EXISTS prod_copy;" postgres
docker exec stockelec-prodtest-db psql -U test -c "CREATE DATABASE prod_copy;" postgres
docker cp $dumpFile stockelec-prodtest-db:/tmp/prod.dump

# pg_restore -d prod_copy : restauration complète (schéma + données + séquences)
docker exec stockelec-prodtest-db pg_restore -U test -d prod_copy --clean --if-exists -v /tmp/prod.dump 2> "$backupDir\restore-$stamp.log"
# Notes : pg_restore retourne parfois des warnings sur des extensions/owners — vérifier le log
# et s'assurer qu'aucune ligne ERROR n'apparaît :
Select-String "$backupDir\restore-$stamp.log" -Pattern "ERROR" | Select-Object -First 10
```

Comparer les COUNT(\*) de `prod_copy` à `baseline-prod-$stamp.txt` — **identiques attendus**
(les valeurs comme les identifiants sont restaurés tels quels, séquences comprises).

```powershell
type $env:TEMP\baseline-prod.sql | docker exec -i stockelec-prodtest-db psql -U test -d prod_copy -q -t > "$backupDir\baseline-copy-$stamp.txt"
# Diff attendue : AUCUNE ligne différente sur les COUNT et les stocks
Compare-Object (Get-Content "$backupDir\baseline-prod-$stamp.txt") (Get-Content "$backupDir\baseline-copy-$stamp.txt")
```

## 6. Validation de la migration sur la copie (jamais sur la prod)

```powershell
docker cp A:\02-PROJECTS\GestionStockQuentinElec\app\docs\v22-transfert\migration-v2.sql stockelec-prodtest-db:/tmp/migration-v2.sql

# Application ATOMIQUE : --single-transaction + ON_ERROR_STOP
docker exec stockelec-prodtest-db psql -U test -d prod_copy -v ON_ERROR_STOP=1 --single-transaction -f /tmp/migration-v2.sql
if ($LASTEXITCODE -ne 0) { throw "Migration échouée sur la copie — rollback automatique, rien d'appliqué" }

# Contrôles post-migration : baseline identique + nouvelles tables présentes
type $env:TEMP\baseline-prod.sql | docker exec -i stockelec-prodtest-db psql -U test -d prod_copy -q -t > "$backupDir\baseline-copy-mig-$stamp.txt"
Compare-Object (Get-Content "$backupDir\baseline-prod-$stamp.txt") (Get-Content "$backupDir\baseline-copy-mig-$stamp.txt")
docker exec stockelec-prodtest-db psql -U test -d prod_copy -c "\dt"          # 20 tables attendues
docker exec stockelec-prodtest-db psql -U test -d prod_copy -t -c "SELECT statutStock, COUNT(*) FROM \"FactureFournisseur\" GROUP BY 1"  # HISTORIQUE partout

# Tests d'intégration V2 contre la copie restaurée (données réelles, local uniquement)
cd A:\02-PROJECTS\GestionStockQuentinElec\app
# ATTENTION : helpers.ts exige la base "stockelec_test" — pour la copie, utiliser
# un .env de test dédié ou adapter TEST_DATABASE_URL après avoir renommé la base.
```

## 7. Protection de la sauvegarde

- Le fichier `.dump` contient TOUTES les données professionnelles : le conserver
  hors Git, hors OneDrive/Drive, sur le disque local ou un support chiffré.
- Vérifier `.gitignore` : `backups/`, `*.dump` ne doivent jamais être commités.
- Purger `%TEMP%\baseline-prod.sql` et le mot de passe `$env:PGPASSWORD` en fin de session.
- Durée de conservation recommandée : garder au minimum la sauvegarde pré-migration
  jusqu'à validation complète de la bascule + 1 cycle de facturation.
