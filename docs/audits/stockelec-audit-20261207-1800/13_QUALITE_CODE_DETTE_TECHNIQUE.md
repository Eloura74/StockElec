# 13 — Qualité du code & dette technique

## Forces de conception (CONFIRMÉ)

- **Séparation nette** : `lib/` (logique pure/intégrations) vs `actions/` (orchestration+auth) vs `api/` (HTTP) vs `components/` (UI). `lib/import-articles.ts` est explicitement « pur, testable sans DB ».
- **Source de vérité unique** pour les stocks (`stockUtils.ts`) avec double implémentation documentée.
- **Moteur anti-doublon centralisé** (`article-matching.ts`) utilisé par 4 canaux (import, facture, scan, saisie) — excellent design.
- Commentaires d'intention honnêtes (« le middleware ne suffit pas », « une cellule vide n'efface JAMAIS »).
- TypeScript strict (`tsconfig`), validation d'entrées côté serveur sur les chemins récents (`sanitiserLigne`, `entier()`, `texte()` dans `chef-articles.ts`/`import-articles-db.ts`).
- Patterns défensifs : `Promise.all`, transactions aux bons endroits (imports, départs, retours, outillage), dry-run d'import fidèle (même code que l'écriture).
- Garde-fous explicites : `getDatabaseUrl({destructive})` + `CONFIRM_REMOTE_DB`, fallback URL build, `.env.example` documenté.

## Dette technique

| ID | Constats | Sévérité | Preuve |
|---|---|---|---|
| QUAL-001 | **Composants monolithiques** : `FournisseursClient` 76 Ko, `DynamicDashboardClient` 65 Ko, `DepartMatinClient` 57 Ko, `catalogue/page.tsx` 49 Ko, `ImportArticlesClient` 41 Ko | ÉLEVÉ | tailles fichiers |
| QUAL-002 | **Authentification non homogène** : `exigerSession()` dupliqué dans chaque fichier (variantes de rôles), certaines actions sans aucun contrôle | ÉLEVÉ | `chantiers.ts`, `outillage.ts`, `reassort.ts`, `alias.ts` |
| QUAL-003 | `any` fréquents : `chantiersList: any[]`, `stats: Record<string, any>`, `prisma.$transaction(async (tx) =>` typé implicitement, `session as any` | MOYEN | `page.tsx` L78, `factures.ts` L304, `rentabilite.ts` L19 |
| QUAL-004 | Double calcul de stock (liste vs agrégats) + calculs par chantier dupliqués dans 3 endroits avec filtres de types légèrement différents | MOYEN | `stockUtils`, `chantiers.calculerReste`, `depart-matin/page.tsx` |
| QUAL-005 | `onDelete: Cascade` + `deleteMouvement` : traçabilité non garantie alors que l'app prétend « traçabilité certifiée » | MOYEN | schema, `mouvements.ts` L60 |
| QUAL-006 | `ALTER TABLE` au runtime (`chantier-adresse.ts`) = workaround de divergence schéma/base plutôt que migration | MOYEN | `lib/chantier-adresse.ts` L13 |
| QUAL-007 | Conventions CSS incohérentes : Tailwind 4 + classes maison (`prestige-card`, `electric-conduit`) + inline styles ; deux providers de thème (`next-themes` + `CyberThemeProvider`) | MOYEN | `layout.tsx`, `globals.css` |
| QUAL-008 | `next-pwa` mort en dépendance ; `sw.js` généré dans `public/` (risque de commit accidentel du fichier généré) | FAIBLE | `package.json`, `public/sw.js` |
| QUAL-009 | `Console.error` comme seule observabilité ; pas de logger structuré | FAIBLE | global |
| QUAL-010 | Fichiers résiduels : `dev.db` ×2, `.env.prod.bak`, `CLAUDE.md` vide, `README.md` boilerplate | FAIBLE | racine app/ |
| QUAL-011 | Utilisateur de mouvement en texte libre (pas de FK User) → données non normalisées | FAIBLE | schema L59 |
| QUAL-012 | `getConfigMail` retourne le mot de passe au client (risque d'exposition dans les props) | MOYEN | `config-mail.ts` L16-27 |
| QUAL-013 | Pas de `zod` ni validateur partagé : chaque action refait ses `parseInt`/`texte()` — validation hétérogène | MOYEN | `mouvements.ts` L36-45 |
| QUAL-014 | Journal d'audit en fichier JSON : non fiable en serverless, non exhaustif (écritures hors `logAudit`) | MOYEN | `lib/audit.ts` |

## Maintenabilité — verdict

- **Lisibilité** : bonne — noms français explicites, commentaires métier, structure claire.
- **Complexité** : concentrée dans ~5 très gros fichiers ; le reste est raisonnable.
- **Couplage** : faible entre domaines ; la logique de stock est la plus couplée (duplication à réduire).
- **Documentation code** : au-dessus de la moyenne des projets artisanaux (doc `WORKFLOW_DEV`, guides métier, commentaires d'avertissement).
- **Testabilité** : les modules `lib/` purs sont testables ; aucun test n'existe (voir 14).
- **Dette estimée** : modérée — l'essentiel est corrigeable par refactoring ciblé (split composants, middleware d'auth unifié, index DB) sans réécriture.

## Code mort / doublons

- `next-pwa` (package inutilisé).
- `dev.db` ×2 (artefacts SQLite d'une phase antérieure).
- `normaliserUnite` vs `unite` texte libre — pas de référentiel d'unités.
- `MouvementForm`/`MouvementModal` vs saisies rapides : chemins de saisie multiples vers les mêmes types.
