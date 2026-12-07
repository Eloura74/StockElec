# 21 — Contexte StockElec pour une IA (fiche d'amorçage autonome)

> Ce fichier permet à une nouvelle IA de comprendre le projet en une lecture, sans ré-auditer.
> Compléter avec `README.md` (index) et `22_RAPPORT_AUDIT_INTEGRAL.md` (synthèse complète).

## Identité

- **Projet** : StockElec (aussi appelé « StockPro » dans les e-mails).
- **Métier** : gestion de stock d'une entreprise d'électricité (branding « CédricElec / Quentin Électricité »).
- **Racine dépôt** : `a:\02-PROJECTS\GestionStockQuentinElec` — code applicatif dans `app/`.
- **Repo** : `github.com/Eloura74/StockElec`, branche `main` → production Vercel (`stock-elec`).
- **HEAD audité** : `9ed4dcb` (18/11/2026). 147 commits.

## En une phrase

PWA Next.js 16 permettant à un gérant de piloter dépôt/chantiers/factures (IA Gemini) depuis un bureau, et aux chefs d'équipe de scanner les départs/retours de matériel sur mobile — y compris **hors-ligne** (IndexedDB + sync idempotente).

## Architecture en 10 points

1. **Monolithe Next.js 16.2.9 App Router** + React 19 + TypeScript strict, Turbopack.
2. **Prisma 6 → PostgreSQL** (managé Vercel en prod, Docker `postgres:16` sur `:5433` en dev). Pas de migrations — `db:push`.
3. **Stock = event sourcing** : pas de compteur persisté ; tout est calculé depuis `Mouvement` + `Article.stockInitial` par `src/lib/stockUtils.ts` (`calculerStocksDepuisAgregats`).
4. **Backend = 16 fichiers de Server Actions** (`src/app/actions/`) + 7 routes HTTP (`src/app/api/`).
5. **Auth** : JWT HS256 (`jose`) cookie `session` httpOnly, 30 j ; rôles `GERANT` / `CHEF_EQUIPE` ; middleware n'exclut PAS les Server Actions → chaque action doit appeler `getSession()` (certaines ne le font pas — voir 10).
6. **PWA offline** : `@ducanh2912/next-pwa` + `lib/offline-sync.ts` (outbox IndexedDB, ops idempotentes marquées `[SYNC:id]` dans `observation`, POST `/api/sync`).
7. **IA** : `lib/gemini-factures.ts` (factures PDF → JSON structuré) et `lib/gemini-photo.ts` (reconnaissance matériel) — 4 modèles Gemini en repli.
8. **IMAP** : `actions/config-mail.ts` relève les pièces jointes PDF non lues → import facture ; config stockée en base (`ConfigMail`, **mdp en clair**).
9. **Journal d'audit** : `lib/audit.ts` écrit `data/audit.json` (fichier, capé 1000, éphémère en serverless).
10. **Sauvegardes** : `scripts/backup-db.ts` + `GET /api/backup/export` (JSON 10 tables) ; le « cron hebdomadaire » n'écrit **aucun fichier**.

## Fichiers critiques à lire en priorité

| Priorité | Fichier | Contient |
|---|---|---|
| 1 | `app/prisma/schema.prisma` | 10 modèles, cascades |
| 2 | `app/src/lib/stockUtils.ts` | Toute la logique de stock |
| 3 | `app/src/lib/auth.ts` + `src/middleware.ts` | Session, rôles, secret en dur ⚠️ |
| 4 | `app/src/app/actions/*.ts` | Mutations + contrôles (hétérogènes) |
| 5 | `app/src/app/api/sync/route.ts` | Sync offline |
| 6 | `app/src/lib/article-matching.ts` | Anti-doublon multi-clés |
| 7 | `app/src/app/actions/factures.ts` | Factures + prix + ventilation |

## Règles métier à ne pas casser

- `Depart` : dépôt −q / chantier +q · `Retour` : chantier −q / dépôt +q · `Consomme`/`Perte` : chantier −q (définitif) · `Achat`/`Correction_Plus` : dépôt +q · `Correction_Moins` : dépôt −q · `Correction` : dépôt +q **signée**.
- Garde-fou : `stockChantiersTotal < 0` → déficit transféré au dépôt, chantier affiché à 0.
- Anti-doublon : toujours passer par `trouverArticleCatalogue` (réf exacte → normalisée → EAN → réf fournisseur → couple fournisseur/réf → alias).
- Types whitelistés côté retour : `Retour`/`Consomme`/`Perte` uniquement.
- `Mouvement.utilisateur` = texte libre ; `observation` transporte `[SYNC:id]` et `(#FACTURE:id)` (ne pas les écraser).

## Pièges connus (avant toute modif)

- Actions **sans `getSession()`** : `chantiers.*`, `outillage.*` (mutations), `reassort.ts`, `alias.ts`, lectures `factures`/`rentabilite` — le middleware ne protège PAS les Server Actions.
- `onDelete: Cascade` → supprimer Article/Chantier/Outillage efface l'historique.
- `deleteMouvement` supprime un événement (préférer `annulerMouvement`).
- `cloturerChantier` et `saveFactureAndCheckPrices` non transactionnels.
- Pas de contrôle de disponibilité sur les sorties.
- `GET /api/fix-db` mutatif ; `/api/cron/*` public si `CRON_SECRET` absent.
- `quantite Int` seulement ; `Math.floor` sur les retours.
- Composants >50 Ko : `FournisseursClient`, `DynamicDashboardClient`, `DepartMatinClient`.
- `next-pwa` mort, `dev.db` ×2 résidus, `.env.prod.bak` sensible.

## Comment tester prudemment

- Environnement jetable : `npm run db:up` + `db:push` + `npm run dev` (base vide ; admin auto-créé).
- Ne JAMAIS pointer `DATABASE_URL` sur la prod pour un test destructif (garde `CONFIRM_REMOTE_DB` existe sur scripts, pas sur `db:push`).
- Aucun test automatisé n'existe → toute régression doit être vérifiée manuellement ou en ajoutant vitest.

## Ce qui est demandé historiquement

- Dernier commit `9ed4dcb` « correction secu » (sécurisation API/actions partielle).
- `doc/WORKFLOW_DEV.md` = source de vérité du workflow release (main→prod, dev→preview, backup avant merge).
- `AGENTS.md` : ce Next.js 16 diffère des conventions connues → consulter `node_modules/next/dist/docs/`.
