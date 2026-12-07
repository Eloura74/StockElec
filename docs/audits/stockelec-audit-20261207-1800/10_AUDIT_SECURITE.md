# 10 — Audit de sécurité (analyse passive uniquement)

Périmètre : analyse statique du code, des configurations et des fichiers de dépendances. **Aucun test actif** : pas de scan réseau, pas de tentative d'authentification, pas d'exploitation, pas d'envoi de requêtes vers la production.

## A. Authentification & sessions

| ID | Constat | Sévérité | Preuve |
|---|---|---|---|
| SEC-001 | **Secret JWT de repli codé en dur** : `process.env.JWT_SECRET \|\| '<secret-en-clair-dans-le-repo>'`. Si `JWT_SECRET` n'est pas défini en prod, n'importe quel lecteur du repo public peut forger des sessions `GERANT`. | **CRITIQUE** | `src/lib/auth.ts` L9 |
| SEC-002 | **Compte gérant auto-recréé** au login : `initAdmin` crée `cedricelec` / mot de passe `cogolin` (codé en dur) si l'utilisateur est absent → porte dérobée permanente après suppression du compte. | **CRITIQUE** | `src/app/actions/auth.ts` `initAdmin` |
| SEC-003 | Rétrocompatibilité mot de passe **en clair** : `login` accepte `user.password === plainPassword` puis migre en bcrypt → tout hash non migré reste un mot de passe en clair stocké en base. | ÉLEVÉ | `actions/auth.ts` `login` |
| SEC-004 | Cookie session : `httpOnly` ✔ ; `secure`/`sameSite` non explicités dans `updateSession` (attributs à vérifier côté création ; `sameSite=Lax` probable par défaut navigateur mais non déclaré). | MOYEN | `lib/auth.ts` `updateSession` |
| SEC-005 | Pas de verrouillage/rate-limit sur `login` ni `requestPasswordReset` → brute force possible (pas de CAPTCHA, pas de compteur d'échecs). | ÉLEVÉ | `actions/auth.ts` |
| SEC-006 | Session JWT 30 jours, **stateless, sans révocation** : `deleteUser` ne révoque pas les tokens déjà émis → un chef d'équipe supprimé garde l'accès jusqu'à expiration. | ÉLEVÉ | `lib/auth.ts`, `actions/auth.ts` `deleteUser` |
| SEC-007 | Politique de mot de passe minimale = **3 caractères** (création & reset). | MOYEN | `actions/auth.ts` `createUser`/`resetPasswordWithToken` |

## B. Autorisation — le point le plus grave

Le middleware (`src/middleware.ts` L42-64) ne protège que les **pages** ; il exclut `/api` et **ne couvre pas les Server Actions** (commentaire explicite `articles.ts` L14-20 : « les Server Actions sont appelables directement, le middleware ne suffit pas »). La sécurité repose donc sur `exigerSession()`/`getSession()` **dans chaque action** — or :

| ID | Action(s) sans contrôle de session (écritures sauf mention) | Sévérité | Fichier |
|---|---|---|---|
| SEC-008 | `marquerFournisseurCommeCommande` → crée des `Achat` (faux stocks) par tout appelant non authentifié | **CRITIQUE** | `actions/reassort.ts` L6-26 |
| SEC-009 | `upsertAlias`, `deleteAlias` → modifie le référentiel anti-doublon | ÉLEVÉ | `actions/alias.ts` |
| SEC-010 | `getChantiers`, `creerChantier`, `modifierChantier`, `supprimerChantier`, **`cloturerChantier`** (retours massifs + clôture) | **CRITIQUE** | `actions/chantiers.ts` |
| SEC-011 | `creerOutillage`, `modifierOutillage`, `supprimerOutillage`, `emprunterOutillage`, `retournerOutillage` | ÉLEVÉ | `actions/outillage.ts` |
| SEC-012 | Lectures exposées : `getFactures` (données financières complètes), `getAchatsParChantier` (rentabilité), `getArticles*`, `getMouvements`, `getConfigMail` retourne **`imapPassword` en clair** | ÉLEVÉ | `factures.ts`, `rentabilite.ts`, `articles.ts`, `mouvements.ts`, `config-mail.ts` L11-32 |
| SEC-013 | `corrigerStock` (inventaire) limitée au `GERANT` ✔ ; mais `corrigerStock` de `mouvements.ts` n'exige qu'une session quelconque → un `CHEF_EQUIPE` peut corriger le stock (incohérence de droits avec `ajusterStockChef` qui le permet aussi — à clarifier fonctionnellement) | MOYEN | `mouvements.ts` vs `inventaire.ts` |

> Note : le code de `depart.ts`, `retour.ts`, `chef-articles.ts`, `import-articles.ts`, `inventaire.ts`, `reception-magique.ts`, `factures.ts` (mutations) applique correctement `getSession`/`exigerSession` — la protection est **hétérogène**, pas absente.

## C. Routes API

| ID | Constat | Sévérité | Preuve |
|---|---|---|---|
| SEC-014 | `CRON_SECRET` optionnel : si non défini, `/api/cron/fetch-emails` et `/api/cron/backup` sont **publics** ; `fetch-emails` déclenche des **écritures** (import de factures IMAP) | **CRITIQUE** | `api/cron/fetch-emails/route.ts` L9-12 |
| SEC-015 | `GET /api/fix-db` : écritures en base via GET → déclenchement par lien/image/CSRF-primitive ; protection `GERANT` présente mais la méthode est impropre | MOYEN | `api/fix-db/route.ts` |
| SEC-016 | `/api/scan-photo` : pas de limite de taille/type visible avant envoi à Gemini → coût API + vecteur DoS | MOYEN | `api/scan-photo/route.ts` |
| SEC-017 | `/api/backup/export` : inclut `users` (hashs) et `configMail` (**imapPassword en clair**) dans le JSON → la sauvegarde exportée est un secret à protéger | ÉLEVÉ | `api/backup/export/route.ts`, `scripts/backup-db.ts` L32-54 |

## D. Secrets & données sensibles

| ID | Constat | Sévérité |
|---|---|---|
| SEC-018 | `ConfigMail.imapPassword` stocké **en clair en base** | ÉLEVÉ |
| SEC-019 | `.env` / `.env.prod.bak` / `.env.local` présents localement avec secrets réels — gitignorés ✔ mais `.env.prod.bak` traîne dans le dossier projet (risque de fuite par copie/sauvegarde du dossier) | MOYEN |
| SEC-020 | `docker-compose.yml` contient des identifiants dev en clair (acceptable pour du local 127.0.0.1) | FAIBLE |
| SEC-021 | Fallback `DATABASE_URL` factice au build : bonne pratique (empêche connexion accidentelle à la prod) | POSITIF |
| SEC-022 | Aucune clé API en dur dans `src/` (GEMINI/SMTP/IMAP via env) | POSITIF |

## E. Injection, XSS, entrees

- Prisma paramétré partout ; seules 3 raw queries dans `lib/chantier-adresse.ts` : `$executeRawUnsafe('ALTER TABLE ... IF NOT EXISTS "adresse" TEXT')` (chaîne statique, sûre) + `$queryRaw(Unsafe)` SELECT/UPDATE **avec paramètres** → **pas d'injection SQL constatée**.
- Pas de `dangerouslySetInnerHTML` constaté dans les fichiers inspectés ; React échappe par défaut.
- Uploads : base64 JSON (pas de stockage serveur) → pas de risque d'exécution de fichier ; mais absence de validation MIME stricte / taille (SEC-016).
- `zod`/validation de schéma : **absent** — validations ad hoc `parseInt`/`Number` ; `createMouvement` accepte un `type` libre non whitelisté (mouvement inconnu ignoré par le calcul → mouvement « fantôme » en base).

## F. Transport, en-têtes, frontière

- HTTPS géré par Vercel (NON VÉRIFIÉ : pas d'accès au domaine — mais Vercel fournit TLS par défaut).
- Aucun en-tête de sécurité déclaré (`next.config.ts` ne définit pas `headers()`) : pas de CSP, HSTS, X-Frame-Options explicites → MOYEN.
- Le service worker (`next-pwa`) met en cache l'app shell : attention au cache des réponses authentifiées (config par défaut : non vérifié en runtime).

## G. Synthèse sécurité

| Domaine | Note | Commentaire |
|---|---|---|
| Authentification | ⚠️ | bcrypt + JWT OK, mais secret de repli + admin auto-recréé + sessions non révocables |
| Autorisation | 🔴 | Actions serveur sans contrôle — risque principal du projet |
| Secrets | ⚠️ | Env correct, mais IMAP en clair en base + backup exporte les secrets |
| API | ⚠️ | Cron ouvert si secret absent, GET mutatif |
| Données | ⚠️ | Cascade destructrice, pas d'immutabilité du journal |
| Surface | 🟢 | Pas d'injection SQL, pas d'upload fichier serveur, XSS limité |

**Priorité absolue : SEC-001, SEC-002, SEC-008, SEC-010, SEC-011, SEC-014** — voir `18_ROADMAP_AMELIORATIONS.md`.
