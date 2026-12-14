# 🖥️ Plan de formation sur le VPS

L'application et sa base de données tournent **sur le VPS** (`72.62.250.136`) : plus de Supabase,
plus de mise en pause. Elle est installée **à côté de Dokploy**, sur le même modèle que
`inventaire-melec` : un dossier dans `/opt`, des conteneurs branchés sur le réseau de Traefik.

| Conteneur | Rôle |
|---|---|
| `plan-formation-db`  | PostgreSQL 16 — comptes, plans, partages. Aucun port ouvert : seule l'application lui parle. |
| `plan-formation-app` | Le serveur Node : il sert la page **et** l'API, et applique les droits d'accès. |

Le HTTPS est fait par **Traefik** (celui de Dokploy), comme pour les autres sites du VPS.

```
/opt/plan-de-formation/
├── src/                 ← les fichiers de l'application + docker-compose.yml + .env (mot de passe de la base)
├── sauvegardes/         ← une copie de la base par nuit, 30 jours conservés
├── sauvegarder.sh       ← lancé chaque nuit à 2 h 40 (/etc/cron.d/plan-de-formation)
└── mettre-a-jour.sh     ← reconstruit et relance l'application
```

---

## Mettre l'application à jour

Depuis ce dossier, sur le poste de travail (Git Bash) :

```bash
./deployer.sh
```

Le script envoie les fichiers sur le VPS puis relance l'application. **La base n'est pas touchée.**

## Adresse : https://plan.mypatuelec.cloud

Traefik lit ses routes dans `/etc/dokploy/traefik/dynamic/`. Celle de l'application est
`/etc/dokploy/traefik/dynamic/plan-formation.yml` : elle envoie `plan.mypatuelec.cloud` vers
`http://plan-formation-app:3000`.

L'ancienne adresse `plan2.mypatuelec.cloud` ne sert plus l'application : le même fichier la **renvoie**
vers `plan.mypatuelec.cloud`, pour que les favoris et les anciens liens ne tombent pas sur une erreur.
Pour la couper tout à fait, retirer du fichier les deux routeurs `plan-formation-ancienne-adresse…` et le
bloc `middlewares`.

Les deux anciennes versions, qui étaient des applications Dokploy, ont été supprimées le 7 décembre 2026 :
la V1 (plans gardés dans le navigateur, dépôt GitHub `plan-de-formation`) et la V2 Supabase
(commit `69a3147` de ce dépôt).

- **Changer d'adresse** : modifier les lignes `rule:` des deux premiers routeurs du fichier. Le domaine doit
  d'abord pointer sur le VPS (enregistrement DNS de type **A** vers `72.62.250.136`) ; Traefik demande
  le certificat HTTPS tout seul à la première visite.

## Reprendre les données de Supabase (fait le 7 décembre 2026)

> Cette section est gardée pour mémoire : la reprise a été faite (1 compte, 3 plans, le logo).

À faire **le plus tôt possible** : tant que ce n'est pas fait, personne ne retrouve ses plans.
Si quelqu'un a déjà recréé son compte sur la nouvelle base (même e-mail), ce compte est gardé avec son
nouveau mot de passe et ses anciens plans lui sont rattachés.

1. Dans Supabase : si le projet est en pause, cliquer **Restore project**. Puis **Connect → Session pooler**
   et copier l'adresse `postgresql://postgres.xxxx:[MOT-DE-PASSE]@…pooler.supabase.com:5432/postgres`
   (le mot de passe est celui de la base, choisi à la création du projet).
2. Sur le VPS :

```bash
cd /opt/plan-de-formation/src
docker compose run --rm \
  -e SUPABASE_DB_URL='postgresql://postgres.xxxx:MOTDEPASSE@aws-0-eu-west-3.pooler.supabase.com:5432/postgres' \
  app node server/migrer-depuis-supabase.js
```

Le script recopie les comptes, les plans, les partages et le logo, puis affiche le décompte.
**Les mots de passe sont conservés** : chacun se connecte comme avant, et les administrateurs le restent.
Il peut être relancé sans risque (ce qui est déjà recopié est laissé tel quel).

