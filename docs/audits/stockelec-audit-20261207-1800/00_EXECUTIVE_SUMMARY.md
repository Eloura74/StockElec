# 00 — Synthèse Exécutive (dirigeant / responsable opérationnel)

**Date d'audit :** 07/12/2026 — Audit non destructif, analyse statique du code et des configurations.

## Qu'est-ce que StockElec ?

StockElec est une **application web installable (PWA)** utilisée par une entreprise d'électricité
(branding observé : « CédricElec / Quentin Électricité ») pour piloter son matériel au quotidien :

- **Le dépôt** : catalogue de ~78 000 références fournisseurs importées, suivi des quantités en stock, alertes de réassort.
- **Les chantiers** : sorties de matériel du matin (« Départ Chantier »), retours, consommés et pertes, valorisation du matériel sur site.
- **L'outillage** : emprunts et restitutions de machines (perforateurs, etc.).
- **Les achats** : lecture automatique des factures fournisseurs PDF par **intelligence artificielle (Google Gemini)**, relève automatique d'une boîte e-mail (IMAP), contrôle des prix historiques et réclamations d'avoirs.
- **Le terrain** : fonctionnement **hors-ligne** sur smartphone (file d'attente locale resynchronisée), scan de codes-barres à la caméra, reconnaissance photo de matériel par IA.

Deux profils : le **Gérant** (accès complet) et les **Chefs d'équipe** (interface mobile de départ/retour + gestion d'articles limitée).

## Verdict global

> **Application fonctionnelle, riche métier, déjà en production — mais à consolider avant de la considérer comme robuste pour un usage professionnel élargi.**

| Domaine | Appréciation courte |
|---|---|
| Valeur métier | **Forte** — couvre un vrai workflow de bout en bout (achat → stock → chantier → retour → facture) |
| Architecture | Correcte : monolithe Next.js moderne, logique métier centralisée |
| Intégrité des stocks | **Fragile** : quantités entières seulement, pas de verrou ni de contrôle de dispo, agrégats complets recalculés à chaque requête |
| Sécurité | **Insuffisante** : plusieurs actions serveur sans contrôle d'authentification, secret JWT codé en dur, compte admin recréé avec mot de passe faible connu |
| Données | PostgreSQL managé chez Vercel ; sauvegarde JSON manuelle + "cron" incomplet ; fichiers SQLite résiduels non utilisés |
| Tests | **Aucun test automatisé** — risque de régression élevé |
| Déploiement | Propre : `main` → production Vercel, `dev` → preview, Docker Postgres local |

## Risques prioritaires (P0)

1. **Des actions serveur modifient la base sans vérifier de session** (`mouvements.ts`, `chantiers.ts`, `outillage.ts`, `reassort.ts`, `articles.ts`, `alias.ts` en partie) : n'importe qui connaissant le format d'appel peut créer/supprimer des données sans être connecté.
2. **Secret JWT codé en dur** dans le code (`auth.ts`) avec valeur de repli publique dans le dépôt → falsification possible de sessions si `JWT_SECRET` n'est pas défini.
3. **Compte gérant recréé automatiquement** au login avec mot de passe faible (`cedricelec` / `cogolin`) s'il a été supprimé → porte dérobée permanente.
4. **Mot de passe IMAP stocké en clair** dans la base (`ConfigMail.imapPassword`) et exporté dans les backups JSON.

## Ce qui fonctionne bien

- Modèle de stock événementiel (mouvements horodatés, source de vérité unique).
- Anti-doublons articles très abouti (index multi-clés + alias fournisseurs).
- Mode hors-ligne réel (IndexedDB + synchronisation idempotente) — différenciateur rare.
- Transactions sur les opérations critiques (départs, retours, imports, outillage).
- Sauvegarde/export JSON complet, scripts de maintenance gardés contre les exécutions sur la prod.

## Recommandation immédiate

Traiter les 4 risques P0 de sécurité, ajouter des contrôles de disponibilité sur les sorties de stock, mettre en place une suite de tests minimale sur `stockUtils` et les actions critiques, puis automatiser la sauvegarde (Vercel Cron ou pg_dump managé) avant tout nouvel élargissement fonctionnel.
