# 02 — Cartographie fonctionnelle exhaustive

Légende des statuts : **OK** = implémentée et vérifiée statiquement · **PARTIEL** = implémentée avec limites/anomalies · **NON-VÉRIF.** = implémentée mais non testée à l'exécution · **ABSENT** = absente du périmètre inspecté.

> Aucune exécution n'a été faite (pas de connexion, pas d'environnement jetable) : « OK » signifie « code complet et cohérent constaté », pas « testée en runtime ».

## A. Catalogue de matériel

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-001 | Catalogue articles (référence unique, désignation, catégorie, unité, marque, fournisseur, réf. fournisseur, code-barres, emplacement, prix, stock mini, conditionnement, retour attendu) | OK | `prisma/schema.prisma` Article L13-36 |
| FUNC-002 | Recherche multi-critères côté serveur (référence, désignation, réf. fournisseur, marque, emplacement, code-barres) limitée à 40 résultats | OK | `actions/articles.ts` `rechercherArticlesCatalogue` L81 |
| FUNC-003 | Lookup instantané par code-barres / référence exacte | OK | `actions/articles.ts` `trouverArticleParCodeBarre` L129 |
| FUNC-004 | Création/édition d'article avec anti-doublon multi-clés (réf exacte, normalisée, EAN, réf fournisseur, alias) | OK | `lib/article-matching.ts`, `actions/articles.ts` L211 |
| FUNC-005 | Création/édition par chef d'équipe (liste blanche de champs : prix exclu, suppression exclue) | OK | `actions/chef-articles.ts` L103-299 |
| FUNC-006 | Import Excel d'articles avec prévisualisation, détection d'en-têtes, mapping par synonymes, dédoublonnage, mode dry-run, lots de 1000, transaction globale | OK | `lib/import-articles.ts`, `lib/import-articles-db.ts`, `catalogue/import/ImportArticlesClient.tsx` |
| FUNC-007 | Suppression d'article | PARTIEL | `deleteArticle` existe mais **cascade supprime tout l'historique des mouvements** (schema L61 `onDelete: Cascade`) |
| FUNC-008 | Photographie d'article | PARTIEL | Photos utilisées pour la reconnaissance IA (`/api/scan-photo`), non stockées en base |
| FUNC-009 | Documentation technique par article | ABSENT | — |
| FUNC-010 | Variantes d'article | ABSENT | — |

## B. Stocks & mouvements

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-020 | Stock calculé par agrégation des mouvements (source de vérité unique) | OK | `lib/stockUtils.ts` `calculerStocksDepuisAgregats` L119 |
| FUNC-021 | Types de mouvements : `Achat`, `Depart`, `Retour`, `Consomme`, `Perte`, `Correction`, `Correction_Plus`, `Correction_Moins` | OK | `stockUtils.ts` L33-59, `schema.prisma` L55 commentaire |
| FUNC-022 | Historique des mouvements avec utilisateur, observation, filtre par date (200 par défaut / 2000 filtré) | OK | `actions/mouvements.ts` `getMouvements`, `mouvements/MouvementsViewClient.tsx` |
| FUNC-023 | Entrée rapide de stock (Achat) | OK | `entrerStock`, `entrerStockRapide`, `ajusterStockDirect` |
| FUNC-024 | Correction d'inventaire par écart ou par cible | OK | `actions/mouvements.ts` `corrigerStock`, `actions/inventaire.ts`, `ajusterStockChef` |
| FUNC-025 | Annulation de mouvement = mouvement inverse tracé (pas de delete) | OK | `annulerMouvement` L71-98 |
| FUNC-026 | Suppression directe de mouvement | PARTIEL | `deleteMouvement` L60 — casse la traçabilité (constat STOCK) |
| FUNC-027 | Seuil d'alerte + liste d'alertes | OK | `enAlerte` `stockUtils.ts` L74, dashboard `page.tsx` |
| FUNC-028 | Proposition de réapprovisionnement par fournisseur, arrondie au conditionnement (min × 2), marquage « commandé » = création d'`Achat` | OK | `reassort/page.tsx` L86-92, `actions/reassort.ts` |
| FUNC-029 | Stock réservé / stock en commande | ABSENT | — |
| FUNC-030 | Valorisation financière du stock (dépôt + chantiers) | OK | `page.tsx` L38-46 |
| FUNC-031 | Quantités décimales / unités de mesure convertibles | ABSENT | `quantite Int` ; câbles gérés en prix au mètre uniquement côté factures |
| FUNC-032 | Vérification de disponibilité avant sortie | ABSENT | Aucun contrôle de stock suffisant dans `validerDepartMatin`/`createMouvement` |
| FUNC-033 | Transfert dépôt↔dépôt | ABSENT | Un seul dépôt logique |

