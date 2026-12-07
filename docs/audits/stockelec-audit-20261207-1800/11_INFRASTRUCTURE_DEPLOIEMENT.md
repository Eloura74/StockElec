# 11 — Infrastructure, environnements & déploiement

## Cartographie (statuts)

```mermaid
flowchart TB
    subgraph GH["GitHub — Eloura74/StockElec"]
        MAIN[branche main\n→ Production]
        DEV[branche dev\n→ Preview]
    end
    subgraph V["Vercel — projet stock-elec (team_rog9fVBAYwnx0ysIyfXmsEKb)"]
        PROD[Deployment Production\nstock-elec.vercel.app ?]
        PREV[Deployments Preview\nbranches ≠ main]
        ENV[Env vars\nDATABASE_URL / GEMINI_API_KEY /\nSMTP_* / IMAP_* / JWT_SECRET / CRON_SECRET]
        CRON[Vercel Cron Jobs ?]
    end
    subgraph DB["Données"]
        PGPROD[(Postgres managé\nVercel/Neon — prod)]
        PGTEST[(Postgres test — preview\nrecommandé par WORKFLOW_DEV)]
    end
    subgraph LOCAL["Poste développeur (Windows)"]
        APP[app/ npm run dev :3000]
        DOCKER[Docker Desktop\nstockelec-dev-db :5433]
        BAK[app/backups/*.json]
    end
    MAIN --> PROD --> ENV --> PGPROD
    DEV --> PREV --> PGTEST
    APP --> DOCKER
    PROD -. cron hebdo ? .-> CRON
```

| Élément | Valeur | Statut |
|---|---|---|
| Hébergeur | **Vercel** (`.vercel/project.json` : `projectName: stock-elec`) | CONFIRMÉ |
| Domaine production | **NON VÉRIFIÉ** (non visible dans le code ; probablement `*.vercel.app` ou domaine custom) | NON VÉRIFIÉ |
| TLS/HTTPS | Géré par Vercel | INFÉRÉ |
| Build | `next build` (Turbopack, Next 16) — `postinstall: prisma generate` | CONFIRMÉ |
| Runtime | Serverless (Node) — route handlers + server actions | CONFIRMÉ |
| Cron | 2 routes `/api/cron/*` ; **aucun `vercel.json` ni schedule observé** → le scheduling réel est configuré côté dashboard Vercel ou absent | NON VÉRIFIÉ |
| Base prod | Postgres managé (doc : « base Prisma Postgres du client » / Neon possible) | PARTIELLEMENT CONFIRMÉ |
| Base preview | Base de TEST dédiée recommandée, `DATABASE_URL` scope Preview (`WORKFLOW_DEV.md`) | INFÉRÉ |
| Dev local | `docker-compose` postgres:16-alpine `127.0.0.1:5433`, volume `stockelec_dev_data` | CONFIRMÉ |

## Workflow de publication documenté (`doc/WORKFLOW_DEV.md`)

1. Dev local : `db:up` (Docker) → `db:push` (schéma) → `npm run dev`.
2. Push sur `dev` → preview Vercel automatique (base test séparée).
3. Checklist prod : lint+build, preview testée, **`npm run backup` avec DATABASE_URL prod**, `db push` manuel sur prod si schéma changé, merge `--no-ff dev → main`, push → déploiement auto.
4. Rollback : « Promote to Production » Vercel (instantané) ou `git revert` ; **warning explicite : la base n'est pas restaurée** → changements de schéma doivent être rétrocompatibles.

**Évaluation** : workflow mature et sécurisé (séparation prod/test, sauvegarde avant release, garde `CONFIRM_REMOTE_DB` sur scripts destructifs).

## CI/CD

- **Aucune CI** : pas de `.github/workflows`, pas de pipeline GitHub Actions → les vérifications pré-merge sont manuelles (`npm run lint`, `npm run build`).
- Vercel build = seule porte automatique (typecheck + build). Les tests n'existant pas, rien ne bloque une régression logique.
- `db:push` manuel = pas de migrations versionnées → reproductibilité faible (constat DB).

## Variables d'environnement requises

| Variable | Usage | Présence dev | Prod |
|---|---|---|---|
| `DATABASE_URL` | Prisma | `.env` (postgres local) | Vercel env (masqué) |
| `JWT_SECRET` | Signature sessions | ? | À vérifier — **secret de repli en dur si absent (SEC-001)** |
| `GEMINI_API_KEY` + `GEMINI_MODEL` | Parsing factures/photos | `.env` | Vercel |
| `SMTP_HOST/PORT/USER/PASSWORD` | Reset mot de passe | `.env` | Vercel |
| `IMAP_HOST/PORT/USER/PASSWORD` | Relève factures (repli si ConfigMail vide) | `.env` | Vercel ou ConfigMail BDD |
| `CRON_SECRET` | Auth routes cron | ? | **Critique : si absent, cron publics (SEC-014)** |
| `POSTGRES_PRISMA_URL`, `POSTGRES_URL` | Fallbacks Prisma | — | Vercel intégrations |

## Risques d'exploitation

| ID | Constat | Gravité |
|---|---|---|
| OPS-001 | Journal d'audit = fichier `data/audit.json` **dans le filesystem serverless** → perdu à chaque déploiement/instance ; pas de persistance garantie | ÉLEVÉ |
| OPS-002 | Sauvegarde « hebdomadaire automatique » annoncée dans l'UI mais **ne persiste rien** (route cron = comptage + log seulement) | ÉLEVÉ |
| OPS-003 | Pas de monitoring/alerting observé (Sentry absent, console.error seulement) | MOYEN |
| OPS-004 | `data/audit.json` gitignoré → pas de versionning de la traçabilité | INFORMATIF |
| OPS-005 | Postgres dev exposé `127.0.0.1:5433` uniquement → correct | POSITIF |
| OPS-006 | Pas de healthcheck endpoint (`/api/health` absent) | FAIBLE |
| OPS-007 | Compte Vercel = team payante (`team_rog9f…`) ; dépendance à un seul SaaS (verrouillage acceptable pour ce contexte) | INFORMATIF |
