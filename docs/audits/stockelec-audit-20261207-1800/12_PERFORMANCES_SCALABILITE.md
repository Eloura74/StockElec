# 12 — Performances & scalabilité (analyse statique — aucun test de charge exécuté)

## Modèle de charge attendu

- Utilisateurs : ~1 gérant + quelques chefs d'équipe (< 20 utilisateurs).
- Volumétrie estimée : ~78 000 réf. catalogue (import YESSS), mouvements croissants continûment, ~9,4 Mo de données exportées (backup 05/11).
- Trafic : faible mais avec **pics interactifs** (départ matin multi-articles, sync hors-ligne, parse IA).

## Points forts (CONFIRMÉ)

| ID | Pratique | Preuve |
|---|---|---|
| PERF-001 | **Agrégation SQL** `groupBy` plutôt que chargement de tous les mouvements pour les listes (`getArticlesActifsAvecStocks`, `depart-matin`, dashboard) | `articles.ts`, `depart-matin/page.tsx` L23 |
| PERF-002 | `Promise.all` sur les requêtes indépendantes (dashboard, catalogue, depart-matin) | `page.tsx` L9-27 |
| PERF-003 | Recherche catalogue limitée à 40 résultats, mouvements à 200 (2000 filtrés) | `articles.ts` L81, `mouvements.ts` |
| PERF-004 | Index applicatif en mémoire (`construireIndexCatalogue`, Maps multi-clés) → rapprochement O(1) pour factures/imports | `lib/article-matching.ts` |
| PERF-005 | Import Excel par lots de 1000 avec transaction unique | `import-articles-db.ts` L35 |
| PERF-006 | Service worker PWA + cache statique (first paint rapide, usage offline) | `next.config.ts`, `sw.js` |
| PERF-007 | Données dashboard pré-calculées côté serveur → client léger | `page.tsx` L142-180 |

## Points de friction

| ID | Constat | Impact | Preuve |
|---|---|---|---|
| PERF-010 | **Aucun index DB** hors PK/UK : `Mouvement.articleId`, `type`, `date`, `chantierId` ; `LigneFactureFournisseur.reference`/`chantier` non indexés → `groupBy` + `where` en scan séquentiel croissant | Dégradation progressive avec le temps | `schema.prisma` |
| PERF-011 | Agrégats recalculés sur **tout l'historique** à chaque chargement du catalogue/dashboard/depart-matin : coût O(mouvements) par page | Moyen aujourd'hui, élevé à terme | `articles.ts` `getArticlesActifsAvecStocks` |
| PERF-012 | Page catalogue SSR 49 Ko + `findMany` massif → possible TTFB lent et payload client lourd | Moyen | `catalogue/page.tsx` |
| PERF-013 | Chargement **intégral** du catalogue + alias en mémoire à chaque saveFacture/creerArticleChef/import → ~78 k lignes en RAM serveurless par opération | Moyen | `factures.ts` L74-96, `chef-articles.ts` L134 |
| PERF-014 | `historicalPrices` = `findMany` de **toutes** les lignes de facture à chaque sauvegarde de facture | Croît sans borne | `factures.ts` L87-95 |
| PERF-015 | Pas de cache applicatif : `revalidatePath` utilisé, mais pas de `unstable_cache`/cache distribué sur les agrégats | Moyen | global |
| PERF-016 | Sync hors-ligne : requête de présence `[SYNC:id]` **par opération** (`findFirst contains` sur `observation` non indexé) → LIKE scan par op | Faible à volume actuel | `api/sync/route.ts` L65 |
| PERF-017 | `getMultiReferencesPrices` : boucle `findFirst` par référence (N requêtes) | Faible | `factures.ts` L397 |
| PERF-018 | Gemini : appels synchrones ~5-30 s (facture multi-pages) — pas de timeout explicite ni de file d'attente ; en cas d'erreur, 4 modèles essayés séquentiellement | Latence + coût | `gemini-factures.ts` L100 |
| PERF-019 | `audit.json` : lecture+parse+réécriture **complète** du fichier à chaque log | Faible (capé 1000 entrées) | `lib/audit.ts` L32-47 |

## Scalabilité

| Axe | État | Limite réaliste |
|---|---|---|
| Utilisateurs simultanés | OK | Dizaines d'utilisateurs (serverless scale automatiquement) |
| Mouvements cumulés | ⚠️ | Sans index ni matérialisation : confortable jusqu'à ~100 k mouvements, dégradation ensuite |
| Catalogue | ⚠️ | 78 k réf. en mémoire par opération : OK ponctuellement ; plus → pagination obligatoire |
| Hors-ligne | OK | File par appareil, idempotence serveur, pas de conflit multi-appareils géré (last-write-wins) |
| IA/Gemini | ⚠️ | Coût et latence dépendants du quota API ; pas de budget/queue |
| Serverless Vercel | ⚠️ | Durée max des fonctions (10-60 s) : parse de grosses factures risque le timeout |

## Recommandations (ordre d'impact)

1. Ajouter les index manquants : `Mouvement(articleId)`, `(chantierId)`, `(date)`, `LigneFactureFournisseur(reference)`.
2. Matérialiser les soldes (table `StockCourant` ou vue matérialisée recalculée) plutôt que `groupBy` complet à chaque page.
3. Paginer `historicalPrices` et restreindre `findMany` catalogue aux champs utiles.
4. Table dédiée `SyncOperation(opId PK)` au lieu du `LIKE` sur `observation`.
5. Queue + timeout sur les appels Gemini ; budget d'appel.
