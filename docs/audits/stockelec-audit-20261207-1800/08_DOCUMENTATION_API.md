# 08 — Documentation API & Surface serveur

Deux surfaces : les **Route Handlers** HTTP (`/api/*`) et les **Server Actions** (invoquées par les composants React — appelables directement par POST, cf. avertissement `articles.ts` L14-20).

## A. Routes HTTP (`src/app/api/`)

| Méthode | Route | Auth | Effet | Détails |
|---|---|---|---|---|
| GET | `/api/backup/export` | `getSession` + `role==GERANT` | **Lecture** | Sérialise les 10 tables en JSON téléchargeable (`route.ts` L7-83). Contenu : users (hashs inclus), configMail (mdp IMAP **en clair** — SEC). |
| GET | `/api/cron/backup` | `CRON_SECRET` si configuré, sinon **ouvert** | **Écrit log audit seulement** | Compte les lignes des tables et appelle `logAudit('CREATION','SauvegardeAutomatique', 'Snapshot hebdomadaire…')`. ⚠️ Ne produit **aucune sauvegarde réelle** (BACKUP-002). |
| GET | `/api/cron/fetch-emails` | `Authorization: Bearer CRON_SECRET` si configuré, sinon **ouvert** | **Écrit** : relève IMAP + import factures | `config-mail.syncMailboxNow({isCron:true})` — analyse PDF via Gemini puis `saveFactureAndCheckPrices` (écritures factures/lignes/articles/mouvements/aliases). |
| POST | `/api/factures/parse` | `getSession` | **Lecture seule** (pas de persistance) | PDF/image base64 → Gemini → rapprochement catalogue ; retourne structure de facture (`route.ts` L10-82). |
| GET | `/api/fix-db` | `getSession` + `GERANT` | **ÉCRIT** (GET mutatif) | Recalcule `prixUnitairePrecedent` et `alerteHausse` sur toutes les lignes de facture (L7-85). ⚠️ GET avec effets de bord (SEC-010). |
| POST | `/api/scan-photo` | `getSession` | Lecture (pas de persistance) | Photo base64 → Gemini → correspondances catalogue+alias avec confiance. ⚠️ Pas de limite de taille de fichier visible (SEC-011). |
| POST | `/api/sync` | `getSession` | **Écrit** | Synchronisation file hors-ligne : types d'ops `CREER_ARTICLE`, `MODIFIER_ARTICLE`, `DEPART_MATIN`, `RETOUR_CHANTIER`, `AJUSTER_STOCK`, `OUTILLAGE_*` ; idempotence par marqueur `[SYNC:<opId>]` dans `observation` (L26-383). Transactions partielles. |

### Détails du contrôle cron

```ts
// api/cron/fetch-emails/route.ts — le secret n'est vérifié QUE s'il est configuré
const cronSecret = process.env.CRON_SECRET
if (cronSecret && authHeader !== `Bearer ${cronSecret}`) return 401
```

→ Si `CRON_SECRET` n'est **pas** défini en production, `/api/cron/fetch-emails` et `/api/cron/backup` sont **appelables publiquement** (SEC-012). `fetch-emails` provoque des écritures en base (import de factures).

## B. Server Actions (`src/app/actions/*.ts`)

### auth.ts — comptes et sessions

