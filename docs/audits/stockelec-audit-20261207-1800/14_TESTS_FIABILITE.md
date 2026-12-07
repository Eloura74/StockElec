# 14 — Tests, couverture & fiabilité

## État des tests (CONFIRMÉ)

| Élément | Résultat |
|---|---|
| Fichiers `*.test.*` / `*.spec.*` | **AUCUN** (recherche exhaustive, hors node_modules) |
| Framework de test | **AUCUN** (pas de vitest/jest/playwright en dépendance) |
| Script `test` dans package.json | **ABSENT** |
| CI de test | **ABSENTE** (pas de `.github/workflows`) |
| Script `scripts/test-import-articles.ts` | Présent : test **manuel/ad hoc** du pipeline d'import (pas un test automatisé) |
| Couverture | **0 %** |

## Conséquence

Toute modification de `stockUtils.ts`, `article-matching.ts`, des actions de mouvements ou de `/api/sync` peut introduire une régression **silencieuse** en production. L'application manipule des quantités de stock et des données financières — le coût d'un bug est direct (inventaire faux, valorisations fausses, factures mal contrôlées).

## Analyse de fiabilité sans tests

| Zone critique | Risque de régression | Filet existant |
|---|---|---|
| Calcul de stock (`stockUtils`) | ÉLEVÉ — règles subtiles (correction chantier négatif, types signés) | Double implémentation croisée |
| Anti-doublon (`article-matching`) | MOYEN | Index multi-clés, logique pure testable |
| Sync offline (`/api/sync`) | ÉLEVÉ — idempotence par marqueur texte fragile | Tag `[SYNC:id]` + transactions |
| Auth/session | CRITIQUE — actions non protégées | Hétérogène (voir 10) |
| Intégrité post-panne (clôture chantier, saveFacture) | ÉLEVÉ — non transactionnel partout | Transactions partielles |
| Import Excel | MOYEN | Dry-run fidèle + script manuel |
| Parsing IA (Gemini) | MOYEN | Schéma JSON strict + fallback multi-modèles |
| Schéma/base | MOYEN | `db:push` manuel + ALTER runtime (pas de migrations) |

## Mécanismes de fiabilité déjà présents (hors tests)

- Transactions Prisma : départs, retours, import Excel, outillage, réception magique, création article chef.
- Idempotence sync : `[SYNC:id]` + tri chronologique + mapping tempId→réel.
- Anti-doublon facture : findFirst `(fournisseur, numeroFacture)` insensible à la casse (non transactionnel — race possible mais mitigée).
- Erreurs normalisées : `ActionResult {success, error}` côté chef-articles ; `messageErreur` traduit P2002.
- Garde-fous : stock chantier négatif replafonné ; quantités bornées (max 1 000 000) ; `Math.floor` sur les retours ; types de retour whitelistés.
- Fallback gracieux : `chargerAdressesChantiers` tente Prisma puis raw SQL ; `lib/prisma.ts` bloque au runtime sans URL.

## Plan de test minimal recommandé (sans modifier l'existant)

| Priorité | Couche | Contenu |
|---|---|---|
| P0 | `stockUtils.calculerStocksDepuisAgregats` | Tous les types, correction négative, cas limites |
| P0 | Actions mouvements/chantiers | Auth (401/403), whitelist de types, disponibilité |
| P1 | `/api/sync` | Idempotence, ordre, mapping tempId |
| P1 | `article-matching` | Toutes les méthodes de rapprochement, collisions |
| P2 | `factures.saveFactureAndCheckPrices` | Anti-doublon, syncStock, alertes prix |
| P2 | Import Excel | `executerImport` dryRun vs write, codes-barres dupliqués |
| P3 | E2E critique | Login → depart → retour → inventaire → export |

## Vérifications exécutées pendant cet audit (hors tests fonctionnels)

- `git status` : arbre propre, `main` alignée `origin/main` (preuve de non-modification).
- Recherche exhaustive de fichiers de test : 0 résultat.
- Inventaire complet : 118 fichiers TS/TSX, 16 actions, 7 routes API, 39 composants, 10 modèles.
