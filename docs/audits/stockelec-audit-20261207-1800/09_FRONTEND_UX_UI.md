# 09 — Frontend : écrans, parcours, ergonomie

## Inventaire des écrans (SSR `page.tsx` + clients)

| Route | Écran | Rôle requis | Taille principale |
|---|---|---|---|
| `/` | Tableau de bord : valorisations dépôt/chantiers, alertes, top immobilisations, graphiques catégories/sorties 7j/top conso, exports Excel | GERANT (middleware) | `DynamicDashboardClient` 65 Ko |
| `/login` | Connexion (username + mdp, redirection selon rôle) | public | 7 Ko |
| `/mot-de-passe-oublie`, `/reset-password` | Reset mdp par e-mail (token 1 h) | public | 4,7 / 6,8 Ko |
| `/catalogue` | Catalogue complet : recherche, filtres catégorie/stock, fiches | GERANT | `page.tsx` 49 Ko (!) |
| `/catalogue/[id]` | Fiche article détaillée | GERANT | 30 Ko |
| `/catalogue/import` | Assistant import Excel (mapping, prévisualisation, dry-run) | GERANT | `ImportArticlesClient` 41 Ko |
| `/chantiers` | Liste chantiers + création | GERANT | 22,5 Ko |
| `/chantiers/[id]` | Détail chantier : matériel déployé, adresse, clôture | GERANT | 24 Ko |
| `/outillage`, `/outillage/nouveau`, `/outillage/[id]` | Registre machines, emprunts/retours, historique | GERANT | 6–18 Ko |
| `/depart-matin` | **Interface terrain mobile** : panier départ + retour, scan codes-barres, outillage, hors-ligne | GERANT + CHEF_EQUIPE | `DepartMatinClient` 57 Ko |
| `/mouvements` | Journal des mouvements filtrable | GERANT | `MouvementsViewClient` 21 Ko |
| `/inventaire` | Session d'inventaire (comptage → correction) | GERANT | `InventaireForm` 32 Ko |
| `/inventaire-rapide` | Variante allégée | GERANT | `InventaireClient` 8,5 Ko |
| `/reassort` | Besoins groupés par fournisseur, marquage commandé | GERANT | page + `CommandeFournisseurCard` |
| `/reception-magique` | Réception rapide par références (collage de liste) | GERANT | `ReceptionClient` 15 Ko |
| `/fournisseurs` | **Factures** : upload PDF→IA, contrôle prix, avoirs, exports comptables | GERANT | `FournisseursClient` **76 Ko** |
| `/rentabilite` | Coûts matière par chantier | GERANT | `RentabiliteClient` 13 Ko |
| `/journal` | Journal d'audit + export backup JSON | GERANT | page 13 Ko |
| `/equipe` | Gestion utilisateurs | GERANT | `EquipeClient` 20 Ko |
| `/parametres` | Thèmes, finitions « cyber », contraste, notifications | tout rôle | `ParametresClient` 17 Ko |
| `/guide` | Guide utilisateur intégré | tout rôle | `GuideClient` 15 Ko |

## Parcours utilisateur

```mermaid
flowchart LR
    subgraph Terrain["Chef d'équipe (mobile)"]
        T1[/depart-matin/] --> T2[Choisir chantier]
        T2 --> T3[Scanner/ajouter articles]
        T3 --> T4{En ligne ?}
        T4 -->|oui| T5[Transaction Depart]
        T4 -->|non| T6[IndexedDB outbox]
        T6 -->|retour réseau| T7[POST /api/sync]
    end
    subgraph Bureau["Gérant (desktop)"]
        B1[/dashboard/] --> B2[/reassort/]
        B2 --> B3[/fournisseurs/]
        B3 --> B4[/mouvements & journal/]
    end
```

## Design system observé

- **Tailwind CSS 4** (`@tailwindcss/postcss`), classes utilitaires ; thème sombre custom `#0b0f17`/`#111622` + classes maison (`prestige-card`, `prestige-sheen`, `electric-conduit`, `tactile-btn`) définies dans `globals.css`.
- **Double thème** : `next-themes` (clair/sombre/système) + `CyberThemeProvider` (finitions décoratives « cyber » paramétrables, contraste élevé).
- Icônes `lucide-react`, toasts `sonner`, graphiques `recharts`.
- Sidebar desktop fixe visible **uniquement pour GERANT** (`layout.tsx` L48) ; les chefs d'équipe n'ont **aucune navigation** — UX volontaire (une seule page utile).
- Filigrane d'ambiance branding (`/images/cedricelec_bg.jpg` en fond à 4-9 % d'opacité).
- Accessibilité : `Escape` ferme les menus, gestion overflow mobile, `aria`/`title` présents ; PAS d'audit a11y complet (non testé).
- PWA : manifeste complet, `PwaRegister` gère l'installation, bannière `OfflineSyncBanner` affiche l'état de la file hors-ligne.
- Palette de commandes `Ctrl+K` (`CommandPalette`), assistant vocal (`VoiceAssistantButton`) — fonctionnalités avancées.

## Constat UX

| ID | Constat | Gravité |
|---|---|---|
| UX-001 | Les 3 composants les plus volumineux (76/65/57 Ko) concentrent beaucoup de logique client — maintenabilité et temps d'hydratation | MOYEN |
| UX-002 | `/parametres` et `/guide` accessibles à tout rôle mais invisibles pour les chefs (pas de menu) → atteignables par URL seule | FAIBLE |
| UX-003 | Le libellé « Sauvegarde automatique **Actif** / Snapshot hebdomadaire » affiché dans `/journal` est **trompeur** : la route cron ne sauvegarde rien (BACKUP-002) | ÉLEVÉ (fausse confiance) |
| UX-004 | Page catalogue SSR de 49 Ko : volume de données chargé côté serveur puis filtré — possible lenteur sur gros catalogue (78k réf. importées) | MOYEN |
| UX-005 | Guides et docs existent (guide intégré, `GUIDE_UTILISATION_COMPTABILITE.md`, `doc/ARTICLES_CHEF_EQUIPE.md`) — effort de documentation utilisateur réel | POSITIF |
