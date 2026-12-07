# Audit StockElec — 07/12/2026

Audit technique, fonctionnel et architectural complet de l'application **StockElec**
(dépôt `GestionStockQuentinElec`, application dans `app/`, projet Vercel `stock-elec`).

Audit **non destructif** : aucun fichier source, de configuration ou de données n'a été modifié.
Les seuls fichiers créés sont ceux de ce répertoire.

## Index des livrables

| Fichier | Contenu |
|---|---|
| [00_EXECUTIVE_SUMMARY.md](00_EXECUTIVE_SUMMARY.md) | Synthèse dirigeant : enjeux, risques majeurs, note globale |
| [01_DESCRIPTION_COMPLETE_STOCKELEC.md](01_DESCRIPTION_COMPLETE_STOCKELEC.md) | Présentation métier et fonctionnelle complète |
| [02_CARTOGRAPHIE_FONCTIONNELLE.md](02_CARTOGRAPHIE_FONCTIONNELLE.md) | Inventaire des fonctionnalités et de leur état réel |
| [03_ARCHITECTURE_TECHNIQUE.md](03_ARCHITECTURE_TECHNIQUE.md) | Stack, composants, diagrammes d'architecture |
| [04_ARBORESCENCE_PROJET.md](04_ARBORESCENCE_PROJET.md) | Arborescence annotée du code |
| [05_BASE_DE_DONNEES.md](05_BASE_DE_DONNEES.md) | Localisation, moteur, schéma, persistance |
| [06_DICTIONNAIRE_DE_DONNEES.md](06_DICTIONNAIRE_DE_DONNEES.md) | Fiches détaillées des 10 tables |
| [07_LOGIQUE_METIER_STOCK.md](07_LOGIQUE_METIER_STOCK.md) | Règles de calcul des stocks, mouvements, intégrité |
| [08_DOCUMENTATION_API.md](08_DOCUMENTATION_API.md) | Routes HTTP + actions serveur |
| [09_FRONTEND_UX_UI.md](09_FRONTEND_UX_UI.md) | Écrans, parcours, ergonomie |
| [10_AUDIT_SECURITE.md](10_AUDIT_SECURITE.md) | Constats de sécurité et recommandations |
| [11_INFRASTRUCTURE_DEPLOIEMENT.md](11_INFRASTRUCTURE_DEPLOIEMENT.md) | Hébergement, environnements, déploiement |
| [12_PERFORMANCES_SCALABILITE.md](12_PERFORMANCES_SCALABILITE.md) | Performance et limites de montée en charge |
| [13_QUALITE_CODE_DETTE_TECHNIQUE.md](13_QUALITE_CODE_DETTE_TECHNIQUE.md) | Qualité, dette technique, maintenabilité |
| [14_TESTS_FIABILITE.md](14_TESTS_FIABILITE.md) | Couverture de tests et risques de régression |
| [15_SAUVEGARDES_RESTAURATION.md](15_SAUVEGARDES_RESTAURATION.md) | Sauvegardes, RPO/RTO, procédures de reprise |
| [16_DEPENDANCES_LICENCES_CONFORMITE.md](16_DEPENDANCES_LICENCES_CONFORMITE.md) | Dépendances, licences, RGPD |
| [17_ANALYSE_RISQUES.md](17_ANALYSE_RISQUES.md) | Registre consolidé des risques |
| [18_ROADMAP_AMELIORATIONS.md](18_ROADMAP_AMELIORATIONS.md) | Feuille de route priorisée P0–P3 |
| [19_GUIDE_INSTALLATION_MAINTENANCE.md](19_GUIDE_INSTALLATION_MAINTENANCE.md) | Installation, configuration, maintenance |
| [20_GUIDE_UTILISATEUR.md](20_GUIDE_UTILISATEUR.md) | Guide utilisateur des fonctionnalités réelles |
| [21_CONTEXTE_IA_STOCKELEC.md](21_CONTEXTE_IA_STOCKELEC.md) | Contexte autonome pour une nouvelle IA |
| [22_RAPPORT_AUDIT_INTEGRAL.md](22_RAPPORT_AUDIT_INTEGRAL.md) | Rapport maître : synthèse + notation par domaine |
| [23_REGISTRE_PREUVES.md](23_REGISTRE_PREUVES.md) | Fichiers inspectés, commandes exécutées, limites |
| [AUDIT_PROGRESS.md](AUDIT_PROGRESS.md) | Suivi des phases |
| [audit_inventory.json](audit_inventory.json) | Inventaire structuré exploitable par outil/IA |

## Résumé en 10 secondes

- **Produit** : PWA de gestion de stock pour une entreprise d'électricité (dépôt + chantiers + camions).
- **Stack** : Next.js 16 / React 19 / Prisma / PostgreSQL / Vercel / Gemini IA.
- **État** : application fonctionnelle et riche métier, déployée en production, mais avec des **failles de sécurité prioritaires** (actions serveur non protégées, secret JWT en dur, compte admin par défaut) et **zéro test automatisé**.
