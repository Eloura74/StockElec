# 03 — Architecture technique

## Type d'architecture (CONFIRMÉ)

**Monolithe applicatif Next.js (App Router)** — rendu hybride SSR + composants client, avec :

- Couche **Server Actions** (`"use server"`) comme API principale (16 fichiers).
- 7 **Route Handlers** REST (`/api/*`) pour les flux non actionnables par formulaire (sync offline, IA, cron, export).
- **Prisma ORM** → PostgreSQL.
- **PWA** offline-first (IndexedDB outbox + service worker).
- Déployé sur **Vercel** (serverless) ; base PostgreSQL managée (Vercel/Neon selon `doc/WORKFLOW_DEV.md`).

```mermaid
flowchart TB
    subgraph Client["Navigateur / PWA (mobile & desktop)"]
        UI[Pages React + Server Components]
        IDB[(IndexedDB\noutbox + snapshots)]
        SW[Service Worker\n@ducanh2912/next-pwa]
        CAM[Caméra\nhtml5-qrcode]
    end

    subgraph Vercel["Vercel — Next.js 16 (serverless)"]
        MW[middleware.ts\nsession JWT + RBAC]
        SA[Server Actions\nsrc/app/actions/*]
        RT[Route Handlers\nsrc/app/api/*]
        PRISMA[PrismaClient singleton\nlib/prisma.ts]
    end

    subgraph Data["Données"]
        PG[(PostgreSQL managé\nproduction)]
        PGDEV[(PostgreSQL Docker\ndev :5433)]
        AUDITF[data/audit.json\njournal fichier]
        IDB2[IndexedDB navigateur]
    end

    subgraph Ext["Services externes"]
        GEM[Google Gemini API\nfactures + photos]
        IMAP[Serveur IMAP\nrelève factures]
        SMTP[Serveur SMTP\nreset mot de passe]
    end

    UI --> MW --> SA --> PRISMA --> PG
    UI --> RT --> PRISMA
    IDB -->|POST /api/sync| RT
    RT --> GEM
    RT -->|relève| IMAP
    SA -->|reset MDP| SMTP
    SA --> AUDITF
    SA -. dev .-> PGDEV
```

## Stack réelle (versions déclarées, `app/package.json`)

| Couche | Technologie | Version |
|---|---|---|
| Runtime | Node.js + Next.js | next **16.2.9** (Turbopack) |
| UI | React + React DOM | 19.2.4 |
| Langage | TypeScript | ^5 |
| ORM | Prisma + @prisma/client | ^6.19.3 — provider `postgresql` |
| DB prod | PostgreSQL managé (Vercel/Neon) | NON VÉRIFIÉ (hors périmètre) |
| DB dev | postgres:16-alpine Docker | port `127.0.0.1:5433` (`docker-compose.yml`) |
| Auth | jose (JWT HS256) + bcryptjs | ^6.2.3 / ^3.0.3 |
| PWA | @ducanh2912/next-pwa (+ next-pwa legacy présent) | ^10.2.9 |
| IA | @google/generative-ai | ^0.24.1 (modèles Gemini, repli en chaîne) |
| E-mail | imapflow + mailparser + nodemailer | ^1.6.6 / ^3.9.15 / ^10.0.10 |
| Documents | jspdf + jspdf-autotable + pdf-parse + xlsx | — |
| UI | Tailwind CSS 4, lucide-react, recharts, sonner, next-themes | — |
| Scan | html5-qrcode | ^2.3.8 |

## Découpage interne

