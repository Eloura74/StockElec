# 19 — Guide d'installation & de maintenance

## Prérequis

- Node.js 20+ (Next.js 16), npm.
- Docker Desktop (PostgreSQL local) **ou** `npx prisma dev` (variante documentée).
- Compte Vercel (projet `stock-elec`) + variables d'environnement configurées.
- Clés API : `GEMINI_API_KEY`, SMTP (reset mdp), IMAP (relève factures, sinon `ConfigMail` en base).

## Installation locale

```powershell
cd a:\02-PROJECTS\GestionStockQuentinElec\app
copy .env.example .env        # renseigner DATABASE_URL locale, GEMINI_API_KEY, SMTP, JWT_SECRET
npm install
npm run db:up                  # démarre stockelec-dev-db (postgres:16-alpine, 127.0.0.1:5433)
npm run db:push                # applique le schéma Prisma sur la base locale
npm run dev                    # http://localhost:3000
```

Premier login sur base vide : le compte `cedricelec` (gérant) est créé automatiquement par `initAdmin` — **⚠️ comportement à sécuriser (SEC-002) : changer immédiatement le mot de passe**.

## Scripts npm

| Script | Commande | Effet | Danger |
|---|---|---|---|
| dev | `next dev` | Serveur local | — |
| build | `next build` | Build production | — |
| start | `next start` | Serveur prod local | — |
| lint | `next lint` | ESLint | — |
| backup | `tsx scripts/backup-db.ts` | Export JSON complet → `app/backups/` | Lit la base pointée par `DATABASE_URL` |
| db:up | `docker compose up -d` | Postgres dev | — |
| db:down | `docker compose down` | Arrêt Postgres dev | — |
| db:push | `prisma db push` | **Modifie le schéma de la base ciblée** | ⚠️ sur la base pointée |
| postinstall | `prisma generate` | Génère le client Prisma | — |

## Scripts de maintenance (`app/scripts/`)

| Script | Effet | Garde |
|---|---|---|
| `_db-url.ts` | Résout `DATABASE_URL`, refuse les bases distantes pour les opérations destructives sans `CONFIRM_REMOTE_DB=oui` | Partagé |
| `backup-db.ts` | Export JSON 10 tables | Lecture seule |
| `reset-articles.ts` | **DESTRUCTIF** remise à zéro articles | `CONFIRM_REMOTE_DB` |
| `clean-factures-and-prices.ts` | **DESTRUCTIF** purge factures/prix | `CONFIRM_REMOTE_DB` |
| `import-articles-clean.ts` | Import propre de catalogue | `CONFIRM_REMOTE_DB` |
| `test-import-articles.ts` | Test manuel du pipeline d'import | — |

## Publication en production (d'après `doc/WORKFLOW_DEV.md`)

```powershell
npm run lint; npm run build                       # vérifications locales
# Tester la preview sur la branche dev (Vercel auto)
DATABASE_URL="<url prod>" npm run backup          # sauvegarde AVANT release
# Si schéma modifié : DATABASE_URL="<url prod>" npx prisma db push
git checkout main; git pull; git merge --no-ff dev; git push origin main
# Vercel déploie automatiquement main → production
```

Rollback : Vercel → Deployments → ancien déploiement → « Promote to Production » (code) ; **la base n'est pas restaurée** (faire des changements de schéma rétrocompatibles).

## Maintenance courante

| Tâche | Fréquence | Comment |
|---|---|---|
| Sauvegarde JSON | **Hebdo minimum** | `npm run backup` (avec `DATABASE_URL` prod) ou bouton `/journal` — ⚠️ le cron « automatique » ne sauvegarde rien (BACKUP-002) |
| Vérifier les alertes stock | Quotidien | Dashboard → `/reassort` |
| Revue du journal d'audit | Hebdo | `/journal` (attention : fichier éphémère sur Vercel) |
| `npm audit` | Mensuel | Dépendances |
| Purge de fichiers sensibles | Une fois | `.env.prod.bak`, `dev.db` ×2, vieux exports dans `app/backups/` |
| Rotation `JWT_SECRET` | Annuelle / suspicion | Invalide toutes les sessions (révoque tout le monde) |
| Vérifier `CRON_SECRET` en prod | Une fois | S'assurer qu'il est **défini** (sinon cron publics) |
| Relève IMAP | Selon cron | Config dans `/fournisseurs` → « Paramètres E-mail » (ou variables `IMAP_*`) |

## Opérations à NE PAS faire

- `npm run db:push` sur la prod sans sauvegarde préalable.
- Exécuter `reset-articles` / `clean-factures-and-prices` sans `CONFIRM_REMOTE_DB=oui` (et jamais sans nécessité).
- Supprimer un article/chantier référencé par des mouvements (**cascade → perte d'historique**).
- Déployer `main` directement sans passer par `dev`/preview (le workflow impose la preview).
- Copier le dossier `app/` ailleurs avec `.env*` présents (fuite de secrets).
