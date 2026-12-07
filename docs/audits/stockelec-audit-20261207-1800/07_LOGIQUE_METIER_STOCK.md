# 07 — Logique métier des stocks

## Principe fondateur (CONFIRMÉ)

**Event sourcing simplifié** : aucun compteur de stock persisté. Tout stock est **calculé** à la demande par agrégation de la table `Mouvement` (+ `stockInitial` pour l'amorçage). Avantages : traçabilité totale, aucun désaccord stock/historique ; inconvénients : coût de calcul à chaque requête, règles de calcul dupliquées (voir STOCK-013).

## Formule de calcul — `lib/stockUtils.ts` (source unique de vérité, 167 lignes)

Deux variantes strictement équivalentes :

- `calculerStockArticle(mouvements[])` — parcourt une liste ordonnée (fiche article, ligne L32-110).
- `calculerStocksDepuisAgregats(groupBy[])` — calcule depuis `prisma.mouvement.groupBy({by:[articleId,type,chantierId], _sum})` (L119-167) — utilisée par le dashboard, `depart-matin`, `getArticlesActifsAvecStocks`, `chef-articles.stockDepotActuel`, `import-articles-db`.

```
stockDepot   = stockInitial
stockChantierTotal = 0
pour chaque mouvement :
    Achat            : stockDepot += q
    Correction_Plus  : stockDepot += q
    Correction       : stockDepot += q   (quantité signée possible — voir STOCK-005)
    Correction_Moins : stockDepot -= q
    Depart           : stockDepot -= q ; stockChantierTotal += q
    Retour           : stockChantierTotal -= q ; stockDepot += q
    Consomme         : stockChantierTotal -= q            (définitif)
    Perte            : stockChantierTotal -= q            (définitif)
```

Puis (`stockUtils.ts` L61-64 / L150-154) : si `stockChantierTotal < 0`, on le **transfère** dans le dépôt (`stockDepot += stockChantierTotal`) et on le ramène à 0 — garde-fou qui masque les retours excédentaires mais **transfère le déficit sur le dépôt**.

Sortie : `{ stockDepot, stockChantiersTotal, enAlerte (stockDepot <= stockMinimum && stockMinimum > 0) }` + `normaliserUnite()` pour l'affichage.

**Attention — granularité** : l'agrégat `calculerStocksDepuisAgregats` perd la ventilation **par chantier** ; `stockChantiersTotal` est la somme tous chantiers. Le détail par chantier est recalculé séparément (`depart-matin/page.tsx` L50-68 : `Depart +` / `Retour −` / `Consomme −` / `Perte −` par chantier actif).

## Types de mouvements et sémantique

| Type | Sens stock | Produit par | Observation métier |
|---|---|---|---|
| `Achat` | Dépôt +q | Saisie, facture (`#FACTURE:id`), réassort, réception magique, import | Entrée de matériel neuf |
| `Depart` | Dépôt −q / Chantier +q | Départ matin (panier) | Sortie vers un chantier (ou camion = chantier) |
| `Retour` | Chantier −q / Dépôt +q | Retour chantier | Réintégration dépôt |
| `Consomme` | Chantier −q | Retour chantier | Matériel posé sur site (sorti de l'inventaire) |
| `Perte` | Chantier −q | Retour chantier | Matériel perdu/volé (sorti de l'inventaire) |
| `Correction` | Dépôt +q (signée possible) | `corrigerStock` mouvements.ts — **définit `quantite` signée** | Ajustement ponctuel |
| `Correction_Plus` | Dépôt +q | Ajustements positifs tracés | — |
| `Correction_Moins` | Dépôt −q | Ajustements négatifs tracés | — |

## Inventaire (2 chemins distincts — divergences)

| Chemin | Code | Méthode | Constat |
|---|---|---|---|
| Correction directe | `actions/mouvements.ts` `corrigerStock` L133-158 | Crée un mouvement `Correction` avec `quantite = vraiStock − stockTheorique` (signée !) | Le type `Correction` est traité comme `+q` dans `stockUtils` → la quantité signée est ajoutée telle quelle : **fonctionnellement correct mais surprenant** (un `Correction` à −5 ajoute −5) |
| Ajustement par cible | `actions/inventaire.ts` `corrigerStock` L23-51 + `ajusterStockChef` | Calcule l'écart vs cible → `Correction_Plus`/`Correction_Moins` (toujours positive) | Conforme au calcul |
| Saisie directe | `actions/mouvements.ts` `ajusterStockDirect` L119-131 | Idem par cible | — |
| Import Excel | `lib/import-articles-db.ts` L307-323 | `majStockExistants` → `Correction_Plus/_Moins` | Traçable, transactionnel |

## Interfaçage avec les factures

`saveFactureAndCheckPrices` (`factures.ts` L296-308) : si `ligne.chantier == "STOCK"` → crée un `Achat` (dépôt) ; sinon la ligne reste une **donnée analytique** (coût par chantier, `rentabilite.ts`) sans mouvement de stock — **le matériel facturé « chantier » n'entre jamais en stock**, cohérent avec le métier (livraison directe site).

## Traçabilité

- Qui : `Mouvement.utilisateur` (libre) + `getSession().username` quand l'action la contrôle.
- Quand : `Mouvement.date` (choisissable à la saisie) + `createdAt` immuable.
- Pourquoi : `observation` libre + balises structurées `[SYNC:id]`, `(#FACTURE:id)`, `Création de l'article par X`, `Import Excel (ancien stock : N)`.
- Annulation : `annulerMouvement` crée le mouvement inverse (Achat/Retour/Correction_Plus → Correction_Moins ; sinon Correction_Plus) — **préserve l'historique** (bonne pratique).
- **Mais** `deleteMouvement` supprime physiquement une ligne (L60-69) → trou dans la traçabilité.

## Anomalies et risques sur l'intégrité des stocks

| ID | Constats | Impact | Preuve |
|---|---|---|---|
| STOCK-001 | **Aucun contrôle de disponibilité** : `Depart`, `Retour`, `Consomme`, `Perte`, `Correction_Moins` acceptent toute quantité → stocks fortement négatifs possibles | Élevé : incohérences inventaire masquées par le garde-fou | `validerDepartMatin` (aucune vérif), `createMouvement` |
| STOCK-002 | `deleteMouvement` supprime un événement → re-calcul change rétroactivement tous les états affichés, sans trace de la suppression | Élevé (traçabilité) | `mouvements.ts` L60 |
| STOCK-003 | `onDelete: Cascade` sur Article/Chantier → supprimer l'entité efface tous ses mouvements (historique irrémédiable) | Élevé | schema L61/L70 |
| STOCK-004 | Duplication des règles de calcul : `retour.ts` (départs par chantier), `chantiers.calculerReste`, `depart-matin/page.tsx`, `DynamicDashboardClient` appliquent leurs propres filtres de types → risque de divergence (ex: `Correction` par chantier ignoré par certains calculs) | Moyen | `chantiers.ts` L82-100, `depart-matin/page.tsx` L51-60 |
| STOCK-005 | Type `Correction` sémantiquement ambigu (quantité signée vs _Plus/_Moins positives) — un oubli de prise en compte dans un agrégat externe corromprait les soldes | Moyen | `mouvements.ts` L150, `stockUtils.ts` L41 |
| STOCK-006 | Pas de transaction enveloppant `cloturerChantier` : 4 écritures indépendantes (mouvements retour, update outillage, update chantier) → état intermédiaire possible en cas de panne | Moyen | `chantiers.ts` L101-123 |
| STOCK-007 | `Mouvement.date` librement fixée à la saisie : insertion rétroactive non ordonnée possible ; aucun verrou de période (inventaire clos) | Moyen | `createMouvement` |
| STOCK-008 | Agrégat `groupBy` sur tout l'historique à chaque affichage du catalogue/dashboard → croît linéairement avec le temps (performance) | Moyen | `articles.ts`, `depart-matin/page.tsx` |
| STOCK-009 | `annulerMouvement` lit puis écrit sans verrou : double-clic → double annulation (garde `SyncTag` absent sur ce chemin) | Faible | `mouvements.ts` L71-98 |
| STOCK-010 | `Utilisateur` en texte libre → rapports par utilisateur sujets aux variations de saisie (« Magasinier » vs nom de compte) | Faible | schema L59 |
| STOCK-011 | `quantite Int` seul : le métier câblerie au mètre n'est pas natif (câbles vendus au mètre mais stockés en unités entières) | Informatif | schema |
| STOCK-012 | `Math.floor` sur les quantités de retour (`retour.ts`) : les saisies décimales sont tronquées silencieusement | Faible | `retour.ts` L54 |
| STOCK-013 | Double implémentation du calcul (`calculerStockArticle` + `calculerStocksDepuisAgregats`) — strictement équivalentes aujourd'hui, risque de dérive | Faible | `stockUtils.ts` |
| STOCK-014 | `Correction` inclus dans la somme `Depart`? Non — vérifié : `Correction` n'est **pas** compté dans `stockChantier` même si `chantierId` non nul (les corrections n'affectent jamais un chantier) | Informatif (cohérent avec l'usage) | `stockUtils.ts` L41-43 |