## Mot de passe oublié (e-mail)

L'écran de connexion propose **« Mot de passe oublié ? »** : la personne saisit son adresse et reçoit un lien,
valable 1 heure et utilisable une seule fois, pour choisir un nouveau mot de passe.

Les e-mails partent de la boîte réglée dans l'application : **⋯ → Administration → Messagerie**
(serveur, port, adresse, mot de passe de la boîte, et un bouton pour s'envoyer un e-mail d'essai).
Elle est réglée sur la même boîte Hostinger que l'application `inventaire-melec`
(`dacamalon@mypatuelec.cloud`, `smtp.hostinger.com`, port 465).

- Si le mot de passe de cette boîte change chez Hostinger, il faut le ressaisir dans **Administration**
  (et dans l'inventaire), sinon plus aucun lien ne part.
- Tant que la messagerie n'est pas réglée, le lien « Mot de passe oublié ? » n'apparaît pas.
- Les liens pointent vers l'adresse du site au moment où l'admin a enregistré la messagerie :
  après un changement d'adresse, rouvrir Administration et cliquer **Enregistrer**.

## Inviter des collègues

**⋯ → Administration → Inviter des collègues** : cocher les professeurs du plan ouvert (leur adresse vient de
la fenêtre **Professeurs**, où elle se saisit sous le nom ou s'importe avec le fichier `NOM;Prénom;e-mail`),
ajouter au besoin d'autres adresses, relire l'objet et le message, puis envoyer. Les e-mails partent de la
boîte de la messagerie ; les réponses des collègues arrivent à l'adresse du compte admin qui a envoyé.
Les adresses qui ont déjà un compte ne sont pas relancées, et 50 adresses au plus partent par envoi.

## Comptes

- Sur une base neuve, **le tout premier compte créé devient administrateur**.
- Les suivants sont *Professeur* ; l'admin change les rôles dans **⋯ → Administration**.

---

## Dépannage (sur le VPS, en SSH)

| Besoin | Commande |
|---|---|
| État des conteneurs | `cd /opt/plan-de-formation/src && docker compose ps` |
| Journaux | `docker logs -f plan-formation-app` |
| Console SQL | `docker exec -it plan-formation-db psql -U plandeformation plandeformation` |
| Redonner le rôle admin | dans la console SQL : `update users set role='admin' where email='vous@exemple.fr';` |
| Mot de passe oublié, si l'e-mail ne marche pas | `docker exec plan-formation-app node server/mot-de-passe.js lui@exemple.fr` — affiche un mot de passe provisoire à transmettre |
| Sauvegarde immédiate | `/opt/plan-de-formation/sauvegarder.sh` |
| Restaurer une sauvegarde | `gunzip -c /opt/plan-de-formation/sauvegardes/FICHIER.sql.gz \| docker exec -i plan-formation-db psql -U plandeformation plandeformation` |

> 💾 Les sauvegardes sont **sur le même VPS** que la base. Pensez à en copier une ailleurs de temps en temps :
> `scp root@72.62.250.136:/opt/plan-de-formation/sauvegardes/plan_*.sql.gz .`

> 📎 **Pièces jointes des scénarios** : elles ne sont **pas** dans la base, mais dans le volume Docker `plan-formation_fichiers` (monté sur `/data/fichiers` dans le conteneur). La sauvegarde nocturne ne copie que la base : pour sauvegarder aussi les fichiers, ajouter dans `sauvegarder.sh` une archive du volume, par exemple :
> `docker run --rm -v plan-formation_fichiers:/f:ro -v /opt/plan-de-formation/sauvegardes:/s alpine tar czf /s/fichiers_$(date +%Y%m%d).tar.gz -C /f .`

---

## Réinstaller de zéro (autre VPS)

Il faut Docker et un Traefik sur un réseau `dokploy-network` (ce que fait l'installation de Dokploy).

```bash
mkdir -p /opt/plan-de-formation/src      # puis y copier les fichiers (./deployer.sh le fait)
cd /opt/plan-de-formation/src
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env && chmod 600 .env
docker compose up -d --build
```

Les tables sont créées toutes seules au premier démarrage (`server/schema.sql`).
