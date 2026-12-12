# Procédure de déploiement sans migration — integration/v2.2-no-db-change

> Aucun SQL, aucune migration, aucun `prisma db push`. Le schéma Prisma est
> strictement identique à la production (empreinte SHA-256
> `AAE27E42B7317499DC4B815DD2AFFE45D00629FEF5F586F9FF082C485D6B1EDC`).

## 0. Pré-vérifications (obligatoires, avant tout déploiement)

- **[compte gérant]** `initAdmin` a été supprimé : vérifier que le compte
  gérant de production existe bien en base (requête lecture seule).
- **[JWT_SECRET]** provisionner `JWT_SECRET` dans Vercel **avant** le merge —
  sans lui l'application refuse les sessions. Pour conserver les sessions
  actives, y mettre la valeur historique ; pour les invalider toutes, une
  nouvelle valeur (rotation = reconnexion de tous).
- **[CRON_SECRET]** vérifier sa présence dans Vercel : projet >
  Settings > Environment Variables (présence seule, jamais la valeur).
  Si présent, une durcissement fail-closed de `cron-guard` est recommandé
  ultérieurement ; comportement actuel inchangé si absent.
- **[GEMINI]** moteur désactivé par défaut — ne poser `ENABLE_DOCUMENT_AI=true`
  qu'après validation explicite ; `GEMINI_API_KEY` existante réutilisée.

## 1. Vérification du commit

```powershell
git checkout integration/v2.2-no-db-change
git log --oneline -3           # attendre : commit final sur 847a087 sur dba9f43
Get-FileHash app\prisma\schema.prisma -Algorithm SHA256   # doit = AAE27E42…1EDC
cd app; npx tsc --noEmit       # 0 erreur
npm run test:unit              # 37/37
npm run build                  # succès
```

## 2. Scripts de build — vérifier

`package.json` : `build` = `next build` (aucun hook DB), `postinstall` =
`prisma generate` seul (aucun `db push`, aucune migration, aucun seed).

## 3. Merge

```powershell
git checkout main
git merge integration/v2.2-no-db-change
# push → déploiement Vercel automatique (ou déploiement manuel du commit)
```

## 4. Intégrations historiques — contrôle post-déploiement

- Connexion gérant + chef réels, déconnexion.
- `/api/cron/fetch-emails` : comportement identique à l'historique.
- Imports IMAP et SMTP : aucune modification (code identique).
- Synchro hors ligne : IndexedDB `stockelec-offline-v1` inchangée.
- Réception Magique Excel/CSV : comportement historique identique.

## 5. Activation contrôlée de Gemini (optionnelle, ultérieure)

1. `ENABLE_DOCUMENT_AI=true` dans Vercel (utilise `GEMINI_API_KEY`).
2. Redéployer.
3. Tester sur `/analyse-doc` avec un BL synthétique d'abord.
4. `ENABLE_DOCUMENT_AI` retiré → retour immédiat au mode MANUEL.

## 6. Retour arrière applicatif (jamais destructif)

- **Aucune donnée** n'est supprimée — aucune migration n'a été appliquée.
- Rollback instantané : redéployer le build précédent dans Vercel
  (Deployments → promote).
- Ou `git revert` des commits de la branche puis push.
- `JWT_SECRET` : si rotation effectuée, reprendre l'ancienne valeur pour
  restaurer les sessions.
