# 06 — Dictionnaire de données

Source unique : `app/prisma/schema.prisma` (175 lignes). Identifiants : `cuid()` partout. Timestamps `createdAt/updatedAt` sauf mention contraire.

## Table `Article` — référentiel matériel

| Champ | Type | Null | Défaut | Description métier |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | Identifiant interne |
| reference | String UNIQUE | NON | — | Référence interne canonique (clé métier) |
| designation | String | NON | — | Libellé produit affiché partout |
| categorie | String? | OUI | "À classer" (applicatif) | Famille de produit |
| unite | String? | OUI | "u" (applicatif) | Unité de mesure (u, m, lot…) |
| quantiteParBoite | Int | NON | 1 | Conditionnement (multiple de commande) |
| stockMinimum | Int | NON | 0 | Seuil d'alerte de réassort |
| prixUnitaire | Float? | OUI | — | Dernier prix d'achat HT |
| codeBarre | String UNIQUE? | OUI | — | EAN/GTIN scannable |
| referenceFournisseur | String? | OUI | — | Référence chez le grossiste |
| fournisseur | String? | OUI | — | Nom du fournisseur (texte libre) |
| marque | String? | OUI | — | Fabricant (Hager, Legrand…) |
| emplacement | String? | OUI | — | Rangée/casier au dépôt |
| retourAttendu | Boolean | NON | false | Matériel consommable vs récupérable |
| stockInitial | Int | NON | 0 | Stock de départ (à l'import initial) |
| createdAt/updatedAt | DateTime | NON | auto | Horodatage |

## Table `Chantier` — projets de chantier

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| nom | String UNIQUE | NON | — | Nom du chantier (ex: « SCI PELICAN ») |
| statut | String | NON | "Actif" | `Actif` / `Terminé` (défini au code, pas de CHECK) |
| adresse | String? | OUI | — | Adresse postale (colonne garantie par ALTER TABLE runtime, `lib/chantier-adresse.ts`) |
| createdAt/updatedAt | DateTime | NON | auto | — |

## Table `Mouvement` — **source de vérité des stocks** (event sourcing)

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| date | DateTime | NON | now() | Date métier du mouvement (modifiable à la saisie) |
| type | String | NON | — | `Achat` `Depart` `Retour` `Consomme` `Perte` `Correction` `Correction_Plus` `Correction_Moins` |
| quantite | Int | NON | — | Qté **positive** (le signe est porté par `type`) ; `Correction` peut être signée (constat STOCK) |
| utilisateur | String? | OUI | — | Nom de l'acteur (texte libre, pas de FK) |
| observation | String? | OUI | — | Commentaire ; transporte aussi `[SYNC:id]` et `(#FACTURE:id)` |
| articleId | String FK | NON | — | → Article, `onDelete: Cascade` |
| chantierId | String? FK | OUI | — | → Chantier, `onDelete: Cascade` (null = dépôt) |
| createdAt | DateTime | NON | auto | Horodatage d'insertion |

## Table `Outillage` — machines/outils

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| nom | String | NON | — | Désignation (ex: « Perforateur SDS+ ») |
| marque | String? | OUI | — | Fabricant |
| reference | String UNIQUE | NON | — | Référence/n° de série |
| dateAchat | DateTime? | OUI | — | Date d'acquisition |
| valeur | Float? | OUI | — | Prix d'achat |
| statut | String | NON | "Disponible" | `Disponible` `En Chantier` `En Réparation` `Perdu` |
| chantierId | String? FK | OUI | — | Chantier d'affectation courant |
| utilisateur | String? | OUI | — | Détenteur courant (texte libre) |
| createdAt/updatedAt | DateTime | NON | auto | — |

## Table `MouvementOutillage` — historique outillage

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| outillageId | String FK | NON | — | → Outillage, `onDelete: Cascade` |
| type | String | NON | — | `Emprunt` `Retour` `Réparation` `Perte` |
| chantierId | String? FK | OUI | — | Chantier concerné |
| utilisateur | String | NON | — | Détenteur/obligatoire |
| date | DateTime | NON | now() | Date du mouvement |
| observation | String? | OUI | — | Commentaire + balise `[SYNC:id]` |

## Table `User` — comptes

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| username | String UNIQUE | NON | — | Identifiant de connexion |
| password | String | NON | — | Hash bcrypt (legacy : compatibilité clair migrée — constat SEC) |
| email | String? | OUI | — | E-mail (reset mot de passe) |
| role | String | NON | "CHEF_EQUIPE" | `GERANT` / `CHEF_EQUIPE` (pas de CHECK) |
| createdAt | DateTime | NON | auto | — |

## Table `FactureFournisseur` — en-têtes de factures

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| entreprise | String | NON | "CedricElec" | Entité facturée |
| fournisseur | String | NON | — | Grossiste (Rexel, Sonepar…) |
| numeroFacture | String? | OUI | — | N° facture |
| dateFacture | DateTime | NON | — | Date d'émission extraite par IA |
| totalHT/TVA/TTC | Float? | OUI | — | Totaux financiers |
| dateEcheance | DateTime? | OUI | — | Échéance de règlement |
| modePaiement | String? | OUI | — | LCR, virement… |
| createdAt/updatedAt | DateTime | NON | auto | — |

## Table `LigneFactureFournisseur` — lignes + contrôle prix

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| factureId | String FK | NON | — | → FactureFournisseur, `onDelete: Cascade` |
| reference | String | NON | — | Réf. canonique résolue (ou saisie brute) |
| designation | String | NON | — | Libellé |
| quantite | Int | NON | — | Qté facturée |
| prixUnitaire | Float | NON | — | PU net HT réel |
| prixUnitairePrecedent | Float? | OUI | — | Dernier prix connu avant cette facture |
| fournisseurPrecedent | String? | OUI | — | Fournisseur du dernier prix |
| dateFacturePrecedente | DateTime? | OUI | — | Date du dernier prix |
| numeroFacturePrecedente | String? | OUI | — | N° de la facture du dernier prix (ou `CATALOGUE`) |
| alerteHausse | Boolean | NON | false | Prix en hausse vs historique |
| alerteBaisse | Boolean | NON | false | Prix en baisse |
| chantier | String? | OUI | "STOCK" | Imputation analytique par ligne |
| statutAvoir | String? | OUI | "A_RECLAMER" | Cycle : `A_RECLAMER` `DEMANDE_ENVOYEE` `AVOIR_RECU` `REFUSE` |
| numeroAvoir | String? | OUI | — | N° d'avoir fournisseur |
| montantAvoir | Float? | OUI | — | Montant récupéré |
| createdAt | DateTime | NON | auto | — |

## Table `ReferenceAlias` — dictionnaire d'équivalences

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String (cuid) | NON | auto | — |
| fournisseur | String | NON | — | Grossiste émettant l'alias |
| aliasFournisseur | String | NON | — | Référence telle qu'elle apparaît sur les factures |
| referenceCanonique | String | NON | — | `Article.reference` correspondante |
| createdAt | DateTime | NON | auto | — |

## Table `ConfigMail` — paramètres IMAP (singleton `id="default"`)

| Champ | Type | Null | Défaut | Description |
|---|---|---|---|---|
| id | String | NON | "default" | Singleton |
| imapHost | String | NON | "imap.gmail.com" | Serveur IMAP |
| imapPort | Int | NON | 993 | Port |
| imapUser | String | NON | "" | Compte |
| imapPassword | String | NON | "" | **Mot de passe EN CLAIR** — constat SEC-014 |
| tls | Boolean | NON | true | TLS activé |
| nomBoite | String? | OUI | — | Libellé d'affichage |
| derniereSynchro | DateTime? | OUI | — | Dernière relève réussie |
| updatedAt | DateTime | NON | auto | — |

## Entités **absentes** (opportunités d'évolution)

- `Depot` / `Emplacement` : le dépôt est implicite (`chantierId IS NULL`).
- `Vehicule` / `Camion` : les camions ne sont pas modélisés.
- `Fournisseur` : champ texte libre, pas d'entité (contacts, conditions, délais).
- `CommandeFournisseur` / `LigneCommande` : le réassort crée directement des `Achat`.
- `BonDeLivraison` : le BL est généré en PDF, non persisté.
- `Categorie` : champ texte libre.
- `Utilisateur-Chantier` (affectations) : pas de table de jointure.
- `Photo` / `PieceJointe` : aucune persistance des images.
- `Session` / `RefreshToken` : sessions JWT stateless uniquement.
