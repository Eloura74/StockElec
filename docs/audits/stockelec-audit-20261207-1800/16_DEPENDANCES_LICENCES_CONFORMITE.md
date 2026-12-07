# 16 — Dépendances, licences & conformité

## Dépendances de production (`package.json` — 20 déclarées)

| Paquet | Version | Rôle constaté | Licence* |
|---|---|---|---|
| next | 16.2.9 | Framework | MIT |
| react / react-dom | 19.2.4 | UI | MIT |
| @prisma/client + prisma | ^6.19.3 | ORM | Apache-2.0 |
| jose | ^6.2.3 | JWT | MIT |
| bcryptjs | ^3.0.3 | Hash mdp | BSD-3 |
| @google/generative-ai | ^0.24.1 | Gemini IA | Apache-2.0 |
| @ducanh2912/next-pwa | ^10.2.9 | Service worker PWA | MIT |
| next-pwa | ^5.6.0 | **NON UTILISÉ** (legacy) | MIT |
| next-themes | ^0.4.6 | Thème | MIT |
| imapflow | ^1.6.6 | IMAP | MIT |
| mailparser | ^3.9.15 | Parse e-mails | MIT |
| nodemailer | ^10.0.10 | SMTP | MIT-0 |
| html5-qrcode | ^2.3.8 | Scan caméra | Apache-2.0 |
| jspdf + jspdf-autotable | ^4.2.0 / ^5.0.5 | PDF (bons de livraison) | MIT |
| pdf-parse | ^2.4.5 | Lecture PDF | MIT |
| xlsx | ^0.18.5 | Excel import/export | Apache-2.0 |
| recharts | ^3.8.1 | Graphiques | MIT |
| lucide-react | ^1.7.0 | Icônes | ISC |
| sonner | ^2.0.7 | Toasts | MIT |
| tsx | ^4.21.0 | Scripts TS | MIT |

*Licences usuelles de ces paquets ; vérification fichier par fichier non effectuée (licence du lockfile non auditée).

DevDeps : typescript ^5, tailwind v4 (`@tailwindcss/postcss`), eslint 9 + eslint-config-next 16, types node/react/react-dom/nodemailer/bcryptjs.

## Vulnérabilités

- `npm audit` **non exécuté** (périmètre non destructif : l'audit en ligne sollicite le registre ; à faire par l'équipe).
- Points d'attention : `xlsx` 0.18 (historique de vulns prototype pollution/ReDoS — vérifier), `pdf-parse` marqué `serverExternalPackages` (binaire natif), `html5-qrcode` peu maintenu.
- `next-pwa` ^5.6.0 inutilisé → à retirer (surface d'attaque + dépendances transitives).

## Licences du projet lui-même

- **Aucun fichier LICENSE** à la racine → projet **tous droits réservés** par défaut (usage interne entreprise, OK).
- `package.json` `private` non vérifié explicitement mais aucune publication npm observée.

## Conformité données (analyse statique)

| Sujet | État |
|---|---|
| Données personnelles | Comptes `User` (username, email optionnel), utilisateur de mouvements (noms), configMail — volume faible |
| Secrets en base | `imapPassword` en clair ; `password` bcrypt | 
| Données transmises à un tiers | **Factures PDF et photos envoyées à Google Gemini** (API externe) → flux de données vers un sous-traitant non documenté dans l'app (pas de mention/politique de confidentialité constatée) |
| Consentement/notifications | Les notifications sont locales, opt-in navigateur ✔ |
| Droit à l'oubli | `deleteUser` existe ; les `Mouvement.utilisateur` gardent le nom en texte libre (anonymisation impossible) |
| Journal d'audit | Fichier local, pas de base légale documentée |
| Cookies | Cookie `session` technique (pas de bandeau — usage interne, acceptable) |

**Constats conformité** :
- CONF-001 : envoi de factures/photos à Gemini sans encadrement visible (DPA, rétention) — à documenter. MOYEN.
- CONF-002 : export JSON contient mdp IMAP + hashs → protéger comme secret. ÉLEVÉ (rappel SEC-017).
- CONF-003 : pas de LICENSE → ambiguïté juridique si partage du code. FAIBLE.
- CONF-004 : dépendance `next-pwa` morte à supprimer. FAIBLE.
