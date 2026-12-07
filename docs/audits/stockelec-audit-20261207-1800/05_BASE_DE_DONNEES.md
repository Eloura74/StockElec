# 05 — Base de données : localisation, moteur, accès, persistance

## Vue d'ensemble (statuts de vérification)

| Élément | Valeur | Statut |
|---|---|---|
| SGBD déclaré | PostgreSQL (`provider = "postgresql"`, `prisma/schema.prisma` L9) | CONFIRMÉ |
| ORM | Prisma 6.19.3, client `prisma-client-js` | CONFIRMÉ |
| Base de production | PostgreSQL managé provisionné via Vercel (« Prisma Postgres » ou Neon, selon `doc/WORKFLOW_DEV.md` §2) | PARTIELLEMENT CONFIRMÉ — l'hôte exact n'est pas lisible (variable Vercel), le type est documenté |
| Base de développement | Conteneur Docker `stockelec-dev-db`, `postgres:16-alpine`, exposé `127.0.0.1:5433`, BDD `stockelec_dev`, volume `stockelec_dev_data` (`docker-compose.yml`) | CONFIRMÉ (fichier) ; NON VÉRIFIÉ que le conteneur tourne |
| Base de preview | Base de TEST dédiée recommandée par `WORKFLOW_DEV.md` (variable `DATABASE_URL` scope « Preview ») | INFÉRÉ (documenté, non observé) |
| Chaîne de connexion | `DATABASE_URL` (env) ; fallbacks `POSTGRES_PRISMA_URL` / `POSTGRES_URL` (`lib/prisma.ts` L4-7) | CONFIRMÉ |
| Migrations | **Aucune** — dossier `prisma/migrations` absent ; schéma appliqué par `npm run db:push` (`WORKFLOW_DEV.md` §3) | CONFIRMÉ |
| Résidus SQLite | `app/dev.db` (36 Ko, 27/06/2026) et `app/prisma/dev.db` (114 Ko, 09/08/2026) — anciens fichiers d'une phase SQLite, **non utilisés** par le schéma PostgreSQL actuel | CONFIRMÉ (présence + datation) ; usage actuel ABSENT |

## Localisation exacte

- **Production** : chez le fournisseur cloud lié au projet Vercel `stock-elec` (`team_rog9fVBAYwnx0ysIyfXmsEKb`). L'URL est injectée par les variables d'environnement Vercel (scope « Production »). **Emplacement physique : non accessible dans le périmètre autorisé** — ne pas l'inventer.
- **Développement** : volume Docker `stockelec_dev_data` monté sur `/var/lib/postgresql/data` du conteneur `stockelec-dev-db` ; chemin physique dans la VM Docker Desktop (WSL2) : `\\wsl$\docker-desktop-data\...\volumes\stockelec_dev_data` (non vérifié — infrastructure mutualisée hors périmètre).
- **Persistances secondaires** :
  - `data/audit.json` — journal d'audit applicatif, **fichier local du serveur** (éphémère sur Vercel serverless : constat BACKUP).
  - `IndexedDB` navigateur — outbox hors-ligne (`lib/offline-sync.ts`), chez l'utilisateur.
  - `app/backups/*.json` — exports manuels, machine du développeur.

## Schéma : 10 modèles

