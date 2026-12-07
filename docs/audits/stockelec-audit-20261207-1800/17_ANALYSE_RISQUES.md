# 17 — Registre consolidé des risques

Échelle : Probabilité × Impact (Faible=1, Moyen=2, Élevé=3, Critique=4) → score /16.

## Registre

| ID | Risque | Prob. | Impact | Score | Catégorie | Mitigation proposée |
|---|---|---|---|---|---|---|
| R-01 | Actions serveur sans contrôle de session (`chantiers`, `outillage`, `reassort`, `alias`, lectures `factures`/`rentabilite`) → **écritures/suppressions/clôtures non authentifiées** | 4 | 4 | **16** | Sécurité | `exigerSession()` systématique + tests d'auth |
| R-02 | Secret JWT de repli public dans le repo → forge de sessions si `JWT_SECRET` non défini en prod | 3 | 4 | **12** | Sécurité | Retirer le fallback, fail-fast, rotation |
| R-03 | `initAdmin` recrée `cedricelec`/`cogolin` → porte dérobée permanente | 3 | 4 | **12** | Sécurité | Désactiver après bootstrap / seed one-shot |
| R-04 | `CRON_SECRET` absent → `/api/cron/fetch-emails` public provoque des **écritures** en base | 3 | 4 | **12** | Sécurité | Exiger le secret, refuser si absent |
| R-05 | Fausse sauvegarde hebdomadaire (comptage+label « Actif ») + dernier export ~1 mois → **perte de données** possible | 3 | 4 | **12** | Exploitation | Vraie sauvegarde + correction UI + test restauration |
| R-06 | `imapPassword` en clair (BDD + exports JSON) → compromission de la boîte mail si fuite | 3 | 3 | **9** | Sécurité | Chiffrer / exclure des exports |
| R-07 | `onDelete: Cascade` article/chantier/outillage → suppression = perte irrémédiable de l'historique | 2 | 4 | **8** | Données | Soft-delete ou Restrict + archivage |
| R-08 | Pas de vérification de disponibilité sur les sorties → stocks négatifs, inventaires incohérents | 3 | 3 | **9** | Métier | Contrôle + avertissement, mode strict optionnel |
| R-09 | Aucun test automatisé → régressions silencieuses sur calculs de stock/finance | 3 | 3 | **9** | Fiabilité | Suite vitest sur lib + actions critiques |
| R-10 | `login`/`reset` sans rate-limit + mdp min 3 car. → brute force | 3 | 3 | **9** | Sécurité | Rate limit, mdp ≥8, compteur d'échecs |
| R-11 | Aucun index DB sur les colonnes de jointure/calcul → dégradation continue avec le volume | 2 | 3 | **6** | Performance | Ajouter les index listés (PERF-010) |
| R-12 | Journal d'audit en fichier JSON → perdu en serverless + non exhaustif | 3 | 2 | **6** | Exploitation | Table `AuditLog` en base |
| R-13 | `cloturerChantier`, `saveFactureAndCheckPrices`, `annulerMouvement` non atomiques → états incohérents post-panne | 2 | 3 | **6** | Métier | Transactions `$transaction` |
| R-14 | Factures/photos envoyées à Gemini sans cadre visible (DPA, données client sur chantiers) | 2 | 3 | **6** | Conformité | Vérifier le contrat Google + documenter |
| R-15 | `GET /api/fix-db` mutatif → déclenchable par lien/CSRF | 2 | 2 | **4** | Sécurité | Passer en POST protégé |
| R-16 | Sessions JWT 30 j non révocables (user supprimé = accès persistant) | 2 | 2 | **4** | Sécurité | Session BDD / liste de révocation / durée courte |
| R-17 | Uploads base64 sans limite de taille → coûts Gemini + DoS | 2 | 2 | **4** | Sécurité | `bodySizeLimit`, validation MIME |
| R-18 | `deleteMouvement` supprime un événement → trou dans la traçabilité | 2 | 2 | **4** | Métier | Interdire, imposer l'annulation inverse |
| R-19 | Pas de monitoring/Sentry → erreurs prod invisibles | 2 | 2 | **4** | Exploitation | Ajouter observabilité |
| R-20 | `README` boilerplate + pas de doc projet → difficulté d'onboarding | 2 | 1 | **2** | Docs | Rédiger README projet (ce dossier aide) |
| R-21 | `xlsx`/dépendances non auditées (CVE) | 2 | 2 | **4** | Sécurité | `npm audit` + pin |
| R-22 | `data/audit.json` + `app/backups/` + `.env.prod.bak` : fichiers sensibles dans le dossier projet | 2 | 2 | **4** | Sécurité | Déplacer hors projet / chiffrer |
| R-23 | Type de mouvement non whitelisté à la saisie (`createMouvement`) → mouvements « fantômes » ignorés par les calculs | 2 | 2 | **4** | Données | Valider `type ∈ enum` |
| R-24 | Quantités `Int` seules (câbles au mètre non natifs) | 1 | 2 | **2** | Métier | Évolution `Decimal`/unité secondaire |
| R-25 | Pas de healthcheck ni de monitoring DB | 1 | 2 | **2** | Exploitation | `/api/health` |

## Matrice de priorité

```
Impact →        Faible(1)      Moyen(2)       Élevé(3)      Critique(4)
Prob ↑
Critique(4)                              —              —          R-01
Élevé(3)                                 —      R-08/09/10/12   R-02/03/04/05
Moyen(2)    R-20/25          R-15/16/17/18/19/21/22/23  R-06/11/13/14    R-07
Faible(1)                                  R-24             —
```

## Risques acceptables / connus

- Choix `Int` pour les quantités : assumé par le métier actuel (pièces/boîtes), limite documentée pour les câbles.
- Dépendance à Vercel : acceptable pour une TPE, plan B non requis.
- `Float` pour les prix : risque d'arrondi faible en pratique (montants HT affichés à 2-4 décimales, `Math.round` appliqué aux corrections /1000).
