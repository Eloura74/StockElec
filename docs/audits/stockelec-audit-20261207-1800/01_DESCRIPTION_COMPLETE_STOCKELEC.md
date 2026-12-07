# 01 — Description complète de StockElec

## Identité du produit

- **Nom affiché** : « StockElec — Pilotage & Gestion des Chantiers » (`src/app/layout.tsx`, titre metadata), aussi appelé « StockPro » dans les e-mails (`lib/mailer.ts`) et le manifeste (« StockElec — CédricElec & LittoralElec », `public/manifest.json`).
- **Projet Git** : `Eloura74/StockElec` (origin `https://github.com/Eloura74/StockElec.git`).
- **Projet Vercel** : `stock-elec` (`.vercel/project.json`).
- **Entreprise cible** : entreprise d'électricité/branding `CédricElec` / « Quentin Électricité » (`lib/branding.ts`, images `/images/cedricelec_*`).
- **Dépôt** : `a:\02-PROJECTS\GestionStockQuentinElec`, application dans le sous-dossier `app/`.

## Problème métier adressé

Une entreprise d'électricité achète du matériel chez des grossistes (Rexel, Sonepar, YESSS…), le stocke dans un dépôt, puis l'embarque le matin dans les camions vers les chantiers. Sans outil : aucune visibilité sur ce qui reste en dépôt, ce qui est immobilisé sur chantier, ce qui a été consommé, ni sur les hausses de prix facturées.

StockElec répond à :

- **« Où est mon matériel ? »** → deux zones : *Dépôt* et *Chantiers* (somme par article).
- **« Qu'est-ce qui a été embarqué/rapporté/consommé ? »** → journal de mouvements horodaté avec utilisateur.
- **« Faut-il recommander ? »** → alertes sous seuil + proposition de commande par fournisseur (arrondie au conditionnement).
- **« Où sont mes machines ? »** → registre d'outillage avec emprunt/retour/réparation/perte.
- **« Le fournisseur a-t-il augmenté ses prix ? »** → historique des prix facturés, alertes hausse/baisse, demande d'avoir pré-rédigée.
- **« Je suis sur chantier sans réseau »** → PWA installable, file d'attente hors-ligne synchronisée à la reconnexion.

## Utilisateurs et rôles (CONFIRMÉ)

| Rôle | Connexion | Accès |
|---|---|---|
| `GERANT` | Login/mot de passe → redirect `/` | Toutes les pages : dashboard, catalogue, chantiers, outillage, inventaire, départ-matin, réception factures, mouvements, réassort, fournisseurs, rentabilité, journal, guide, équipe, paramètres |
| `CHEF_EQUIPE` | Login/mot de passe → redirect `/depart-matin` | Uniquement `/depart-matin` (le middleware redirige toute autre route protégée vers `/depart-matin`, `src/middleware.ts` L59-61) |

Pages publiques : `/login`, `/mot-de-passe-oublie`, `/reset-password` (`middleware.ts` L42).

## Processus métier implémentés (vérifiés dans le code)

1. **Réception fournisseur** : 3 canaux — import PDF de facture analysé par Gemini (`/reception-magique` + `/api/factures/parse`), relève automatique IMAP des pièces jointes PDF (cron `fetch-emails` + `ConfigMail`), saisie/import Excel de catalogue (`/catalogue/import`).
2. **Mise en stock** : chaque ligne de facture imputée `STOCK` crée un mouvement `Achat` ; création manuelle d'article + `Correction_Plus`/`Correction_Moins` pour ajustements.
3. **Départ chantier** (`/depart-matin`, mobile) : panier multi-articles → transaction créant des `Depart` rattachés au chantier + emprunts d'outillage. Utilisable hors-ligne.
4. **Retour/conso/perte** : `Retour` (réintègre le dépôt), `Consomme` (posé sur site), `Perte`.
5. **Clôture de chantier** : retours automatiques des restes + libération de l'outillage + statut `Terminé` (`cloturerChantier`).
6. **Inventaire** : saisie du stock compté → mouvement `Correction` traçable.
7. **Réassort** : articles sous seuil → proposition de commande groupée par fournisseur → `marquerFournisseurCommeCommande` crée des `Achat`.
8. **Pilotage** : dashboard valorisation dépôt/chantiers, alertes, top immobilisations, graphiques 7 jours ; rentabilité par chantier (coût matière depuis les lignes de facture) ; export Excel comptable et bons de livraison PDF.

## Journée type reconstituée (sur la base des écrans réels)

- **06:45 — Chef d'équipe (smartphone)** : ouvre la PWA `/depart-matin`, sélectionne son chantier, scanne les codes-barres des articles pris au dépôt (ou recherche), valide → mouvements `Depart`. Emprunte le perforateur → outillage `En Chantier`. En zone blanche : tout part en file hors-ligne et se synchronise au retour du réseau.
- **08:00 — Gérant (bureau)** : dashboard : valeur du dépôt, valeur sur chantiers, alertes stock minimum, top immobilisations, sorties des 7 derniers jours.
- **10:00 — Livraison** : le fournisseur envoie la facture PDF par e-mail → la relève IMAP l'importe automatiquement ; ou le gérant dépose le PDF dans « Réception Factures ». L'IA extrait les lignes, le système crée les `Achat` en stock et détecte les hausses de prix.
- **17:30 — Retour chantier** : le chef pointe ce qui revient (`Retour`), ce qui est posé (`Consomme`), ce qui est perdu (`Perte`).
- **Fin de mois** : export comptable Excel (lignes ventilées par chantier), suivi des avoirs, export de sauvegarde JSON depuis le journal.

## Limites fonctionnelles actuelles (constatées)

- Quantités **entières uniquement** (`quantite Int`) : pas de gestion native du mètre/décimal pour les câbles (compensé en surface par le prix au mètre, non par le stock).
- Pas de notion de **réservation** : les sorties ne vérifient pas le stock disponible.
- Pas de multi-dépôts : un seul dépôt logique + chantiers (les « camions » ne sont pas des emplacements stockés).
- Pas de gestion fournisseur en tant qu'entité (le fournisseur est un simple champ texte de l'article/de la facture).
- Pas de photos d'articles en base (la photo sert uniquement à la reconnaissance IA, non stockée).
- Pas d'historique des modifications de fiche article (seuls les mouvements sont tracés + journal d'audit fichier).
- Pas de notifications push serveur : les « web notifications » sont locales au navigateur, déclenchées par l'utilisateur courant.
