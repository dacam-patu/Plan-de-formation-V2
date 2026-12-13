# 📅 Plan de formation — BTS Électrotechnique

Application web pour **créer, consulter, modifier, partager et imprimer** des plans de formation sous forme de calendrier annuel (type diagramme de Gantt), pensée pour le BTS Électrotechnique mais adaptable à toute formation.

> 🌐 **Version 2 : les plans vivent dans une base PostgreSQL hébergée sur votre propre serveur (VPS).**
> Chaque professeur a un compte ; les plans peuvent être publiés (lecture) ou partagés en modification.
> Une connexion Internet est nécessaire.

---

## 🗂️ Structure du dépôt

```
Plan de formation V2/
├── index.html                ← la page
├── app.css                   ← toutes les feuilles de style
├── app.js                    ← toute la logique de l'application
├── seed.js                   ← le plan BTS fourni en exemple (window.SEED)
├── logo.png                  ← logo affiché à la connexion et à l'impression
├── server/                   ← le serveur : API, comptes, droits d'accès
│   ├── app.js                ←   les routes et les règles (qui voit / modifie quoi)
│   ├── index.js              ←   démarrage (connexion PostgreSQL, création des tables)
│   ├── schema.sql            ←   les tables
│   ├── dev.js                ←   essai sur son poste, sans installer PostgreSQL
│   ├── migrer-depuis-supabase.js  ← reprise des données de l'ancienne base
│   ├── courriel.js           ←   envoi des e-mails (lien « mot de passe oublié »)
│   ├── mot-de-passe.js       ←   dépannage : mot de passe provisoire en ligne de commande
│   └── test/                 ←   vérifications de l'API
├── Dockerfile, docker-compose.yml, .env.example   ← installation sur le VPS
├── deployer.sh               ← envoie une nouvelle version sur le VPS
├── tests/                    ← vérifications de l'application (Node, sans dépendance)
├── DEPLOIEMENT-VPS.md        ← installation pas à pas sur le VPS
└── Readme.md                 ← ce document
```

> ⚠️ La page ne fonctionne plus en ouvrant `index.html` directement : elle a besoin du serveur
> (`server/`), qui la sert et lui donne accès à la base.

---

## ✨ Fonctionnalités