## C. Emplacements & chantiers

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-040 | Emplacement de rangement (champ texte `emplacement` ex: A1, C7) | OK | schema L26 |
| FUNC-041 | Chantiers : création, renommage, adresse postale, statut Actif/Terminé | OK | `actions/chantiers.ts`, schema L38-50 |
| FUNC-042 | Navigation GPS vers le chantier (boutons Maps/Waze) | OK | `components/GpsNavigationButtons.tsx`, `lib/chantier-adresse.ts` |
| FUNC-043 | Matériel restant déployé par chantier (Depart − Retour − Consommé − Perte) | OK | `calculerResteSurChantier`, `depart-matin/page.tsx` L50-68 |
| FUNC-044 | Clôture avec rapatriement automatique + libération outillage | PARTIEL | `cloturerChantier` — **non transactionnel** (4 écritures séparées) |
| FUNC-045 | Véhicules/camions comme emplacement de stock | PARTIEL | Le « départ camion » = mouvement `Depart` vers un chantier ; pas d'entité véhicule |
| FUNC-046 | Multi-dépôts | ABSENT | — |

## D. Outillage

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-050 | Registre outillage (nom, marque, référence/n° série unique, date achat, valeur) | OK | schema `Outillage` L69-86 |
| FUNC-051 | Cycle Emprunt/Retour/Réparation/Perte + statut courant + détenteur + chantier | OK | `actions/outillage.ts` `emprunterOutillage` (transaction) |
| FUNC-052 | Historique des mouvements d'outillage + jours de sortie | OK | `getOutillages` L19-33, `OutillageHistorique.tsx` |
| FUNC-053 | Retour rapide en 1 clic | OK | `retournerOutillageRapide` |
| FUNC-054 | Planification/maintenance préventive | ABSENT | — |

## E. Fournisseurs & achats

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-060 | Import facture PDF/image via Gemini (schéma JSON strict, multi-modèles de repli) | OK | `api/factures/parse`, `lib/gemini-factures.ts` |
| FUNC-061 | Relève automatique IMAP des pièces jointes PDF non lues → import facture | OK | `actions/config-mail.ts` `syncMailboxNow`, `api/cron/fetch-emails` |
| FUNC-062 | Anti-doublon facture (fournisseur + numéro, insensible casse) | OK | `factures.ts` L43-56 |
| FUNC-063 | Historique des prix par référence + alerte hausse/baisse + ventilation chantier | OK | `factures.ts` L158-211 |
| FUNC-064 | Cycle de vie des avoirs (`A_RECLAMER`→`DEMANDE_ENVOYEE`→`AVOIR_RECU`/`REFUSE`) + e-mail de réclamation pré-rédigé | OK | schema L147-149, `FournisseursClient.tsx`, `updateStatutAvoir` |
| FUNC-065 | Export comptable Excel (lignes ventilées par chantier, écarts de prix) | OK | `ExportExcelComptableButton.tsx`, guide comptable |
| FUNC-066 | Alias référence fournisseur ↔ référence interne | OK | table `ReferenceAlias`, `actions/alias.ts`, `article-matching.ts` |
| FUNC-067 | Commandes fournisseurs (bons de commande avec suivi de réception partielle) | PARTIEL | « Réassort » génère la proposition + marque `Achat` immédiat ; pas de statut commande/réception séparé |
| FUNC-068 | Fiches fournisseurs (entité dédiée : contacts, conditions, délais) | ABSENT | Fournisseur = champ texte |
| FUNC-069 | Reconnaissance photo de matériel par IA (comptage visuel) | OK | `api/scan-photo`, `lib/gemini-photo.ts`, `PhotoScannerModal.tsx` |

