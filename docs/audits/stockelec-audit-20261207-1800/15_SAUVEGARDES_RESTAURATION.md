# 15 — Sauvegardes, restauration & continuité

## Inventaire des mécanismes de sauvegarde

| Mécanisme | Implémentation | Couverture | Statut |
|---|---|---|---|
| Export JSON manuel (local) | `npm run backup` → `scripts/backup-db.ts` → `app/backups/backup-YYYY-MM-DD_HH-mm-ss.json` | **10/10 tables** : users, factures, lignesFactures, chantiers, outillages, mouvementsOutillage, articles, mouvements, configMail, aliases | CONFIRMÉ — 3 fichiers présents |
| Export JSON via UI | `GET /api/backup/export` (rôle GERANT, bouton « Sauvegarder la base » dans `/journal`) | Mêmes tables, JSON téléchargeable | CONFIRMÉ |
| « Sauvegarde automatique hebdomadaire » | `GET /api/cron/backup` | **NE SAUVEGARDE RIEN** : compte les lignes + `logAudit('Snapshot hebdomadaire automatique validé')` + répond `{success, statut:"Opérationnel"}` | CONFIRMÉ — **affichage UI trompeur** |
| Sauvegardes natives Postgres managé | Dépend du plan Vercel/Neon (snapshots automatiques éventuels) | Inconnu | NON VÉRIFIÉ |
| `pg_dump` programmé | Aucune trace | — | ABSENT |
| Journal audit `data/audit.json` | Fichier serveur, capé 1000 entrées | Fragile : filesystem serverless éphémère | PARTIELLEMENT CONFIRMÉ (code) / NON VÉRIFIÉ (persistance) |
| Sauvegardes locales observées | `app/backups/` gitignoré | `backup-2026-10-19…json` 853 Ko ; `backup-2026-11-05_08-40-52.json` et `…_08-42-16.json` ~9,4 Mo chacun | CONFIRMÉ (présence) ; contenu non inspecté (données personnelles possibles) |

## Alerte majeure — BACKUP-002

> La carte « Protection & Sauvegarde Automatique — **Actif** » de la page `/journal` affirme un « Snapshot certifié hebdomadaire automatique avec export JSON complet ». **Le code de `api/cron/backup/route.ts` ne produit aucun fichier ni copie** : il ne fait que compter les lignes et journaliser un événement.
>
> Conséquence : **l'application fait croire à une sauvegarde automatique qui n'existe pas**. En cas de perte de la base, les seuls fichiers de restauration seraient les exports JSON manuels (le dernier observé date du 05/11/2026, ~1 mois avant l'audit).
>
> Sévérité : **ÉLEVÉE** (risque de perte de données + fausse assurance opérationnelle).

## Contenu des sauvegardes (analyse du script, contenu non lu)

`backup-db.ts` exporte `metadata { date, version, database, counts }` + `tables { …10 tables }`. **Les champs sensibles sont inclus tels quels** : `users.password` (hashs) et `configMail.imapPassword` (**en clair**) → un fichier backup = un secret à protéger (SEC-017).

## Capacité de restauration

- **Script de restauration** : **ABSENT** — aucun `restore-db.ts` ; la réinjection d'un export JSON devrait être écrite à la main (ordre FK, upserts, régénération éventuelle des ids).
- **RPO réel** : = fréquence des exports manuels → **~1 mois** constaté (dernière sauvegarde 05/11, audit 07/12). Si Postgres managé a des snapshots : à confirmer côté console Vercel.
- **RTO** : non mesurable sans procédure ; dépend de la réécriture d'un script de restauration.
- **Restauration testée** : NON — aucun test de restauration documenté.

## Continuité de service

| Scénario | Couverture actuelle |
|---|---|
| Crash instance Vercel | OK (serverless, redéploiement auto) |
| Perte base prod | ⚠️ Dépend des snapshots managés (non vérifié) ou du dernier export JSON manuel |
| Suppression accidentelle article/chantier | ⚠️ `onDelete: Cascade` efface l'historique → irrécupérable hors backup |
| Rollback code | OK : « Promote to Production » Vercel / `git revert` (documenté) |
| Rollback schéma | ⚠️ Pas de migrations → `db:push` peut appliquer des changements non réversibles ; `WORKFLOW_DEV.md` impose la rétrocompatibilité |
| Perte `data/audit.json` | Très probable en serverless → journal d'audit perdu |
| Vercel indisponible / compte suspendu | Aucun plan B documenté |

## Recommandations (P0–P1)

1. **Remplacer la fausse sauvegarde cron** par un vrai export : `pg_dump` managé, Vercel Cron → export vers stockage objet (S3/Blob), ou snapshot provider.
2. Corriger le libellé UI tant que la sauvegarde réelle n'existe pas (éviter la fausse assurance).
3. Écrire et **tester** `scripts/restore-db.ts` (ordre des tables : users → chantiers → articles → outillages → factures → lignes → mouvements → aliases/configMail).
4. Exclure ou chiffrer `imapPassword`/`password` dans les exports, ou protéger `app/backups/` hors du dossier projet.
5. Persister le journal d'audit en base (table `AuditLog`) plutôt qu'en fichier.
6. Programmer un export automatique hebdomadaire réel + rétention (ex: 8 semaines) et documenter RPO/RTO cibles.