### Le tableau
- **Vue calendrier** par année scolaire : semaines en colonnes (groupées par mois et par semestre), matières/domaines en lignes.
- **Deux années** par cursus (1ʳᵉ / 2ᵉ année), avec onglets.
- **Activités** : blocs colorés couvrant une plage de semaines (contenu, séquence, compétence…).
- **Bandes verticales** pour les périodes spéciales (stage, semaine d'intégration, rentrée…), traversant toute la grille.

### Création & édition
- **Assistant « Nouveau plan »** : on choisit l'**année de rentrée** et l'appli **génère le calendrier réel** (vrais numéros de semaine **ISO 8601**, y compris les années à 53 semaines), regroupé par mois et réparti en semestres.
- **Repartir d'un plan existant** : réutilise le contenu d'un ancien plan (activités, bandes, profs) en le replaçant sur le calendrier de la nouvelle rentrée.
- **Édition en place** : double-clic sur un intitulé de ligne pour le renommer ; clic sur une case (mode édition) pour modifier son contenu.
- **Glisser-créer** : en mode édition, glisser sur des cases vides pour créer une activité sur une plage de semaines.
- **Glisser-déplacer** : en mode édition, attraper un bloc à la souris pour le décaler de semaine en semaine.
  Une activité change aussi de ligne si on la déplace verticalement ; une bande, qui traverse toute la
  grille, ne se décale qu'horizontalement. Le bloc garde toujours sa durée et bute sur les extrémités du
  calendrier. La vue défile toute seule quand on approche d'un bord. Un simple clic ouvre toujours l'éditeur :
  le déplacement ne démarre qu'au-delà de quelques pixels.
- **Redimensionner** : tirer le bord gauche ou droit d'un bloc change sa semaine de début ou de fin,
  l'autre bord ne bougeant pas. Un liseré apparaît au survol du bord. Le bloc ne peut ni s'inverser
  ni sortir du calendrier : tiré trop loin, il se réduit à une seule semaine.
- Gestion des lignes (ajouter, renommer, monter/descendre, supprimer, couleur par défaut).
- **Regroupement par mois au plus juste** : une semaine à cheval sur deux mois est rangée dans celui
  où tombe la majorité de ses **jours de classe** (lundi → vendredi), et non dans celui de son jeudi
  (convention ISO). La semaine du lundi 28 septembre 2026, qui compte 3 jours de classe en septembre
  et 2 en octobre, appartient donc à septembre. Les mois sont recalculés au chargement de chaque plan
  dont l'année de rentrée est connue — ce qui corrige aussi les plans saisis à la main.
- **Dates réelles en info-bulle** : survoler un numéro de semaine affiche la période exacte
  (« Semaine 42 — du lundi 14 octobre au dimanche 20 octobre 2024 »). La date se déduit de l'année
  de rentrée du plan ; pour les plans anciens elle est retrouvée dans le libellé de l'année ou dans
  le nom du plan. Si elle reste indéterminable, l'info-bulle affiche simplement le numéro.
- **Vacances pré-remplies (La Réunion)** : l'assistant coche par défaut *Retirer les semaines de vacances*.
  Les semaines retirées proviennent du **calendrier officiel de l'Éducation nationale**
  (open data `fr-en-calendrier-scolaire`, calendrier des **élèves**), de la rentrée 2018 à la rentrée 2026.
  Au-delà, le calendrier n'étant pas encore publié, l'assistant le signale et conserve toutes les semaines.
- **Gestion des semaines** (⋯ → *Semaines de l'année*) : retirer les semaines non travaillées et les remettre.
  Un bouton **🏖️ Décocher les vacances (La Réunion)** fait le travail en un clic sur un plan existant.
  Les activités sont recalées automatiquement, et l'appli annonce à l'avance combien d'éléments perdraient
  toutes leurs semaines. Les semaines *à cheval* sur des vacances sont signalées mais jamais retirées d'office.

### Mise en forme
- **Couleurs** : 54 teintes prédéfinies + sélecteur de couleur libre ; contraste automatique du texte (blanc/foncé).
- **Police & taille** : réglage **global** (tout le tableau) et **par activité**. La taille choisie est réduite toute seule (9 au minimum) quand un mot ne tient pas dans la case, et revient dès que la colonne est élargie. Une activité peut aussi être mise **en gras**.
- **Dimensions** : largeur des colonnes réglable **colonne par colonne** (glisser le bord d'un en-tête de semaine) et hauteur des lignes ajustable ; double-clic = valeur par défaut.
- **Zoom** de l'ensemble.

### Référentiels BTS et Bac pro MELEC
- **BTS Électrotechnique** : compétences C1 à C18 et tâches T 1.1 à T 8.5.
- **Bac pro MELEC** (réforme 2024) : compétences C1 à C13 avec leur épreuve (E2, E31, E32), tâches T 1-1 à T 5-3,
  et compétences communes CC1 à CC9 de la seconde TNE.
- Le référentiel dépend du plan : MELEC pour un nouveau cursus de 3 ans ou un plan dont le nom contient « MELEC » ou « Bac pro », BTS sinon.
- Compétences et tâches s'attachent à chaque activité.
- Cocher une tâche **propose automatiquement** les compétences qui lui sont liées.
- Les codes s'affichent en badges sur les blocs du tableau.

### Professeurs
- **Importer une liste** de professeurs (coller une liste ou fichier `.txt` / `.csv`), chacun avec sa couleur.
  Une ligne = une personne : un fichier de tableur `NOM;Prénom;e-mail` donne « NOM Prénom », et son adresse e-mail
  est gardée (modifiable sous le nom) pour pouvoir l'inviter. Réimporter le même fichier ne crée pas de doublon.
  Un bouton permet de vider la liste pour recommencer un import.
- **Affecter** un ou plusieurs professeurs à chaque activité **ou** bande (co-enseignement possible).
- **Pastilles d'initiales** affichées sur les cases.
- **Filtre par professeur** : met en évidence uniquement ses créneaux (la 1ʳᵉ ligne « Systèmes/Projets » reste toujours visible comme référence).

### Comptes, partage et droits
- **Connexion par e-mail / mot de passe**, deux rôles : *Professeur* et *Admin*.
- **Mot de passe oublié** : un lien à usage unique, valable 1 heure, est envoyé par e-mail.
  La boîte d'envoi se règle dans le panneau admin (rubrique *Messagerie*).
- **⋯ (à côté du nom du plan) → Partage et droits** :
  - **Publier** : tous les comptes voient le plan, **en lecture seule**, et peuvent le dupliquer ;
  - **Rôle de chaque collègue**, réglé plan par plan :
    - *Lecteur* : consulte le plan (même privé), sans rien modifier ;
    - *Contributeur* : ne crée, modifie ou supprime que les séquences et bandes où il est le professeur.
      Il est reconnu par son adresse e-mail dans la liste **Professeurs** du plan ;
    - *Éditeur* : modifie tout le contenu (séquences, bandes, professeurs, police), mais ni les semaines, ni les lignes, ni le nom du plan ;
    - *Responsable* : peut tout faire, y compris semaines, lignes, partage, publication et suppression.
  - Le créateur d'un plan et les administrateurs en sont responsables d'office.
- Un plan où vous avez reçu un rôle affiche le badge **👥 Votre rôle : …**.
- **Panneau admin** (⋯ → *Administration*) : liste des comptes, rôle *Professeur* ou *Admin*, logo de l'établissement, messagerie.
- Un professeur consulte les plans publiés et peut créer les siens (plan vierge, modèle, ou **copie** d'un plan).
  Son plan reste privé tant qu'il ne le publie pas.
- **Nouveau plan sur 1, 2 ou 3 ans** : 2 ans pour un BTS, 3 ans pour un bac pro (Seconde TNE, Première MELEC,
  Terminale MELEC), avec un modèle de lignes « Bac pro MELEC » (pôles d'activités, compétences, unités générales).
- **Inviter des collègues** (panneau admin) : cocher les professeurs du plan ouvert (ou ajouter d'autres adresses),
  relire le message, puis l'envoyer. Les adresses déjà inscrites ne sont pas relancées ; les réponses reviennent à l'admin.
- Sur une base neuve, **le premier compte créé est administrateur**.
- Les droits sont appliqués **par le serveur** (`server/app.js`, `server/droits.js`) : ils ne peuvent pas être contournés depuis le navigateur.
  Pour un contributeur ou un éditeur, le serveur repart de la version en base et n'y reporte que ce que le rôle autorise.

### Bibliothèque de blocs
- **Enregistrer** un bloc (contenu + couleur + police + taille) pour le **réutiliser** dans n'importe quel plan.
- **Insérer** un bloc enregistré en un clic, **gérer** (renommer/supprimer) la bibliothèque.
- ⚠️ La bibliothèque est propre à **votre navigateur** (elle n'est pas encore partagée en base).

### Export & impression
- **Excel (.xlsx)** généré côté client (sans bibliothèque externe) : cellules fusionnées, couleurs, professeurs affectés.
- **Impression / PDF sur A3 paysage** : une page par année, tableau **automatiquement mis à l'échelle pour tenir sur la feuille**, avec en-tête (logo, nom du plan, année, date) et conservation des couleurs.
- **Export / Import JSON** (un plan, ou tous les plans + la bibliothèque).

---

## 💾 Comment les données sont enregistrées

Les plans sont **en base** (PostgreSQL, sur le VPS), pas dans le fichier. L'enregistrement est automatique, et protégé par trois garde-fous :

| Situation | Ce qui se passe |
|---|---|
| Vous modifiez puis changez de plan aussitôt | Le plan modifié est bien celui qui part en base. |
| Le réseau coupe | Le témoin passe **🔴 Non enregistré**. Votre travail est gardé dans le navigateur et **renvoyé tout seul** dès le retour du réseau. |
| Vous fermez l'onglet avec des modifications en attente | Le navigateur vous prévient ; au pire, la prochaine connexion vous propose de **reprendre les modifications retrouvées**. |
| Un collègue a enregistré le même plan entre-temps | L'appli **refuse d'écraser en silence** et vous demande d'arbitrer : garder sa version, ou imposer la vôtre. |
| La base est injoignable au démarrage | L'appli le dit clairement au lieu d'afficher un compte vide (pour éviter que vous recréiez des doublons). |

Le témoin en haut de l'écran indique l'état : **🟢 Enregistré**, **🟠 Enregistrement…**, **🔴 Non enregistré**, **⚪ Lecture seule**.

> 💡 **Conseil** : faites tout de même de temps en temps `Exporter → Sauvegarde JSON (tous les plans)`.
> C'est votre copie hors ligne, utile en cas de suppression accidentelle.

---

## 🚀 Mise en service

**Sur le VPS** — l'application est installée dans `/opt/plan-de-formation` (PostgreSQL + serveur, derrière le Traefik de Dokploy).
Tout est décrit dans **[`DEPLOIEMENT-VPS.md`](DEPLOIEMENT-VPS.md)** : nom de domaine, **reprise des données de Supabase**, sauvegardes, dépannage.

Pour envoyer une nouvelle version :

```bash
./deployer.sh        # lance les tests, envoie les fichiers, relance l'application (la base n'est pas touchée)
```

**Sur son poste, pour essayer** — aucune base à installer :

```bash
cd server && npm install && npm run dev     # http://localhost:8765
```

---

## 🧪 Vérifications automatiques

```bash
node tests/run.js                 # l'application
cd server && npm install && npm test   # l'API
```

- **Application** : aucune dépendance. `app.js` est chargé dans Node avec un DOM minimal et un faux serveur ; les tests couvrent l'enregistrement (file d'attente, cache de secours, verrou anti-écrasement) et le recalage des activités quand on retire ou rajoute des semaines.
- **API** : le vrai code du serveur tourne sur un PostgreSQL embarqué en mémoire. Les tests vérifient surtout les **droits** (plan privé invisible, lecture seule d'un plan publié, les quatre rôles sur un plan, réservé admin) et le verrou anti-écrasement.

---

## ⚙️ Détails techniques

- **Page** : HTML + CSS + JavaScript « vanilla », aucun build, aucune librairie externe.
- **Serveur** : Node.js sans framework, trois dépendances (`pg`, `bcryptjs`, `nodemailer`). Il sert la page et l'API `/api/…` sur la même adresse.
- **Base** : PostgreSQL. Tables `users`, `sessions`, `password_resets`, `plans` (le plan entier en `jsonb`), `plan_editors`, `app_settings`.
- **Comptes** : mots de passe hachés (bcrypt) ; session par cookie `HttpOnly` de 30 jours ; 10 essais de connexion ratés bloquent l'adresse un quart d'heure.
- **Anti-écrasement** : `plans.updated_at` sert de numéro de version ; l'enregistrement n'aboutit que si la ligne porte encore la version lue au chargement.
- **Cache de secours** : `localStorage`, clé `pdf_v2_cache` (vidée dès confirmation en base). Préférences dans `pdf_v2_prefs`.
- **Calendrier** : numéros de semaine **ISO 8601** calculés à partir des dates réelles.
- **Export Excel** : générateur OOXML maison (écriture ZIP + CRC32 en JS, styles, fusions).
- **Impression** : `@page { size: A3 landscape }` + mise à l'échelle calculée, une page par année.
- **Compatibilité** : navigateurs modernes (Chrome / Edge recommandés pour l'impression).

---

## 📄 Licence / Auteur

Projet personnel — **David CAMALON**. Réutilisation et adaptation libres pour un usage pédagogique.

## Progression pédagogique (vue réservée à l'équipe)

Le plan de formation reste le document de communication. L'interrupteur **🗓 Plan / 📈 Progression**
(sous la barre du haut) ouvre le document de travail de l'équipe :

- **Séquences** : une fiche par case de la ligne de référence du plan (par défaut « Thématiques »,
  modifiable en haut à droite). On y note l'objectif, les savoirs nouveaux, les trois évaluations,
  la remédiation, les ajustements après bilan, et le **niveau attendu** (1 à 4) de chaque compétence
  que le plan prévoit sur ces semaines.
- **Synthèse des compétences** : le tableau compétences × séquences. Un clic sur une case fait
  défiler le niveau ; un niveau plus bas qu'à la séquence précédente est signalé.

La progression est rangée dans le plan (`plan.progression`), donc enregistrée, sauvegardée et exportée
en JSON avec lui. Elle suit le plan : déplacer ou renommer une case déplace ou renomme sa séquence.

Qui la voit : le créateur du plan, les administrateurs et les comptes qui ont un rôle sur le plan
(lecteur compris, en lecture seule). Un compte qui ne voit le plan que parce qu'il est publié ne la
reçoit pas : le serveur la retire de sa réponse (`server/droits.js`). Code : `progression.js`.