## F. Hors-ligne & mobilité (PWA)

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-070 | PWA installable (manifeste, icônes, service worker `@ducanh2912/next-pwa`, désactivé en dev) | OK | `next.config.ts`, `manifest.json`, `PwaRegister.tsx` |
| FUNC-071 | File d'attente hors-ligne IndexedDB (outbox) : départs, retours, créations/éditions articles, ajustements, outillage | OK | `lib/offline-sync.ts` (490 lignes), `OfflineSyncBanner.tsx` |
| FUNC-072 | Synchronisation idempotente côté serveur (tag `[SYNC:id]` anti-doublon, ordre chronologique, mapping tempId→id) | OK | `api/sync/route.ts` L65-82, L44, L152 |
| FUNC-073 | État optimiste local (stock affiché tient compte des ops en attente) | OK | `appliquerOperationsOptimistes` L345 |
| FUNC-074 | Scan code-barres caméra (html5-qrcode) | OK | `BarcodeScanner.tsx`, `CameraScanner.tsx`, `ScannerInput.tsx` |
| FUNC-075 | Notifications locales (départ validé, outillage, alerte stock) | OK | `lib/web-notifications.ts`, `NotificationSettingsCard.tsx` |
| FUNC-076 | Background sync navigateur | PARTIEL | `reg.sync.register("stockelec-sync-outbox")` L243 — support navigateur limité (Chrome Android) |

## G. Pilotage & administration

| ID | Fonctionnalité | Statut | Preuve |
|---|---|---|---|
| FUNC-080 | Dashboard : compteurs, valorisations, alertes, top immobilisations, graphiques (catégories, sorties 7j, top conso) | OK | `page.tsx`, `DynamicDashboardClient.tsx`, `DashboardCharts.tsx` |
| FUNC-081 | Rentabilité matière par chantier (depuis lignes de facture, garde-fou tarifs /100 et /1000) | OK | `actions/rentabilite.ts` |
| FUNC-082 | Gestion d'équipe : création/suppression utilisateurs, rôles, email, reset de mot de passe admin | OK | `actions/auth.ts`, `equipe/EquipeClient.tsx` |
| FUNC-083 | Réinitialisation de mot de passe self-service par e-mail (JWT 1h) | OK | `requestPasswordReset`, `resetPasswordWithToken`, `lib/mailer.ts` |
| FUNC-084 | Journal d'audit fichier (création/modif/suppression, 1000 entrées) | PARTIEL | `lib/audit.ts` — fichier `data/audit.json`, **non couvert par tous les chemins d'écriture**, non persistant garanti sur Vercel |
| FUNC-085 | Export de sauvegarde JSON complet (rôle gérant) | OK | `api/backup/export`, `scripts/backup-db.ts` |
| FUNC-086 | Bon de livraison PDF | OK | `lib/generateBonLivraisonPdf.ts`, `ExportBonLivraisonButton.tsx`, `BonLivraisonModal.tsx` |
| FUNC-087 | Paramètres : thèmes, finitions, contraste, notifications | OK | `parametres/`, `CyberThemeProvider.tsx` |
| FUNC-088 | Guide utilisateur intégré | OK | `guide/` |
| FUNC-089 | Palette de commandes (Ctrl+K) | OK | `CommandPalette.tsx` |
| FUNC-090 | Assistant vocal | PARTIEL | `VoiceAssistantButton.tsx` présent — fonctionnement exact non tracé en profondeur |

## Fonctionnalités de la grille d'investigation absentes

- Gestion des quantités réservées / théoriques séparées (pas de réservation).
- Bons de commande fournisseurs formalisés avec suivi de livraison partielle.
- Multi-dépôts / multi-entrepôts / multi-entreprises.
- QR codes dédiés (les QR renvoient au code-barres EAN, pas de QR métier propre).
- Numéros de lot / DLUO / traçabilité de série des articles consommables.
- Workflow d'approbation des mouvements.
- Paiement/facturation client (hors périmètre produit).
- API publique / webhooks / intégrations tierces autres que Gemini + IMAP/SMTP.
