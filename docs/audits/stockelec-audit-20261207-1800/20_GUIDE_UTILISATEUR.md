# 20 — Guide utilisateur (fonctionnalités réelles vérifiées)

> Guide rédigé d'après le code inspecté — pas d'exécution réelle. Complète le `guide/` intégré à l'app et `GUIDE_UTILISATION_COMPTABILITE.md`.

## Connexion

1. Ouvrir l'URL de l'application (PWA installable : « Ajouter à l'écran d'accueil » sur mobile).
2. `/login` → saisir identifiant + mot de passe.
3. **Gérant** → arrive sur le Tableau de bord `/` ; **Chef d'équipe** → arrive sur `/depart-matin` (toute autre page est refusée par le middleware).

## Rôle : Chef d'équipe (mobile)

`/depart-matin` — une seule page, 3 zones :

- **Départ** : choisir le chantier actif → ajouter des articles (scan code-barres via caméra ou recherche) → quantités → **Valider** → mouvements `Depart` (dépôt −q / chantier +q) en une transaction.
- **Retour** : sur le même chantier, pointer ce qui revient (`Retour` → réintègre le dépôt), ce qui est posé (`Consomme`), ce qui est perdu (`Perte`).
- **Outillage** : emprunter/retourner les machines.

**Hors-ligne** : tout fonctionne sans réseau — les actions partent dans la file locale (bannière « synchronisation » visible), puis sont envoyées automatiquement au retour du réseau. Anti-doublon garanti par l'identifiant d'opération.

**Gestion d'articles** : création/édition basique (sans prix) et ajustement de stock par comptage (`ajusterStockChef` — mouvement `Correction_Plus/_Moins` tracé).

## Rôle : Gérant (bureau)

### Tableau de bord `/`
Valeur du dépôt + valeur sur chantiers + compteurs + top 3 immobilisations + alertes + graphiques (répartition par catégorie, sorties 7 jours, top consommations) + exports Excel du stock.

### Mon Stock `/catalogue`
Recherche multi-critères instantanée (réf, désignation, fournisseur, EAN), filtres, fiche article `/catalogue/[id]`, import Excel massif `/catalogue/import` (mapping auto des colonnes, prévisualisation dry-run, lots de 1000, anti-doublon).

### Chantiers `/chantiers`
Créer/modifier/clôturer un chantier (avec adresse pour la nav GPS sur mobile). **Clôture** : calcule le reste déployé → crée les `Retour` → libère l'outillage → statut `Terminé`. Détail par chantier : matériel encore sur site valorisé.

### Outillage `/outillage`
Registre des machines (référence unique, valeur, statut `Disponible/En Chantier/En Réparation/Perdu`), emprunts/retours avec détenteur, historique des sorties.

### Inventaire `/inventaire` (+ `/inventaire-rapide`)
Compter le stock réel → le système calcule l'écart et crée un mouvement `Correction`/`Correction_Plus`/`Correction_Moins` horodaté.

### Mouvements `/mouvements`
Journal complet de tous les mouvements (type, article, chantier, utilisateur, observation, date) filtrable — suppression possible (⚠️ perte de trace) ou annulation par mouvement inverse (recommandé).

### Réassort `/reassort`
Articles sous leur seuil, **groupés par fournisseur**, quantité suggérée = `seuil × 2 − stock`, arrondie au conditionnement (`quantiteParBoite`) → « Marquer comme commandé » crée les `Achat`.

### Réception Factures `/reception-magique` + `/fournisseurs`
- **Déposer un PDF** → Gemini extrait fournisseur, n°, date, échéance, totaux et **toutes les lignes** → contrôle des prix vs historique → alertes hausse/baisse → demande d'avoir pré-rédigée.
- **Anti-doublon** : une facture (fournisseur + n°) ne peut pas être importée deux fois.
- **Ventilation** : chaque ligne est imputée `STOCK` (→ mouvement `Achat`) ou à un chantier (→ analytique, rentabilité).
- **Avoirs** : cycle `A_RECLAMER → DEMANDE_ENVOYEE → AVOIR_RECU/REFUSE` avec montant récupéré (compteur d'économies).
- **Export comptable Excel** (Pennylane/Sage/EBP) et **bons de livraison PDF**.
- **E-mail** : paramètres IMAP dans « Paramètres E-mail » ; la relève automatique importe les PDF des mails non lus puis les marque lus.

### Rentabilité `/rentabilite`
Coût matière réel par chantier (somme des lignes de facture ventilées), fournisseurs utilisés, dates premier/dernier achat.

### Journal `/journal`
Journal d'audit (créations/modifications/suppressions, 1000 événements) + bouton « Sauvegarder la base (JSON) » (export complet).
⚠️ **Le badge « sauvegarde automatique Actif » est trompeur** — voir BACKUP-002 : faites des exports manuels réguliers.

### Équipe `/equipe`
Créer/supprimer des comptes (rôle `GERANT` ou `CHEF_EQUIPE`), e-mail, réinitialiser un mot de passe.

### Paramètres `/parametres`
Thème clair/sombre/auto, finitions visuelles, contraste élevé, notifications locales (départ validé, outillage, alerte stock).

## Bonnes pratiques d'usage

- Privilégier **l'annulation** à la suppression d'un mouvement (garde la trace).
- Ne pas supprimer un article/chantier qui a des mouvements (perte d'historique).
- Clôturer un chantier seulement après le retour physique du matériel.
- Exporter une sauvegarde JSON régulièrement (le « cron automatique » ne produit pas de fichier).
- Utiliser le scan code-barres pour fiabiliser le rapprochement des références.
