---
title: Fichiers du projet
description: Gardez les automatisations, les procédures, les panneaux et certains réglages d’un dépôt à côté de son code, dans un dossier .infinitary, pour que tous ceux qui y travaillent les partagent.
---

Un dépôt peut garder certains de ses propres réglages, ses automatisations, ses procédures et ses panneaux à côté de son code, dans un dossier `.infinitary` à sa racine.
Tous ceux qui ajoutent le dépôt à Infinitary partagent alors ses réglages, ses automatisations, ses procédures et ses panneaux, et une modification de ceux-ci est relue et fusionnée comme toute autre modification.
Infinitary lit le dossier uniquement sur la branche par défaut du dépôt : une modification sur une autre branche, ou pas encore enregistrée dans un commit, ne change rien.
Un fichier peut décrire un réglage, une automatisation, une procédure ou un panneau, mais jamais approuver quoi que ce soit à votre place : une nouvelle automatisation, une nouvelle procédure ou un nouveau panneau attend que vous l’activiez.

## Le dossier {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
  runbooks/
    release/
      runbook.json
      firstmate.md
  panels/
    deploys/
      manifest.json
      panel.tsx
```

- `settings.json` définit les réglages propres au dépôt.
- Chaque automatisation est une paire de fichiers dans `rules` : un fichier `.json` avec son nom et le moment où elle s’exécute, et un fichier `.md` avec sa consigne.
- Chaque dossier dans `runbooks` est une procédure du projet.
- Chaque dossier dans `panels` est un panneau du projet.

Infinitary ne lit aucun autre fichier du dossier, et nomme sur la page du projet tout autre fichier qu’il y trouve.
Chaque fichier est facultatif, et chaque fichier hors de `runbooks` et `panels` contient au plus 64 Ko de texte.

## Réglages {#settings}

`settings.json` peut définir quatre des réglages de la page d’un projet dans **Réglages → Projets**.
Chacun est facultatif :

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` est le **Périmètre** du projet : le travail qui lui revient, tel que votre second le lit, en au plus 4 000 caractères.
- `rigor` est son **Soin** : `quick`, `standard` ou `reviewed`, pour **Rapide**, **Par défaut** ou **Minutieux**.
  Les nouvelles tâches du projet commencent avec ce soin.
- `requireChecks` est **Exiger les vérifications des demandes de tirage**.
  `false` indique que le dépôt n’exécute aucune vérification sur ses demandes de tirage, donc ses modifications sont fusionnées sans attendre de vérifications.
- `workingBranch` est sa **Branche de travail** : la branche d’où part le nouveau travail et où il va.
  Le fichier lui-même reste lu sur la branche par défaut.

Un réglage que le fichier nomme apparaît sur la page du projet avec le fichier et la version dont il vient, et ne change que dans le fichier.
Un réglage que le fichier omet reste modifiable dans les Réglages, et retirer un réglage du fichier rend la valeur que les Réglages ont gardée.
Dans un projet de plusieurs dépôts, le fichier de chaque dépôt ne définit que les réglages de ce dépôt.

## Automatisations {#automations}

Chaque automatisation tient en deux fichiers du même nom, sa clé : des lettres minuscules et des chiffres en mots reliés par des traits d’union, comme `weekly-tidy`, en au plus 64 caractères.

`rules/weekly-tidy.json` donne son nom, en au plus 80 caractères, et le moment où elle s’exécute :

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Weekly tidy",
  "when": {
    "kind": "weekly",
    "days": ["monday"],
    "times": ["09:00"],
    "timeZone": "Europe/Berlin"
  }
}
```

`rules/weekly-tidy.md` est sa consigne, telle que votre second la reçoit :

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` prend l’un de quatre types, les mêmes horaires que propose **Configuration**, sauf **Quand quelque chose se produit** :

