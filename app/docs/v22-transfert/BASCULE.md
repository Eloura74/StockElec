# BASCULE V2.2 — Livraisons → stock, factures → rapprochement

Stratégie de transition de l'ancien système (entrées de stock par factures) vers
le nouveau (stock par bons de livraison, factures = régularisation financière).
Document d'exploitation — aucune action automatique sur les données.

## 1. Principes garantis par le code

- **Stock physique unique** : le moteur `Mouvement` reste la seule source de
  vérité. Un BL validé crée un `Mouvement` type `Achat` avec
  `origine="BON_LIVRAISON"`, `ligneLivraisonId` et `cleIdempotence` (unique).
- **Une facture ne recrée JAMAIS un Achat** pour une quantité déjà réceptionnée :
  `appliquerRapprochements` écrit `RapprochementLivraisonFacture` + prix
  définitifs sur `LigneLivraison`, zéro mouvement de stock.
- **Prix inconnu ≠ gratuit** : `prixStatut` reste `PRIX_INCONNU` tant qu'aucun
  prix fiable n'existe ; `PRIX_PROVISOIRE` = estimation documentée ; `PRIX_FACTURE`
  = définitif. L'historique de chaque prix est conservé (`historiquePrix`).
- **Idempotence persistée** : `cleIdempotence` unique sur `Mouvement`,
  `@@unique(fournisseurCle, numeroCle)` sur `FactureFournisseur` et
  `AvoirFournisseur`, `cleIdempotence` sur `ImputationAvoir` et
  `RetourFournisseur`. Aucun registre mémoire n'est requis.

## 2. Données historiques — traitement automatique à la migration

- Toutes les `FactureFournisseur` existantes reçoivent `statutStock='HISTORIQUE'`
  (défaut de colonne). Effet : elles sont exclues des flux neufs —
  `appliquerRapprochements` refuse `DEJA_COMPTABILISE` et
  `confirmerReceptionFacture` refuse `FACTURE_HISTORIQUE`. Leurs mouvements
  Achat historiques **restent tels quels** : rien n'est recréé, recalculé ou
  supprimé.
- Aucune migration de données : les stocks, articles, chantiers, mouvements et
  utilisateurs sont lus tels quels par le nouveau code (colonnes ajoutées NULL).
- Vérifié sur base jetable : comptes identiques et stocks inchangés avant/après
  `migration-v2.sql`.

## 3. Cas de bascule mi-mois — traitement explicite

Certaines livraisons sont potentiellement déjà reçues physiquement sans que
leurs factures soient arrivées. Règle absolue : **aucun mouvement n'est créé
sur la base d'une hypothèse** — tout cas douteux est signalé au gérant.

