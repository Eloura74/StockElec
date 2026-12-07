# 04 — Arborescence annotée du projet

Racine du dépôt : `a:\02-PROJECTS\GestionStockQuentinElec`
L'application réside dans `app/` (seul code source). 118 fichiers `.ts`/`.tsx` sous `src/`.

## Racine du dépôt

```
GestionStockQuentinElec/
├── .env.local                       # VERCEL_OIDC_TOKEN (CLI Vercel) — SECRET, gitignoré
├── .git/                            # origin: github.com/Eloura74/StockElec, branche main @9ed4dcb
├── .vercel/project.json             # projectName "stock-elec" (lien Vercel)
├── .gitignore                       # .vercel, .env*.local, .env.production
├── GUIDE_UTILISATION_COMPTABILITE.md# Doc utilisateur module factures/avoirs
├── Inventaire CE 2026.xlsx          # Donnée métier (fichier d'inventaire)
├── gestion_stock_chantiers_pro_v2.xlsx # Donnée métier (ancien fichier de gestion)
├── doc/
│   ├── ARTICLES_CHEF_EQUIPE.md      # Doc fonctionnelle articles chefs d'équipe
│   ├── WORKFLOW_DEV.md              # Workflow git/dev/preview/prod (référence ops)
│   └── Export_Tarifs_YESSS_*.xlsx   # Tarifs fournisseurs YESSS (données d'import)
└── app/                             # ★ APPLICATION NEXT.JS
```

## app/ — configuration

```
app/
├── package.json             # scripts: dev/build/start/lint/backup/db:up/db:push ; deps Next16/React19/Prisma6
├── package-lock.json        # lockfile (~462 Ko)
├── next.config.ts           # withPWA(@ducanh2912) dest public, off en dev ; serverExternalPackages: pdf-parse
├── prisma.config.ts         # dotenv + datasource url=DATABASE_URL ; migrations path déclaré
├── tsconfig.json            # strict TS, alias @/* → src/*
├── eslint.config.mjs        # eslint-config-next 16
├── postcss.config.mjs       # @tailwindcss/postcss (Tailwind v4)
├── docker-compose.yml       # postgres:16-alpine "stockelec-dev-db" :5433, volume stockelec_dev_data
├── README.md                # README générique create-next-app (non spécifique)
├── AGENTS.md                # Avertissement : Next.js à API non standard (consulter docs embarquées)
├── CLAUDE.md                # 11 octets (quasi vide)
├── .env                     # DATABASE_URL Postgres locale + GEMINI/SMTP — SECRET, gitignoré
├── .env.example             # Modèle documenté (sans secrets)
├── .env.prod.bak            # Ancien .env de prod — contient des secrets réels, fichier local gitignoré
├── dev.db                   # SQLite 36 Ko — RÉSIDU LEGACY, non référencé par le schéma actuel
├── prisma/dev.db            # SQLite 114 Ko — idem, résidu d'une ancienne phase SQLite
├── backups/                 # Exports JSON (gitignoré) — 3 sauvegardes observées (19/10, 05/11 x2, ~9,4 Mo)
├── data/                    # Cible du journal audit.json (vide dans le dépôt, gitignoré)
├── .next/                   # Build local
├── node_modules/            # Dépendances installées
├── public/
│   ├── manifest.json        # PWA : StockElec, standalone, shortcuts /depart-matin & /catalogue
│   ├── sw.js                # Service worker généré (next-pwa)
│   ├── icon-192x192.png / icon-512x512.png / favicon.ico
│   └── images/              # Assets branding (cedricelec_badge.jpg, cedricelec_bg.jpg…)
├── scripts/
│   ├── _db-url.ts           # Résolution DATABASE_URL + garde anti-destruction distante (CONFIRM_REMOTE_DB)
│   ├── backup-db.ts         # Export JSON complet → app/backups/
│   ├── clean-factures-and-prices.ts  # Destructif (gardé)
│   ├── import-articles-clean.ts      # Import/remise à zéro catalogue (gardé)
│   ├── reset-articles.ts             # Destructif (gardé)
│   └── test-import-articles.ts       # Script de test manuel du pipeline d'import
└── src/
```

## src/ — code applicatif