```
app/
├── src/middleware.ts          Garde-fou session/RBAC par route
├── src/lib/                   Logique métier pure + intégrations
│   ├── prisma.ts              Singleton Prisma (fallback build)
│   ├── auth.ts                JWT jose + cookie session
│   ├── stockUtils.ts          Calcul des stocks (source de vérité)
│   ├── article-matching.ts    Moteur anti-doublon multi-clés
│   ├── offline-sync.ts        Moteur offline (IndexedDB outbox)
│   ├── gemini-*.ts            Prompts + parsing IA structuré
│   ├── import-articles*.ts    Pipeline import Excel (pur + DB)
│   ├── audit.ts               Journal d'audit fichier JSON
│   ├── mailer.ts              SMTP reset mot de passe
│   └── *.ts                   PDF, alias, dates, notifications…
├── src/app/actions/*.ts       Server Actions (mutations + lectures)
├── src/app/api/**/route.ts    Route Handlers
├── src/app/**/page.tsx        Pages SSR (15 écrans)
└── src/components/*.tsx       39 composants client
```

## Cycle de vie d'une requête (mutations)

```mermaid
sequenceDiagram
    participant U as Navigateur
    participant M as middleware.ts
    participant A as Server Action
    participant P as Prisma
    participant D as PostgreSQL

    U->>M: POST (server action / fetch /api)
    M->>M: decrypt(cookie session JWT)
    Note over M: hors /api : redirect /login si absent<br/>redirect /depart-matin si CHEF_EQUIPE
    M->>A: appel action
    A->>A: getSession() (quand implémenté)
    A->>P: requêtes Prisma (souvent $transaction)
    P->>D: SQL
    A-->>U: revalidatePath(...) + résultat
```

## Flux offline (le plus sophistiqué du projet)

```mermaid
flowchart LR
    A[Action terrain] -->|en ligne| B[Server Action directe]
    A -->|hors ligne| C[IndexedDB outbox\nop idempotent UUID]
    C -->|retour réseau| D[POST /api/sync]
    D --> E{Op déjà vue ?\n[SYNC:id]}
    E -->|oui| F[skip → syncedIds]
    E -->|non| G[transaction Prisma\n+ logAudit]
    G --> F
    F --> H[purge outbox]
```

Idempotence par marqueur `[SYNC:<opId>]` injecté dans `Mouvement.observation` / `MouvementOutillage.observation` (`api/sync/route.ts` L65, L117).

## Intégrations externes

| Service | Usage | Code |
|---|---|---|
| **Google Gemini** | Extraction JSON structurée des factures PDF/images et reconnaissance photo matériel ; chaîne de 4 modèles en repli | `lib/gemini-factures.ts`, `lib/gemini-photo.ts` |
| **IMAP (ImapFlow)** | Relève `INBOX` non lus → pièce jointe PDF → Gemini → `saveFactureAndCheckPrices` → marque `\Seen` | `actions/config-mail.ts` `syncMailboxNow` |
| **SMTP (nodemailer)** | E-mail de réinitialisation de mot de passe | `lib/mailer.ts` |

## Points d'attention architecturaux

- **ARCH-001** : le contrôle d'accès repose sur deux couches (middleware HTTP + `getSession()` dans les actions) ; **plusieurs actions ne ré-appliquent pas le contrôle** → le middleware seul ne protège pas les Server Actions (détail dans `10_AUDIT_SECURITE.md`).
- **ARCH-002** : double source d'authentification des données : session JWT stateless (30 jours, sans révocation serveur).
- **ARCH-003** : le journal d'audit est un **fichier JSON** (`data/audit.json`) — incompatible avec un déploiement serverless immutable/éphémère (perte probable sur Vercel hors persistance externe).
- **ARCH-004** : `$executeRawUnsafe ALTER TABLE` exécuté au runtime (`lib/chantier-adresse.ts` L13-15) pour garantir une colonne — remplacement informel de migrations (le dossier `prisma/migrations` n'existe pas ; `npm run db:push` utilisé).
- **ARCH-005** : fallback d'URL Postgres factice au build (`lib/prisma.ts` L15) + Proxy qui lève une erreur explicite au runtime si `DATABASE_URL` absente — bonne pratique de garde.
- **ARCH-006** : `next-pwa` et `@ducanh2912/next-pwa` coexistent dans les dépendances ; seul le second est utilisé (`next.config.ts` L2-8) — dépendance morte.