| Cas                                                                                                         | Traitement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Livraison déjà comptabilisée** (Achat historique existant, facture ancienne traitée par l'ancien flux) | La facture source a `statutStock='HISTORIQUE'` → elle ne peut plus créer d'Achat ni de rapprochement (refus `FACTURE_HISTORIQUE`/`DEJA_COMPTABILISE`). Pour tracer le BL correspondant : saisir avec `dejaComptabilise=true` + `origine='HISTORIQUE'` → enregistrement documentaire, **zéro mouvement** (TEST 20).                                                                                                                                                                                    |
| **B. Livraison reçue physiquement, NON comptabilisée, facture pas encore arrivée**                          | Saisir le BL normalement après la bascule → la validation crée le stock (utilisable immédiatement). Quand la facture arrive : rapprochement classique + régularisation des prix.                                                                                                                                                                                                                                                                                                                      |
| **C. Facture mensuelle couvrant des BL d'avant ET d'après la bascule**                                      | La facture arrivant après la bascule n'est pas HISTORIQUE. Pour chaque ligne : rapprochement sur les BL saisis (cas B). Les quantités déjà comptabilisées par l'ancien système (cas A) ne doivent PAS être rapprochées sur un BL neuf — saisir ces BL en `dejaComptabilise` puis rapprocher uniquement ce qui correspond à des réceptions nouvelles. Ligne ambiguë = confirmation gérant obligatoire (`CONFIRMATION_REQUISE`, TEST 22). Facturé sans BL = écart signalé, jamais de stock automatique. |
| **D. Facture importée automatiquement par IMAP pendant la transition**                                      | Le flux IMAP historique crée `FactureFournisseur` + lignes avec `statutStock='SANS_STOCK'` : import documentaire seul, **aucun mouvement**. Le gérant confirme ensuite (`confirmerReceptionFacture` → un seul mouvement, TEST 21) ou rapproche sur des BL existants. **Pendant la fenêtre de maintenance (§4), suspendre le cron `fetch-emails`** pour empêcher une facture d'atterrir en pleine migration ; remise en service symétrique.                                                            |
| **E. BL historique (déjà réceptionné et comptabilisé) importé après la bascule**                            | Saisir avec `dejaComptabilise=true` + `origine='HISTORIQUE'` (cas A) → suivi sans mouvement. Si un BL est validé par erreur pour du matériel déjà stocké : `annulerBonLivraison` → mouvement compensatoire, historique conservé (TEST 23), sauf si déjà consommé (`DEJA_CONSOMME` → signalement gérant, jamais de correction silencieuse).                                                                                                                                                            |

## 4. Données qui ne sont PAS migrées automatiquement

- Aucune réimportation d'anciennes factures.
- Aucun recalcul destructif des stocks.
- Aucune création rétroactive de BL (décision gérant, cas 3A/3B).
- Aucune activation de `ENABLE_DOCUMENT_AI` (décision séparée ; la gestion
  BL/factures est entièrement utilisable en manuel sans Gemini).

## 5. Fenêtre de maintenance

Date à choisir et valider avec le gérant — recommandation : **hors heures
d'activité et idéalement en fin de cycle de facturation** (minimise le cas 3C).
Durée estimée 30–60 min :

1. Annoncer aux utilisateurs : pas de réception/validation pendant la fenêtre.
2. Suspendre le cron `fetch-emails` (écritures IMAP) — côté Vercel Cron.
3. Baseline lecture seule : COUNT(\*) + stocks par article
   (SAUVEGARDE-RESTAURATION.md étape 3).
4. Migration additive (§6).
5. Post-contrôles : baseline identique + 20 tables + `statutStock`='HISTORIQUE'.
6. Déploiement de la branche candidate.
7. Validation fonctionnelle puis réactivation des crons.

## 6. Ordre exact de mise en production

1. **Vérification dépôt/commit** : commit validé sur `integration/v2.2-bl-stock`,
   `git status` propre, build local OK.
2. **Sauvegarde complète** : SAUVEGARDE-RESTAURATION.md §2 (pg_dump -Fc +
   SHA-256 + `pg_restore --list`).
3. **Vérification de la restauration** : §5 — restauration réelle en base
   locale isolée + diff baseline nul.
4. **Validation de la migration sur la copie** : §6 —
   `psql -v ON_ERROR_STOP=1 --single-transaction -f migration-v2.sql`,
   baseline identique, 20 tables, tests d'intégration 29/29.
5. **Validation humaine** : GO/NO-GO explicite du gérant.
6. **Fenêtre de maintenance** : §5 — écritures et imports maîtrisés.
7. **Migration réelle** (après autorisation) : pré-contrôles puis même
   commande atomique que sur la copie.
8. **Contrôles d'intégrité** : baseline identique, factures → HISTORIQUE.
9. **Déploiement** : merge `integration/v2.2-bl-stock` → `main` → push →
   Vercel. Aucune migration au build Vercel.
10. **Validation fonctionnelle** : connexion, `/livraisons/nouvelle`, BL réel
    de faible montant, annulation contrôlée, réactivation IMAP.
11. **Activation progressive** : réception BL + rapprochement manuel d'abord ;
    l'analyse IA reste désactivée (`ENABLE_DOCUMENT_AI` absent).

**Règle d'ordre** : migration AVANT déploiement — l'ancien code ignore les
nouvelles colonnes (rollback avant écritures V2 possible), le nouveau code
attend les tables V2.

## 7. Retour arrière différencié

Après bascule, un retour à `9462c60` n'est plus neutre : l'ancien import
facture pourrait recréer un Achat pour du matériel déjà entré via BL.

| Situation                                                                        | Stratégie                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Incident AVANT les premières écritures V2** (aucun BL validé)                  | Redéployer `9462c60` : tables V2 ignorées, inoffensives. Aucune table supprimée ; données V2 réutilisables au prochain essai.                                                                                                                  |
| **Incident APRÈS réceptions BL** (`Mouvement.origine='BON_LIVRAISON'` existants) | Le stock reste correct. Mais bloquer tout import de facture en mode ancien pour les fournisseurs basculés (risque de second Achat) : préférer corriger en V2 ; si retour impératif, régulariser ces factures à la main, documenté cas par cas. |
| **Incident APRÈS rapprochement de factures**                                     | Les prix régularisés vivent dans les tables V2 (ignorées par l'ancien code, non supprimées). Réimporter via l'ancien flux = doublons d'Achat : traiter chaque facture à cheval à la main ou rester en V2 et corriger.                          |

**Jamais** : restaurer une sauvegarde pré-migration par-dessus une base ayant
reçu des écritures V2 sans procédure de récupération dédiée (extraction
préalable des tables V2 + mouvements post-bascule) et autorisation explicite.
Aucune table V2 contenant des données ne sera supprimée pour un retour arrière.

## 8. Sauvegarde restaurable

Voir **SAUVEGARDE-RESTAURATION.md** (procédure complète : pg_dump -Fc,
SHA-256, restauration réelle contrôlée en base locale isolée, baseline
avant/après). Le script `npm run backup` (JSON) reste un complément, pas la
sauvegarde principale.

## 9. Vérifications finales avant GO

- [ ] Sauvegarde `.dump` + SHA-256 + `pg_restore --list` OK
- [ ] Restauration locale `prod_copy` : baseline identique
- [ ] Migration sur copie : atomique, baseline identique, 20 tables, HISTORIQUE
- [ ] Tests d'intégration 29/29 sur copie migrée
- [ ] Date de fenêtre de maintenance validée par le gérant
- [ ] Cron IMAP suspendu + plan de remise en service prêt
- [ ] `JWT_SECRET` présent dans Vercel (obligatoire, jamais de repli)
