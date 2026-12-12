# Audit V2.2 → Production — matrice de transfert

- **Prod de référence** : `dba9f43` (main, `Eloura74/StockElec`, projet `prj_OepZ3VUCveZDi7oQCaiCKh2Jl6zt`, URL stock-elec-beta.vercel.app), racine `app/`.
- **Source staging** : `fd5deb5` (`Eloura74/stock-elec-staging`, validation 29/29 docs, 84/84 sécu, 32/32 régression, 65/65 unit+intégration).
- **Point de restauration** : tag local `pre-v22-integration`, branche `integration/v2.2-production`. **Aucun push, aucun déploiement.**

## Inventaire du diff (src/)

- **0 fichier présent en prod seul** (la prod n'a aucune fonctionnalité absente du staging en termes de fichiers).
- **41 nouveaux fichiers staging** : périmètre V2.2 + garde-fous staging.
- **81 fichiers communs modifiés** (dont certains uniquement fins de ligne, ex. `branding.ts`).
- **40 fichiers identiques** (`article-matching.ts`, `stockUtils.ts`, `audit`…).

## Découvertes critiques

| Sujet | Prod | Staging | Décision transfert |
|---|---|---|---|
| `JWT_SECRET` | **absent du .env** → secret codé en dur dans `auth.ts` | obligatoire via `staging-config` | Garder la résolution `env || fallback` (sinon invalidation de toutes les sessions). Noter `JWT_SECRET` à provisionner en Vercel ensuite. |
| `CRON_SECRET` | absent → routes cron **sans authentification** (`fetch-emails` relève IMAP réel !) | `cron-guard` fail-closed (503 sans secret) | Transférer fail-closed + suppression contournement `isCron`. **Action requise : ajouter `CRON_SECRET` dans Vercel** sinon les cron s'arrêtent (sécurisé). |
| `initAdmin()` | crée `cedricelec`/`cogolin` codé en dur si absent | supprimé | Supprimer (credential en dur). Compte existant en base → aucun impact. |
| Mots de passe en clair | migration silencieuse à la connexion | supprimée (bcrypt seul) | **Conserver** la migration (comptes historiques) + ajouter throttle + hash factice anti-énumération. |
| `IndexedDB` | `stockelec-offline-v1` | `stockelec-staging-offline-v1` | Copier le code en **conservant le nom prod** (stores identiques v1 : outbox+snapshots, file préservée). |
| `lib/prisma.ts` | fallbacks URL (build Vercel) | exige `staging-config` | **Garder la version prod** — ne jamais porter. |
| `ENABLE_*` gates | services actifs (IMAP, SMTP, Gemini, CRON) | tous fermés par défaut | **Ne pas porter les gates.** Exception : `ENABLE_DOCUMENT_AI` gardé pour le NOUVEAU moteur documentaire (off → MANUEL, aucun appel Gemini jusqu'à activation explicite). |
| `isCron` bypass | `syncMailboxNow({isCron:true})` sautait l'auth | refactor `lib/mail-sync.ts` (non action) | Porter le refactor sans le gate IMAP. |
| Factures → stock | `saveFactureAndCheckPrices` créait des `Achat` | `modeStock: AUCUN` défaut, `RECEPTION_CONFIRMEE` explicite | Porter : nouvelle facture = preuve financière, pas d'écriture stock sauf confirmation. **Stratégie de bascule requise** (§11). |
| `fix-db` route | mutatrice, role check getSession | identique + `optionalGerant` | Porter (hardening authz). |
| `vercel.json` | absent | absent | CRON configuré dans le dashboard Vercel — rien à porter. |
| `.env` | DATABASE_URL, GEMINI_API_KEY, SMTP_* | jamais lu | Aucun secret copié. |

## Matrice de transfert

### LOT A — fonctionne avec le schéma actuel (aucune migration)

| Fonctionnalité | Fichiers | Adaptation |
|---|---|---|
| Gardiens rôles fail-closed | `lib/authz.ts` | copie exacte |
| Throttle connexion | `lib/login-throttle.ts`, hook dans `actions/auth.ts` | copie ; table `LoginAttempt` auto-créée + incluse dans le SQL du LOT B (bonus) |
| Middleware durci | `middleware.ts` | adapté : `SESSION_COOKIE` + `decryptSession` (via `lib/app-config.ts`) |
| Session stricte | `lib/auth.ts` | `decryptSession` (refuse jetons reset) ; résolution du secret conservée |
| Cron fail-closed | `lib/cron-guard.ts`, `api/cron/*` | sans flag `ENABLE_CRON` ; exige `CRON_SECRET` (fail-closed) |
| IMAP hors Server Action | `lib/mail-sync.ts`, `actions/config-mail.ts`, `api/cron/fetch-emails` | sans `ENABLE_IMAP` |
| Mailer | `lib/mailer.ts` | sans `ENABLE_SMTP`, sans `use server` |
| Login UI | `login/page.tsx` | bouton cliquable (`z-10`), throttle, purge cache |
| API durcies | `api/{sync,scan-photo,factures/parse,backup/export,fix-db}` | `authz` au lieu de `getSession` |
| Actions durcies + V2 | `actions/*` (factures, articles, mouvements, chantiers, outillage, depart, retour, reassort, inventaire, alias, import-articles, chef-articles, reception-magique, rentabilite, config-mail) | copies exactes (authz intégrée) |
| UI V2 existantes | pages/clients modifiés + `components/*` + `components/v2/ui.tsx` | copies exactes ; `layout.tsx` adapté (pas de bandeau) |
| Hors-ligne | `lib/offline-sync.ts`, `api/sync` | `DB_NAME` prod conservé |

### LOT B — nécessite la migration SQL (9 tables + colonnes additives)

| Fonctionnalité | Fichiers | Dépendances DB |
|---|---|---|
| Documents (stockage privé, analyse, rejeu contrôle) | `lib/documents/*`, `api/documents/*` | `DocumentFournisseur`, `DocumentContenu` |
| Bons de livraison | `lib/livraisons/*`, `app/livraisons/*`, `actions/livraisons.ts` | `BonLivraison`, `LigneLivraison`, `Mouvement.origine/ligneLivraisonId/cleIdempotence` |
| Rapprochement factures | `app/rapprochement/*`, `actions/rapprochement.ts`, `lib/livraisons/rapprochement.ts` | `RapprochementLivraisonFacture`, `Facture.*Cle`, `statutStock`, `documentId` |
| Avoirs + retours | `lib/avoirs/*`, `app/avoirs/*`, `actions/avoirs.ts` | `AvoirFournisseur`, `LigneAvoir`, `ImputationAvoir`, `RetourFournisseur` |
| Analyse IA documentaire | `lib/documents/moteur.ts`, `controle.ts` | tables ci-dessus + `@google/genai`, `sharp`, `pdf-parse` |
| Coûts matériel rentabilité | `rentabilite/CoutsMateriel.tsx` | `LigneLivraison` |

Le code LOT B est **inerte sans la migration** : les routes échoueraient proprement (erreur Prisma), pas de page « fonctionnelle en apparence ». Activation = migration + activation explicite (`ENABLE_DOCUMENT_AI` pour l'IA).

## Exclusions formelles (staging-only)

`staging-config.ts`, `StagingBanner.tsx`, scripts `staging-*`, `.env*`, `.vercel/`, `tests/e2e` (URL/identifiants staging), gates `ENABLE_*` (sauf `ENABLE_DOCUMENT_AI`), `[STAGING]` metadata, IndexedDB renommée, fixtures TEST.

## Migration SQL (§10 mission)

- Générée par `prisma migrate diff --from-schema-datamodel <prod> --to-schema-datamodel <v2>` — **jamais exécutée** sur la prod.
- Additive : 9 `CREATE TABLE`, `ALTER TABLE` avec colonnes NULL par défaut / valeurs par défaut (`statutStock DEFAULT 'HISTORIQUE'`, `conditionnement DEFAULT 1`, `prixStatut DEFAULT 'PRIX_INCONNU'`, `dejaComptabilise DEFAULT false`…), index, `@@unique([fournisseurCle,numeroCle])` facture/avoir, `Mouvement.cleIdempotence @unique`, `RetourFournisseur.mouvementId/cleIdempotence @unique`.
- **Pré-contrôles avant application** (dans `migration-v2.sql`) : doublons `(fournisseurCle,numeroCle)` inexistants aujourd'hui (colonnes nouvelles → pas de risque sur l'unique facture tant qu'elles restent NULL ; les remplissages ultérieurs doivent normaliser avant écriture), `Mouvement.cleIdempotence` NULL partout → unique OK.
- Verrous : `ALTER TABLE … ADD COLUMN` rapide sur PostgreSQL 12+ (défauts constants non volatiles) ; `CREATE INDEX` à faire `CONCURRENTLY` si la base est chargée (fournis en variante commentée).
- Pas de hook : la migration n'est branchée sur **aucun** script npm/vercel/prebuild.