```mermaid
erDiagram
    Article ||--o{ Mouvement : "articleId (Cascade)"
    Chantier ||--o{ Mouvement : "chantierId? (Cascade)"
    Chantier ||--o{ Outillage : "chantierId?"
    Chantier ||--o{ MouvementOutillage : "chantierId?"
    Outillage ||--o{ MouvementOutillage : "outillageId (Cascade)"
    FactureFournisseur ||--o{ LigneFactureFournisseur : "factureId (Cascade)"

    Article {
        string id PK
        string reference UK
        string designation
        string categorie
        string unite "défaut 'u'"
        int quantiteParBoite "défaut 1"
        int stockMinimum "défaut 0"
        float prixUnitaire
        string codeBarre UK
        string referenceFournisseur
        string fournisseur
        string marque
        string emplacement
        bool retourAttendu
        int stockInitial "défaut 0"
        datetime createdAt
        datetime updatedAt
    }
    Chantier {
        string id PK
        string nom UK
        string statut "défaut 'Actif'"
        string adresse "ajoutée au runtime"
        datetime createdAt
        datetime updatedAt
    }
    Mouvement {
        string id PK
        datetime date "défaut now"
        string type "Achat/Depart/Retour/Consomme/Perte/Correction(_Plus/_Moins)"
        int quantite
        string utilisateur
        string observation
        string articleId FK
        string chantierId FK
        datetime createdAt
    }
    Outillage {
        string id PK
        string nom
        string marque
        string reference UK
        datetime dateAchat
        float valeur
        string statut "Disponible/En Chantier/En Réparation/Perdu"
        string chantierId FK
        string utilisateur
        datetime createdAt
        datetime updatedAt
    }
    MouvementOutillage {
        string id PK
        string outillageId FK
        string type "Emprunt/Retour/Réparation/Perte"
        string chantierId FK
        string utilisateur "obligatoire"
        datetime date
        string observation
    }
    User {
        string id PK
        string username UK
        string password "bcrypt"
        string email
        string role "GERANT|CHEF_EQUIPE, défaut CHEF_EQUIPE"
        datetime createdAt
    }
    FactureFournisseur {
        string id PK
        string entreprise "défaut 'CedricElec'"
        string fournisseur
        string numeroFacture
        datetime dateFacture
        float totalHT
        float totalTVA
        float totalTTC
        datetime dateEcheance
        string modePaiement
        datetime createdAt
        datetime updatedAt
    }
    LigneFactureFournisseur {
        string id PK
        string factureId FK
        string reference
        string designation
        int quantite
        float prixUnitaire
        float prixUnitairePrecedent
        string fournisseurPrecedent
        datetime dateFacturePrecedente
        string numeroFacturePrecedente
        bool alerteHausse
        bool alerteBaisse
        string chantier "ventilation analytique, défaut 'STOCK'"
        string statutAvoir "défaut A_RECLAMER"
        string numeroAvoir
        float montantAvoir
        datetime createdAt
    }
    ReferenceAlias {
        string id PK
        string fournisseur
        string aliasFournisseur
        string referenceCanonique
        datetime createdAt
    }
    ConfigMail {
        string id PK "défaut 'default'"
        string imapHost "défaut imap.gmail.com"
        int imapPort "défaut 993"
        string imapUser
        string imapPassword "EN CLAIR — constat SEC"
        bool tls
        string nomBoite
        datetime derniereSynchro
        datetime updatedAt
    }
```

## Observations d'intégrité (analyse statique — aucune requête en base active)

| ID | Constat | Gravité |
|---|---|---|
| DB-010 | **Aucun index déclaré** hors PK/UK. `Mouvement.articleId`, `Mouvement.chantierId`, `Mouvement.date`, `LigneFactureFournisseur.reference` ne sont pas indexés alors que tous les calculs de stock font `groupBy`/`where` dessus | MOYEN |
| DB-011 | `onDelete: Cascade` sur `Mouvement.articleId`/`chantierId` et `MouvementOutillage.outillageId` : supprimer un article/chantier/outil **efface tout l'historique** → perte de traçabilité irréversible | ÉLEVÉ |
| DB-012 | `Mouvement.utilisateur` est `String?` libre : pas de FK vers `User`, orthographes hétérogènes possibles (« Système », « Magasinier », « Terrain », username) | FAIBLE |
| DB-013 | Pas de contrainte `CHECK` sur `Mouvement.type` ni `quantite` : le code valide côté applicatif mais la base accepte n'importe quelle valeur | MOYEN |
| DB-014 | `quantite Int` : pas de décimales (câbles au mètre → quantités arrondies côté applicatif) | INFORMATIF |
| DB-015 | `FactureFournisseur` n'a pas de contrainte d'unicité `(fournisseur, numeroFacture)` : l'anti-doublon est applicatif (findFirst + create **non transactionnel** → course possible) | MOYEN |
| DB-016 | `ConfigMail.imapPassword` stocké **en clair** | ÉLEVÉ (sécurité) |
| DB-017 | `Article.reference` unique mais insensible à la casse non garanti en base (Postgres est sensible) : risque de doublons « ABC » vs « abc » atténué par le matching applicatif | FAIBLE |
| DB-018 | Pas de colonne `updatedAt` sur `Mouvement`, `MouvementOutillage`, `LigneFactureFournisseur`, `User` | INFORMATIF |
| DB-019 | La colonne `Chantier.adresse` est assurée par `ALTER TABLE IF NOT EXISTS` au runtime (`lib/chantier-adresse.ts`) → divergence possible schéma/base entre environnements | MOYEN |

## Sauvegardes (aperçu — détail dans 15_SAUVEGARDES_RESTAURATION.md)

- Export JSON complet : `scripts/backup-db.ts` (local) et `GET /api/backup/export` (gérant).
- 3 fichiers observés : `backup-2026-10-19…json` (853 Ko), `backup-2026-11-05…json` ×2 (~9,4 Mo chacun).
- Route cron `api/cron/backup` : **ne sauvegarde pas de données** — compte les lignes et écrit un log d'audit ; le libellé « Snapshot hebdomadaire » est trompeur.
- Sauvegardes natives du Postgres managé Vercel : **NON VÉRIFIÉ** (dépend du plan fournisseur).
- `pg_dump` : aucune trace de procédure automatisée.
