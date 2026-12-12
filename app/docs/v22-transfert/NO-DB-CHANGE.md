# Branche `integration/v2.2-no-db-change` — Transfert sans aucune modification DB

## Principe

Branche créée depuis `dba9f43` (main). **Schéma Prisma strictement identique**
(empreinte SHA-256 `AAE27E42B7317499DC4B815DD2AFFE45D00629FEF5F586F9FF082C485D6B1EDC`).
Aucune table, colonne, contrainte ou index ajoutés. Aucune écriture automatique
au build, au démarrage ou lors d'une analyse documentaire.

La branche `integration/v2.2-production` (candidat avec migration additive) est
conservée séparément — rien n'a été fusionné.

## Transféré (compatible schéma original)

- **Moteur documentaire** `src/lib/documents/` : classification (BL, facture,
  avoir, retour, inconnu), extraction validée (`validerExtraction`), qualité
  image/PDF et contrôles déterministes (`controle.ts` : flou, contraste,
  résolution, champs manquants, quantités, prix, arithmétique, références
  proches, incertitudes bloquantes, correspondances catalogue).
- **Route** `POST /api/documents/analyser` : **aucune persistance** — le fichier
  est analysé en mémoire puis rejeté ; seules lectures = `Article` +
  `ReferenceAlias` (schéma original). Gérant uniquement, 4 Mio max,
  PDF/JPEG/PNG/WebP.
- **Page** `/analyse-doc` : prévisualisation complète (type, fournisseur,
  numéros, dates, motif, HT/TVA/TTC, lignes, correspondances catalogue,
  fiabilité, incertitudes). Rien n'est enregistré.
- **Réception Magique** : accepte BL PDF/photo → lignes pré-remplies
  **éditables** (désignation, quantité) → **entrée en stock BLOQUÉE côté
  serveur** pour ce parcours. Double frontière : flag `sourceDocument` ET
  empreintes des lignes extraites (`lib/document-receipt-guard.ts`, registre
  mémoire TTL 12 h — indépendant du client, aucune écriture DB). Le parcours
  Excel/CSV historique est inchangé (gérant, transaction, `Mouvement` "Achat").
  Limite : registre mémoire de process (non partagé entre instances, reset au
  redémarrage).
- **Reconnaissance des avoirs** : extraction du type AVOIR, numéro, facture
  d'origine, motif, montants signés — prévisualisation seule ; la saisie reste
  sur le workflow existant (`updateStatutAvoir`).
- **Sécurité compatibles** : `lib/authz.ts` (session + rôle relu en base),
  `decryptSession` (jetons reset rejetés comme session), middleware durci
  (API→401, Server Action sans session→401, liste blanche statique),
  comparaison bcrypt factice pour utilisateur inconnu, en-têtes de sécurité.
- **Refactor IMAP** `lib/mail-sync.ts` : la route cron appelle la lib
  directement (plus de contournement d'auth via `isCron`) ; comportement réel
  IMAP/SMTP inchangé, `CRON_SECRET` conditionnel conservé (pas de fail-closed
  tant que la variable Vercel n'est pas confirmée).
- **UI login** : bouton contrasté `blue-700`, `min-h-11` (tactile), focus
  visible, `aria-busy`, carte `relative z-10` cliquable ; purge cache session
  locale au montage (`purgeLocalSessionData`, IndexedDB `stockelec-offline-v1`
  conservé).

## NON transféré (requiert migration ou action externe)

- Tables V2 (`BonLivraison`, `AvoirFournisseur`, `DocumentFournisseur`, …),
  `stockage.ts`, rapprochement persisté, `login-throttle` (DDL runtime
  `LoginAttempt` refusé), routes/pages `/livraisons` `/avoirs` `/rapprochement`,
  `modeStock:"AUCUN"` sur import factures (bascule métier distincte),
  fail-closed `CRON_SECRET` (bloquerait les tâches si la variable n'est pas
  posée — mission config Vercel séparée).

## Limites assumées

- **Double comptabilisation BL↔facture** : sans table de rapprochement, une
  réception BL validée puis une facture importée pour les mêmes lignes crée
  deux entrées de stock — limitation inhérente au schéma original ; le
  rapprochement fiable reste sur la branche candidate V2.2.
- **Avoirs** : reconnaissance et prévisualisation uniquement ; la gestion
  complète (imputations, avoirs liés) nécessite les tables V2.
- Moteur IA : **désactivé par défaut** — exige `ENABLE_DOCUMENT_AI=true`
  (et `GEMINI_API_KEY` existante). Sans activation : mode MANUEL, aucun
  appel réseau. Test réel en attente d'une clé de test dédiée validée.

## Durcissements sécurité appliqués

- **`initAdmin` supprimé** : plus de création automatique de compte ni
  d'identifiants codés en dur. **PRÉREQUIS DÉPLOIEMENT : vérifier que le
  compte gérant de production existe réellement en base** — sinon aucun
  recours automatique ne le recrée (connexion impossible).
- **`JWT_SECRET` obligatoire** : plus aucun repli codé en dur ; erreur
  explicite si absent. Rotation : poser d'abord la valeur historique
  (sessions conservées), puis une nouvelle valeur (invalide toutes les
  sessions → reconnexion de tous les utilisateurs).
- **CRON_SECRET** : toujours conditionnel — vérifier sa présence dans
  Vercel (projet > Settings > Environment Variables, noms seulement),
  puis durcir `lib/cron-guard` en fail-closed si le secret est posé.

## Validation (base jetable `stockelec_nodb_*`, données synthétiques)

`tsc` 0 erreur, 37/37 tests unitaires, `next build` OK, smoke HTTP : 23 pages/
API contrôlées, auth gérant/chef vérifiée, analyse documentaire = 0 écriture
(comptes de lignes inchangés), diff `pg_dump -s` avant/après **vide**
(4 lignes d'artefact `\restrict` pg_dump ignorées). Playwright Chromium :
16/16 — login gérant/chef/KO, logout, persistance, protection, bouton, mobile.
Garde-fou empreintes : 6/6 unitaires + `blocked:true` en action réelle.
