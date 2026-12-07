# 22 — Rapport d'audit intégral StockElec

**Périmètre** : `a:\02-PROJECTS\GestionStockQuentinElec` (app Next.js dans `app/`).
**Méthode** : audit non destructif, analyse statique du code + configuration + documentation ; aucune exécution en production, aucun test actif, aucune modification hors ce dossier.
**Commit de référence** : `9ed4dcb` (main, 18/11/2026).

## 1. Résumé

StockElec est une **PWA de gestion de stock** pour une entreprise d'électricité : catalogue 78k réf., dépôt + chantiers, mouvements événementiels, outillage, import de factures par IA (Gemini) et relève IMAP, réassort, rentabilité par chantier, mode hors-ligne complet. L'application est **fonctionnelle, cohérente métier et réellement avancée** sur deux plans : le moteur anti-doublon et l'offline-first.

Elle est en revanche **fragile sur la sécurité** (actions serveur non protégées, secret JWT en dur, admin auto-recréé), sur la **sauvegarde réelle** (le cron « hebdomadaire » ne persiste rien alors que l'UI l'affiche « Actif ») et sur la **fiabilité** (zéro test, plusieurs opérations non transactionnelles, cascades destructrices).

## 2. État par domaine

| Domaine | Note /5 | Synthèse |
|---|---|---|
| Produit / métier | ⭐⭐⭐⭐ | Couvre le cycle complet achat→stock→chantier→facture, différenciateurs réels (offline, IA, anti-doublon) |
| Architecture | ⭐⭐⭐⭐ | Monolithe Next propre, séparation lib/actions/api, event sourcing adapté |
| Données | ⭐⭐ | PostgreSQL + Prisma OK, mais pas de migrations, pas d'index métier, cascades destructrices, champs sensibles |
| Logique stocks | ⭐⭐⭐ | Règles claires et centralisées, mais doublons de calcul, pas de contrôle de dispo, suppressions d'événements |
| Backend/API | ⭐⭐⭐ | Server Actions + routes REST cohérentes ; **autorisation hétérogène**, GET mutatif, cron ouvert |
| Frontend/UX | ⭐⭐⭐⭐ | PWA soignée, thèmes, mobile terrain, guide intégré ; gros composants monolithiques |
| Sécurité | ⭐⭐ | bcrypt/JWT présents mais **fallback secret, admin backdoor, actions non protégées, IMAP en clair** |
| Infrastructure | ⭐⭐⭐ | Vercel + workflow dev/preview/prod documenté + garde scripts ; pas de CI, monitoring absent, audit fichier éphémère |
| Performance | ⭐⭐⭐ | Agrégats SQL, Promise.all, limites ; mais aucun index, tout l'historique recalculé, pas de cache |
| Qualité code | ⭐⭐⭐ | Lisible, commenté, typé ; dette = fichiers géants, auth dupliquée, `any` fréquents |
| Tests | ⭐ | **0 test automatisé**, pas de CI |
| Sauvegardes | ⭐⭐ | Export JSON complet possible mais manuel ; **« auto » factice**, pas de restore |
| Dépendances | ⭐⭐⭐ | Versions récentes, lockfile, licences saines ; `next-pwa` mort, `xlsx` à surveiller, pas d'audit CVE |
| Conformité | ⭐⭐ | Peu de données personnelles mais envoi de factures/photos à Gemini non documenté, secrets dans les exports |
| Documentation | ⭐⭐⭐⭐ | WORKFLOW_DEV + guides métier + guide intégré ; README générique à refaire |

**Score global : ~2,7/5** — produit riche et déployé, socle à consolider avant extension.

## 3. Top risques (détail : `17_ANALYSE_RISQUES.md`)

1. **R-01** — Actions serveur sans session (écritures non authentifiées) — **16/16**.
2. **R-02/03/04** — Secret JWT en dur + admin backdoor + cron public — 12/16.
3. **R-05** — Fausse sauvegarde « automatique » + dernier export ~1 mois — 12/16.
4. **R-06/08/09/10** — IMAP en clair, sorties sans contrôle, 0 test, brute force — 9/16.

## 4. Ce qui est solide (à préserver)

- **Anti-doublon multi-clés** (`article-matching.ts`) : alias fournisseur + normalisation accents/tirets — rare et bien fait.
- **Offline-first** : outbox IndexedDB, idempotence `[SYNC:id]`, état optimiste, tri chronologique — conception soignée.
- **Event sourcing du stock** : source de vérité unique + annulation par mouvement inverse.
- **Transactions** aux endroits critiques (imports, départs, retours, outillage) — même si pas partout.
- **Workflow de release** documenté avec séparation prod/test et garde anti-destruction.
- **Garde-fous appliqués** : `CONFIRM_REMOTE_DB`, fallback URL build factice, dry-run d'import fidèle, écrasement jamais permis par une cellule vide.

## 5. Priorités d'action (détail : `18_ROADMAP_AMELIORATIONS.md`)

- **P0** : contrôles de session systématiques, retirer secret JWT + admin auto, exiger `CRON_SECRET`, masquer `imapPassword`, vraie sauvegarde.
- **P1** : index DB, whitelist types + dispo, interdire deleteMouvement, transactions, rate-limit login, migrations Prisma, tests vitest sur `stockUtils`/`article-matching`.
- **P2** : auth unifiée, zod, split des composants géants, `SyncOperation` en table, audit en base, monitoring, restore script + test.
- **P3** : fournisseurs/commandes, véhicules, décimales/unités, réservations, RGPD/Gemini.

## 6. Limites de l'audit

- Aucune connexion à la base de production (pas d'accès read-only garanti) → schéma réel, volumétrie, données non vérifiés.
- Aucune exécution applicative (pas d'environnement jetable explicite) → comportements runtime non observés.
- Pas de scan réseau/pentest (hors périmètre non destructif) ; pas d'audit CVE en ligne (`npm audit` non exécuté).
- Secrets masqués ; contenu des backups JSON non inspecté (données potentiellement personnelles).
- Composants front les plus lourds analysés par extraits, pas exhaustivement ligne à ligne.

## 7. Conclusion

StockElec est un **outil métier abouti** — au-dessus de la moyenne des applications artisanales — mais sa sécurisation est **incomplète** et sa promesse de sauvegarde est **trompeuse**. Les corrections P0 sont de petit effort et de fort impact ; elles devraient précéder tout nouvel ajout de fonctionnalité. La suite logique : sécuriser → garantir les données (backup/restore/test) → ajouter des tests sur les calculs critiques.
