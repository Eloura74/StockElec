# 18 — Feuille de route d'amélioration (recommandations, non appliquées)

Priorisation : **P0** = à corriger avant tout autre travail (risque majeur) · **P1** = court terme (2-4 semaines) · **P2** = moyen terme · **P3** = évolution produit.

## P0 — Sécurité immédiate (jours)

| # | Action | Effort | Adresse |
|---|---|---|---|
| P0-1 | Supprimer le fallback JWT en dur ; fail-fast si `JWT_SECRET` absent ; **rotater** le secret en prod | XS | SEC-001 |
| P0-2 | Neutraliser `initAdmin` auto-recréé (seed one-shot ou désactivation) ; **changer le mot de passe `cogolin`** en prod et vérifier qu'aucun compte clair ne persiste | XS | SEC-002/003 |
| P0-3 | Ajouter `exigerSession()` + contrôle de rôle sur **toutes** les actions : `reassort.marquerFournisseurCommeCommande`, `alias.*`, `chantiers.*`, `outillage.*` | S | SEC-008/010/011 |
| P0-4 | Exiger `CRON_SECRET` (refuser si non configuré) sur `/api/cron/*` | XS | SEC-014 |
| P0-5 | Protéger les lectures sensibles : `getFactures`, `getAchatsParChantier`, `getConfigMail` (ne jamais renvoyer `imapPassword` — le masquer côté serveur) | S | SEC-012 |
| P0-6 | Réaliser une **vraie sauvegarde** + corriger le libellé « Actif » du journal (éviter la fausse assurance) | S | BACKUP-002 |

## P1 — Intégrité & fiabilité (2-4 semaines)

| # | Action | Effort | Adresse |
|---|---|---|---|
| P1-1 | Ajouter les index : `Mouvement(articleId)`, `(chantierId)`, `(date)`, `LigneFactureFournisseur(reference)` | XS | PERF-010 |
| P1-2 | Whitelister `Mouvement.type` + contrôle de disponibilité sur `Depart`/`Retour`/`Consomme`/`Perte`/`Correction_Moins` | S | STOCK-001/DB-013 |
| P1-3 | `deleteMouvement` → interdire ou transformer en annulation tracée ; revoir `onDelete: Cascade` (→ `Restrict` + soft-delete) | S | STOCK-002/003, R-07 |
| P1-4 | Transactions sur `cloturerChantier`, `saveFactureAndCheckPrices`, `annulerMouvement` ; unicité `(fournisseur, numeroFacture)` | S | STOCK-006, DB-015 |
| P1-5 | Rate-limit `login`/`requestPasswordReset` ; mdp min 8 car. ; `sameSite`/`secure` explicites sur le cookie | S | SEC-004/005/007 |
| P1-6 | Ne plus exporter `users.password`/`imapPassword` dans les backups (ou chiffrer l'export) ; déplacer `app/backups/` et `.env.prod.bak` hors projet | S | SEC-017/019 |
| P1-7 | `/api/fix-db` → POST ; limite de taille/MIME sur `scan-photo` et `factures/parse` | XS | SEC-015/016 |
| P1-8 | Table `AuditLog` en base + couvrir tous les chemins d'écriture | M | OPS-001 |
| P1-9 | Migrations Prisma versionnées (`prisma migrate`) à la place de `db:push` + retirer l'`ALTER TABLE` runtime | M | ARCH-004, DB-019 |
| P1-10 | Tests vitest : `stockUtils` (tous types + cas limites), `article-matching`, auth des actions | M | R-09 |

## P2 — Qualité & exploitation

| # | Action |
|---|---|
| P2-1 | Unifier l'auth : helper `exiger(role)` partagé ; session révocable (table Session ou durée courte) |
| P2-2 | Validation `zod` partagée des entrées d'actions |
| P2-3 | Découper les 3 composants >50 Ko (`FournisseursClient`, `DynamicDashboardClient`, `DepartMatinClient`) |
| P2-4 | `SyncOperation(opId)` en table au lieu du `LIKE` sur `observation` |
| P2-5 | Matérialiser les soldes (`StockCourant`) ou index/caching des agrégats |
| P2-6 | Observabilité : Sentry ou logger structuré + `/api/health` |
| P2-7 | `restore-db.ts` + **test de restauration** documenté ; export auto hebdo vers stockage objet |
| P2-8 | Retirer `next-pwa`, `dev.db`, `.env.prod.bak` ; réécrire le `README.md` projet ; LICENSE si partage |
| P2-9 | `npm audit` + plan de mise à jour (`xlsx`…) |
| P2-10 | CI GitHub Actions : lint + typecheck + tests sur PR |

## P3 — Évolution produit

- Entité `Fournisseur` (contacts, conditions, délais) + bons de commande avec réception partielle.
- Entités `Emplacement`/`Vehicule` (camion comme zone de stock) + multi-dépôts.
- Quantités `Decimal` + unités de mesure convertibles (m, lot) pour la câblerie.
- État « En commande » distinct du stock (réservation/théorique/disponible).
- Historique des modifications de fiches articles.
- Photos d'articles persistées (stockage objet).
- Affectations User↔Chantier (qui est sur quel chantier).
- API publique / webhooks vers la comptabilité.
- Workflow d'approbation des corrections de stock > X.
- RGPD : registre des traitements Gemini, DPA, anonymisation `Mouvement.utilisateur`.

## Ordre de lecture recommandé

1. Lire `10_AUDIT_SECURITE.md` → appliquer P0-1 à P0-5.
2. `15_SAUVEGARDES_RESTAURATION.md` → P0-6 + P1-6.
3. `07_LOGIQUE_METIER_STOCK.md` → P1-2 à P1-4.
4. Ce document → backlog priorisé.
