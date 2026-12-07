# 23 — Registre des preuves & limites de l'audit

## Environnement

- Poste : Windows, PowerShell.
- Dépôt : `a:\02-PROJECTS\GestionStockQuentinElec` (URI `Eloura74/StockElec`), branche `main`, HEAD `9ed4dcb9287f2f118c22f6cbf0cf7434206c56b6` (18/11/2026), 147 commits, aligné `origin/main`.
- `git status --porcelain` : **vide** au début de l'audit (arbre propre).

## Méthode appliquée

- **Analyse statique uniquement** : lecture de fichiers, grep/fd ciblés, commandes de listing non destructives.
- **Aucune modification** du code, de la config, de la base, des services ou de Git (hors création de ce dossier de rapports).
- **Aucune connexion** à une base active ; **aucun appel réseau/API** ; **aucun test exécuté** ; aucune installation.
- Secrets **jamais recopiés** : valeurs de `.env`, `.env.local`, `.env.prod.bak`, mots de passe et jetons masqués dans tous les rapports ; contenu des fichiers `app/backups/*.json` non ouvert.
- Légende de statuts utilisée dans les livrables : **CONFIRMÉ** (preuve directe) · **PARTIELLEMENT CONFIRMÉ** · **INFÉRÉ** (déduction raisonnée) · **NON VÉRIFIÉ** (hors périmètre) · **ABSENT** (constat de non-présence) · **NON APPLICABLE**.

## Fichiers inspectés (preuves primaires)

### Racine & configuration
`.git/` (status/log/remote), `.gitignore`, `.vercel/project.json`, `.env.local` (présence uniquement), `GUIDE_UTILISATION_COMPTABILITE.md`, `doc/WORKFLOW_DEV.md`, `doc/ARTICLES_CHEF_EQUIPE.md`, fichiers `*.xlsx` (présence).

### `app/` — configuration & infrastructure
`package.json`, `package-lock.json`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `postcss.config.mjs`, `prisma.config.ts`, `docker-compose.yml`, `README.md`, `AGENTS.md`, `CLAUDE.md`, `.env` (masqué), `.env.example`, `.env.prod.bak` (présence), `dev.db`, `prisma/dev.db`, `backups/` (listing), `data/` (vide), `public/manifest.json`, `public/sw.js`, `public/images/`.

### Schéma & libs (src/lib)
`prisma/schema.prisma` (175 lignes, complet) ; `lib/prisma.ts`, `lib/auth.ts`, `lib/audit.ts`, `lib/stockUtils.ts`, `lib/article-matching.ts`, `lib/offline-sync.ts`, `lib/import-articles.ts` (extrait), `lib/import-articles-db.ts`, `lib/gemini-factures.ts`, `lib/gemini-photo.ts`, `lib/mailer.ts`, `lib/web-notifications.ts`, `lib/chantier-adresse.ts`, `lib/branding.ts`, `lib/date-parser.ts` (référencé), `lib/generateBonLivraisonPdf.ts` (référencé).

### Server Actions (src/app/actions — 16/16)
`auth.ts`, `articles.ts`, `chef-articles.ts`, `mouvements.ts`, `depart.ts`, `retour.ts`, `chantiers.ts`, `outillage.ts`, `factures.ts`, `config-mail.ts`, `import-articles.ts`, `inventaire.ts`, `reception-magique.ts`, `reassort.ts`, `rentabilite.ts`, `alias.ts`.

### Routes API (src/app/api — 7/7)
`backup/export/route.ts`, `cron/backup/route.ts`, `cron/fetch-emails/route.ts`, `factures/parse/route.ts`, `fix-db/route.ts`, `scan-photo/route.ts`, `sync/route.ts`.

### Pages & composants (échantillon représentatif)
`src/middleware.ts`, `src/app/layout.tsx`, `src/app/page.tsx`, `depart-matin/page.tsx`, `inventaire/page.tsx`, `journal/page.tsx`, `reassort/page.tsx`, `parametres/ParametresClient.tsx` (extrait), `src/components/Sidebar.tsx` (extrait).
Listing complet des `page.tsx`/`*.tsx` par taille (arborescence, 04).

### Scripts
`scripts/_db-url.ts`, `scripts/backup-db.ts` ; présence de `reset-articles.ts`, `clean-factures-and-prices.ts`, `import-articles-clean.ts`, `test-import-articles.ts`.

## Commandes non destructives exécutées

- `Get-ChildItem` listings (arborescence, tailles, recherche `*.test.*`/`*.spec.*`, `*.db`, `.vercel`, `data/`).
- `Select-String` `TODO|FIXME|HACK|XXX` sur `src/` → aucun résultat.
- `git status --porcelain` (début/fin), `git log -3`, `git remote -v`, `git show --stat 9ed4dcb`.
- `git log -1 --format='%ci'` → `2026-11-18 21:46:22 +0100`.

## Limites assumées de l'audit

| Limite | Conséquence |
|---|---|
| Pas d'accès read-only à la base prod | Schéma réel installé, volumétrie, cohérence des mouvements, données = **NON VÉRIFIÉ** |
| Pas d'exécution applicative (login, scan, sync) | Statuts « OK » = cohérence du code constatée, pas validation runtime |
| Pas de console Vercel | Domaine, env vars, cron schedules, snapshots base = NON VÉRIFIÉ |
| `npm audit` non lancé | CVE des dépendances non listées (recommandé en P1) |
| Backups JSON non ouverts | Contenu/intégrité des sauvegardes non vérifiés |
| Composants front géants lus par extraits | Bugs d'UI possibles non couverts |
| `.env.local`/`.env`/`.env.prod.bak` non lus en détail | Secrets repérés mais jamais exportés |

## Intégrité de la livraison

- Tous les fichiers créés se trouvent exclusivement dans `docs/audits/stockelec-audit-20261207-1800/`.
- Aucun rapport préexistant écrasé (nouveau répertoire horodaté).
- Contrôle final `git status` dans la synthèse de conversation (seuls les nouveaux fichiers docs apparaissent).