```
src/
├── middleware.ts                 # Session JWT + RBAC par routes (GERANT/CHEF_EQUIPE)
├── lib/                          # 17 modules métier/intégration — voir 03_ARCHITECTURE
├── app/
│   ├── layout.tsx                # Layout global : thèmes, sidebar GERANT, bannière offline, PWA, Toaster
│   ├── loading.tsx               # Écran de chargement global
│   ├── page.tsx                  # Dashboard (SSR, agrégats stocks + chantiers + charts)
│   ├── globals.css               # Tailwind 4 + thème cyber
│   ├── actions/                  # 16 modules de Server Actions — cœur du backend
│   │   ├── auth.ts               # login/logout/initAdmin/users/reset MDP
│   │   ├── articles.ts           # CRUD catalogue + recherches
│   │   ├── chef-articles.ts      # CRUD catalogue restreint (chefs)
│   │   ├── mouvements.ts         # CRUD mouvements + corrections stock
│   │   ├── depart.ts             # Départ matin (transaction)
│   │   ├── retour.ts             # Retour/consommé/perte (transaction)
│   │   ├── chantiers.ts          # CRUD chantiers + clôture
│   │   ├── outillage.ts          # CRUD + cycle emprunt/retour
│   │   ├── factures.ts           # Sauvegarde factures + contrôle prix
│   │   ├── config-mail.ts        # IMAP : config, test, relève
│   │   ├── import-articles.ts    # Import Excel (délègue à lib/import-articles-db)
│   │   ├── inventaire.ts         # Correction inventaire rapide
│   │   ├── reception-magique.ts  # Réception par référence stricte
│   │   ├── reassort.ts           # Marquage réassort → Achat
│   │   ├── rentabilite.ts        # Coûts matière par chantier
│   │   └── alias.ts              # Alias références fournisseurs
│   ├── api/
│   │   ├── backup/export/route.ts    # GET export JSON complet (GERANT)
│   │   ├── cron/backup/route.ts      # GET snapshot-counts + logAudit (CRON_SECRET)
│   │   ├── cron/fetch-emails/route.ts# GET relève IMAP (CRON_SECRET)
│   │   ├── factures/parse/route.ts   # POST PDF→Gemini→lignes rapprochées
│   │   ├── fix-db/route.ts           # GET recalcul prix précédents/alertes (GERANT)
│   │   ├── scan-photo/route.ts       # POST photo→Gemini→items
│   │   └── sync/route.ts             # POST file hors-ligne → écritures idempotentes
│   ├── login/page.tsx            # Connexion (2 rôles)
│   ├── mot-de-passe-oublie/      # Demande reset par e-mail
│   ├── reset-password/           # Reset via token JWT 1h
│   ├── catalogue/                # page 49 Ko + [id]/page.tsx 30 Ko + import/ + CatalogueFilters
│   ├── chantiers/                # page + [id]/page.tsx (24 Ko)
│   ├── depart-matin/             # page SSR + DepartMatinClient 57 Ko (interface terrain offline)
│   ├── mouvements/               # page + view + filtres
│   ├── outillage/ + nouveau/ + [id]/
│   ├── inventaire/               # Session inventaire
│   ├── inventaire-rapide/        # Variante allégée
│   ├── reassort/                 # Propositions fournisseurs
│   ├── reception-magique/        # Import facture/magique
│   ├── fournisseurs/             # FournisseursClient 76 Ko (factures, prix, avoirs)
│   ├── rentabilite/              # Coûts par chantier
│   ├── equipe/                   # Gestion utilisateurs (EquipeClient 20 Ko)
│   ├── journal/                  # Journal d'audit + export backup
│   ├── parametres/               # Thèmes/finitions/notifications
│   └── guide/                    # Guide intégré
└── components/                   # 39 composants React client
    ├── Sidebar.tsx               # Navigation GERANT (22 Ko)
    ├── DynamicDashboardClient.tsx# Dashboard (65 Ko — plus gros fichier)
    ├── DepartMatinClient…        # (dans app/depart-matin)
    ├── BarcodeScanner.tsx / CameraScanner.tsx / ScannerInput.tsx
    ├── ArticlesChefPanel.tsx     # Gestion articles chefs (25 Ko)
    ├── InventaireForm.tsx        # (32 Ko)
    ├── EmpruntOutillageForm.tsx  # (20 Ko)
    ├── MouvementForm.tsx         # (18 Ko)
    ├── OfflineSyncBanner.tsx     # Statut file hors-ligne (14,5 Ko)
    ├── CommandPalette.tsx        # Ctrl+K (13 Ko)
    ├── PhotoScannerModal.tsx     # Reconnaissance IA (14,5 Ko)
    ├── AuditCamionModal.tsx      # Audit camion (13 Ko)
    ├── VoiceAssistantButton.tsx  # Assistant vocal (15 Ko)
    └── …exports (PDF/Excel/BL), badges, thèmes, toasts
```

## Incohérences d'organisation constatées

- **CODE-ARBO-1** : les gros composants clients sont dispatchés entre `src/app/<page>/XxxClient.tsx` (pages) et `src/components/` — pas de convention unique.
- **CODE-ARBO-2** : 3 fichiers dépassent 50 Ko (`FournisseursClient` 76 Ko, `DynamicDashboardClient` 65 Ko, `DepartMatinClient` 57 Ko) — composants monolithiques difficiles à maintenir/tester.
- **CODE-ARBO-3** : résidus SQLite (`dev.db` ×2) et `.env.prod.bak` présents dans le dossier applicatif — risque de confusion (et fuite potentielle si le dossier est copié hors Git).
- **CODE-ARBO-4** : `README.md` = boilerplate `create-next-app`, ne documente pas le projet réel ; `CLAUDE.md` quasi vide.
- **CODE-ARBO-5** : `next-pwa` (ancienne lib) listé en dépendance en plus de `@ducanh2912/next-pwa` — non utilisé.