| Type | Champs | Exemple |
| --- | --- | --- |
| `every` | `minutes`, au moins 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`, et un `timeZone` facultatif | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times`, et un `timeZone` facultatif | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, une date et une heure avec son décalage | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Les heures s’écrivent sur 24 heures, comme `"17:30"`, et deux heures d’une même journée sont espacées d’au moins 15 minutes.
- Les jours s’écrivent en anglais et en minuscules, de `"sunday"` à `"saturday"`.
- `timeZone` est un nom comme `"America/New_York"`.
  Sans lui, une automatisation quotidienne ou hebdomadaire s’exécute dans le fuseau horaire de l’ordinateur où vit votre second.

Infinitary affiche chaque automatisation dans **Réglages → Automatisation** avec le fichier et la version dont elle vient.
Une nouvelle commence comme brouillon et ne s’exécute qu’une fois que vous l’activez, comme toute automatisation (voir [La mettre en marche](/fr/automation/#turn-it-on)).
**Configuration** affiche son nom, ses horaires et sa consigne sans les modifier : modifiez plutôt ses fichiers.
Vous pouvez toujours la mettre en pause et la reprendre.
Pour la supprimer, retirez ses deux fichiers de la branche par défaut.

## Procédures {#runbooks}

Chaque dossier dans `runbooks`, comme `runbooks/release/`, est une procédure pour le projet auquel appartient le dépôt.
Elle s’écrit comme toute procédure que vous créez (voir [Créer les vôtres](/fr/runbooks/#make-your-own)) : un `runbook.json` dont l’`id` est le nom du dossier, et les fichiers qu’il nomme.
Un dossier de procédure contient au plus 400 fichiers et 8 Mo.
Un dépôt apporte au plus 20 procédures.

Une procédure venue d’un dépôt ne guide que son propre projet : son `runbook.json` ne peut donc nommer ni `wakes`, ni `offers`, ni `startsOff`, ni `projects`, ni `naming`.
Il peut nommer une procédure intégrée dans `replaces` : tant que la vôtre est activée, cette procédure intégrée ne guide personne dans ce projet, et guide toujours vos autres projets.
Les panneaux qu’il nomme s’affichent dans ce projet tant que la procédure est activée, et sa carte dit ce que chacun lit et fait.

Une nouvelle procédure arrive désactivée et ne guide personne.
Activez-la dans **Réglages → Procédures**, sous **De vos projets**, puis choisissez **L’ajouter** sur la carte qui nomme le dépôt, la version, ce à quoi elle accède et toute procédure intégrée qu’elle désactive.
Infinitary garde une copie de cette version, et seule la copie guide quelqu’un : votre second, et l’équipage des tâches de ce projet.

## Panneaux {#panels}

Chaque dossier dans `panels`, comme `panels/deploys/`, est un panneau pour le projet auquel appartient le dépôt.
Il contient un `manifest.json` et un `panel.tsx`, comme tout panneau ajouté, sans `name` ni `version`, puisque le dépôt en est l’auteur et que chaque commit en est une version.
Un dossier de panneau ne peut pas contenir de `server.ts` : un panneau venu d’un projet n’exécute aucun code à lui dans Infinitary, et le dossier est nommé sur la page du projet.
Un dépôt apporte au plus 20 panneaux, et le nom d’un dossier est fait de mots en minuscules reliés par des traits d’union.

Un nouveau panneau arrive désactivé et ne s’affiche nulle part.
Activez-le dans **Réglages → Panneaux**, sous **De vos projets**, puis choisissez **L’ajouter** sur la carte qui nomme le dépôt, la version, et ce que le panneau lit, les services qu’il joint, s’il déplace des tâches et les réglages qu’il modifie.
Infinitary garde une copie de cette version, ne l’affiche que dans ce projet, et garde ce que vous avez accepté.
Voir [Les panneaux de vos projets](/fr/panels/#panels-from-your-projects) pour la façon dont il s’affiche.

## Quand une modification s’applique {#when-a-change-takes-effect}

- Une modification qu’Infinitary a fusionnée s’applique dès qu’elle est sur la branche par défaut, que vous ayez cliqué sur sa carte de fusion ou qu’elle ait été fusionnée d’elle-même, comme le permettent les réglages de votre projet ou une consigne.
  Si elle y arrive depuis votre branche de travail en un seul commit écrasé, elle attend **Appliquer** à la place.
  Elle attend aussi **Appliquer** si l’hébergeur du projet a fusionné des commits poussés après l’approbation de la fusion.
- Toute autre modification attend, comme celle qu’une autre personne a fusionnée en dehors d’Infinitary, ou celle poussée directement sur la branche par défaut.
  La page du projet, ou celle de l’automatisation, affiche **Avant**, **Après** et **Appliquer**, et garde ce que vous avez approuvé jusqu’à ce que vous choisissiez **Appliquer**.
- Quand vous ajoutez un dépôt dont le dossier définit déjà quelque chose, ses réglages attendent **Appliquer**, ses automatisations arrivent comme brouillons et ses procédures arrivent désactivées.
- Une procédure suit la même règle : une modification qui vous attend affiche chaque fichier modifié sous **De vos projets** dans **Réglages → Procédures**, avec **Avant**, **Après** et **Appliquer**, et la version que vous avez ajoutée continue de guider jusqu’à ce que vous choisissiez **Appliquer**.
- Un panneau suit la même règle, tant que la nouvelle version ne lit et ne fait rien de plus que ce que vous avez accepté.
  Une version qui en demande plus ne s’applique jamais par une fusion : la version que vous avez ajoutée continue de s’afficher, son point dit qu’une version plus récente en demande plus, et **Autoriser** à cet endroit ou dans **Réglages → Panneaux** affiche de nouveau la carte.
- Déplacer un dépôt vers un autre projet y désactive ses procédures et ses panneaux jusqu’à ce que vous les ajoutiez de nouveau, et retirer le dépôt les arrête aussitôt et supprime les données enregistrées de ses panneaux.

Avant que vous fusionniez une modification du dossier, sa carte de fusion dit ce que fait la fusion, comme « La fusion règle le soin de ce dépôt sur Minutieux. »

## Ce qui reste dans les Réglages {#what-stays-in-settings}

Un fichier ne peut jamais activer une automatisation, approuver du travail ni élargir ce que quiconque peut faire.
Les étiquettes, **Où vont les modifications**, **Demander avant de fusionner**, **Afficher une note quand un travail fusionne seul**, **Cartes de décision**, la limite de coût, les secrets, l’ordinateur sur lequel tourne un projet et **S’exécute dans** restent dans les Réglages.
Un fichier qui nomme l’un d’eux n’est pas utilisé, et la page du projet nomme le réglage qu’il a tenté de définir.

## Quand un fichier pose problème {#when-a-file-has-a-problem}

Un fichier qu’Infinitary ne peut pas utiliser, par exemple parce qu’il n’est pas du JSON valide, nomme un réglage inconnu, a un fichier d’automatisation sans son partenaire, a une consigne vide ou s’exécute plus souvent que toutes les 15 minutes, est nommé sur la page du projet dans **Réglages → Projets**, avec la version qu’Infinitary a lue.
Votre second vous le dit aussi dans une note, une fois pour chaque version qui pose problème.
Un problème ne retient que son propre fichier : une automatisation garde sa dernière version appliquée, les réglages gardent la leur, et tout le reste du dossier s’applique toujours.

## Vérifier un fichier pendant que vous l’écrivez {#check-a-file-as-you-write-it}

Un éditeur qui comprend JSON Schema, comme Visual Studio Code, vérifie un fichier et suggère ses champs quand le fichier nomme son schéma dans `$schema` :

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` pour `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` pour le fichier `.json` de chaque automatisation
- `https://docs.getinfinitary.com/schemas/project-runbook.schema.json` pour le `runbook.json` de chaque procédure

## Pour la suite {#next}

- [Projets](/fr/projects/) : ajouter un projet et choisir comment ses modifications sont fusionnées.
- [Automatisation](/fr/automation/) : exécuter une consigne selon un horaire.