| Fonction | Auth exigée | Effet |
|---|---|---|
| `login` | — (porte d'entrée) | Vérifie bcrypt, **migre mot de passe en clair→bcrypt**, **crée l'admin par défaut si absent** (SEC-002), pose cookie session 30 j |
| `logout` | — | Supprime cookie |
| `getSession` | — | Déchiffre JWT → `{username, role}` |
| `initAdmin` | interne | Crée `cedricelec`/`GERANT` si absent |
| `createUser`, `deleteUser`, `adminResetPassword`, `updateUserEmail` | `GERANT` | Gestion d'équipe |
| `requestPasswordReset` | — | Token JWT 1 h + e-mail SMTP |
| `resetPasswordWithToken` | — | Nouveau mdp (min 3 caractères — SEC-009) |
| `changePassword` | session | Changement volontaire |

### articles.ts — catalogue (déclaration L14-20 : « le middleware ne suffit pas »)

| Fonction | Auth | Effet |
|---|---|---|
| `rechercherArticlesCatalogue`, `trouverArticleParCodeBarre`, `getArticles`, `getArticlesActifsAvecStocks`, `getArticleById`, `getCategories` | **aucune** (lectures) | Lecture catalogue + stocks |
| `createArticle` | `exigerSession()` | Création + anti-doublon |
| `updateArticle` | `exigerSession()` | Édition complète |
| `deleteArticle` | `exigerSession()` + `GERANT` | Suppression (+ cascade mouvements — STOCK-003) |
| `entrerStock`, `entrerStockRapide`, `ajusterStockDirect` | `exigerSession()` | Mouvements `Achat`/corrections |

### chef-articles.ts — catalogue restreint

`creerArticleChef`, `modifierArticleChef`, `ajusterStockChef` — session `GERANT|CHEF_EQUIPE`, liste blanche de champs (prix exclu), limites de validation (max 1 000 000). **Bien protégées** (L42-51).

### mouvements.ts — historique & saisies

| Fonction | Auth | Remarque |
|---|---|---|
| `getMouvements`, `getMouvementsFiltered` | **aucune** | Lectures, limite 200/2000 |
| `createMouvement` | `exigerSession()` | Validation métier partielle (type non whitelisté — STOCK) |
| `deleteMouvement` | `exigerSession()` | Suppression physique (STOCK-002) |
| `annulerMouvement` | `exigerSession()` | Mouvement inverse |
| `ajusterStockDirect`, `corrigerStock` | `exigerSession()` | Corrections signées |

### depart.ts / retour.ts — flux terrain

| Fonction | Auth | Transaction | Remarque |
|---|---|---|---|
| `validerDepartMatin` | session | OUI (boucle tx) | **Aucun contrôle de dispo** (STOCK-001) |
| `validerRetourChantier` | session | OUI | Types limités Retour/Consomme/Perte ; `Math.floor` |

### chantiers.ts — ⚠️ contrôles absents dans le fichier

| Fonction | Auth | Remarque |
|---|---|---|
| `getChantiers`, `getChantierById`, `creerChantier`, `modifierChantier`, `supprimerChantier`, `cloturerChantier`, `getRestesChantier` | **aucune visible** | `cloturerChantier` = 4 écritures non atomiques (STOCK-006). Constats SEC-004. |

### outillage.ts — ⚠️ contrôles partiels

`getOutillages`, `creerOutillage`, `modifierOutillage`, `supprimerOutillage`, `emprunterOutillage`, `retournerOutillage`, `retournerOutillageRapide` — transactions présentes pour emprunt/retour ; **pas de `getSession` visible** dans le fichier (SEC-005).

### Divers

| Fichier | Fonctions | Auth |
|---|---|---|
| `factures.ts` | `saveFactureAndCheckPrices`, `updateStatutAvoir`, `getFactures`, `getPriceHistory`, `getMultiReferencesPrices`, `deleteFacture` | session requise sur mutations ; lectures sans contrôle |
| `reassort.ts` | `marquerFournisseurCommeCommande` | **aucune** → crée des `Achat` (SEC-006) |
| `alias.ts` | `upsertAlias`, `getAlias`, `deleteAlias` | **aucune** (SEC-007) |
| `import-articles.ts` | `executerImportArticles` | `GERANT` + logAudit |
| `reception-magique.ts` | `verifierReferencesConnues` (aucune), `validerReceptionMagique` (`GERANT`) | mixte |
| `inventaire.ts` | `corrigerStock` | `GERANT` |
| `rentabilite.ts` | `getAchatsParChantier` | **aucune** (données financières exposées — SEC-008) |
| `config-mail.ts` | `getConfigMail`, `saveConfigMail`, `testConfigMail`, `syncMailboxNow` | session requise (sauf isCron) ; **retourne le mot de passe IMAP** au client (SEC-014) |

## C. Surface d'exposition synthétique

```mermaid
flowchart TB
    subgraph Publique["Sans session"]
        L[/login, /mot-de-passe-oublie, /reset-password/]
        C[/api/cron/* si CRON_SECRET absent/]
        A1[Actions sans exigerSession\nchantiers/outillage/reassort/alias/rentabilite/lectures]
    end
    subgraph Authentifiee["Session valide (tout rôle)"]
        P[Pages + actions de mutation protégées]
        API[/api/sync, /api/scan-photo, /api/factures/parse/]
    end
    subgraph Gerant["GERANT uniquement"]
        G[/api/backup/export, /api/fix-db/]
        G2[deleteArticle, équipe, inventaire, réception magique, import]
    end
```

- **Total routes HTTP** : 7 · **Total fichiers d'actions** : 16 · ~45 fonctions exportées.
- Middleware : `/api` **non couvert** ; chaque route gère (ou non) sa propre auth.
- CSRF : les Server Actions héritent des protections d'origine de Next ; les GET mutatifs (`fix-db`, `cron`) sont exposés au déclenchement par simple lien (SEC-010).
