# Mes applis — dépôt F-Droid

Dépôt F-Droid privé (https://apps.menur4.fr) qui regroupe les applis Android maison.
Ce dépôt ne contient **aucun code d'application** : seulement la configuration du dépôt, son site et la CI de publication.

## Comment ça marche

1. Une appli publie une release GitHub avec son APK signé (dans son propre dépôt).
2. Elle prévient ce dépôt (`repository_dispatch`, type `app-published`).
3. `.github/workflows/publish.yml` récupère les dernières APK de chaque appli listée dans `apps.json`
   (`scripts/collect.sh`), construit et signe l'index (`build.sh`, fdroidserver), puis déploie sur Cloudflare Pages.

## Ajouter une appli

1. Ajouter une entrée dans `apps.json` (`id` = applicationId, `repo` = dépôt source, filtre de release, nombre de versions gardées, chemin du fichier de nouveautés).
2. Créer `metadata/<applicationId>.yml` (catégorie, nom, licence) et, si besoin, `metadata/<applicationId>/fr-FR/` (titre, descriptions, icône, captures).
3. Dans le dépôt de l'appli, ajouter à la fin de son workflow de release :

```yaml
      - name: Prévenir le dépôt F-Droid
        env:
          GH_TOKEN: ${{ secrets.APPS_DISPATCH_TOKEN }}
        run: gh api repos/menur4/apps/dispatches -f event_type=app-published
```

`APPS_DISPATCH_TOKEN` : jeton GitHub autorisé à écrire sur `menur4/apps` (permission « Contents » en écriture, ou scope `repo`).

## Secrets de ce dépôt

| Secret | Rôle |
|---|---|
| `FDROID_KEYSTORE_BASE64` | Keystore PKCS12 qui signe l'index du dépôt (alias `apps`). **Toujours la même clé** : la changer casse l'abonnement de tous les clients. |
| `FDROID_KEYSTORE_PASSWORD` | Son mot de passe |
| `CLOUDFLARE_API_TOKEN` | Déploiement Cloudflare Pages (projet `menur4-apps`) |
| `APPS_READ_TOKEN` | Lecture des releases des dépôts sources (dont les privés) |

Variables du projet Cloudflare Pages : `REPO_USER`, `REPO_PASSWORD`, `REPO_ACCOUNTS` (accès), et optionnellement `INVITE_PACKAGE` (appli proposée au téléchargement direct sur la page d'invitation ; par défaut la première).

## Important : signature des applis

Les APK doivent être signées avec une clé **stable** propre à chaque appli. Une appli installée depuis le Play Store
(re-signée par Google) ne se met pas à jour depuis ce dépôt, et inversement : changer de canal impose de désinstaller.
