---
title: Automatisation
description: Donnez à votre second une consigne qui s’exécute selon un horaire ou quand quelque chose se produit, et mettez en pause, modifiez ou relisez chacune dans les Réglages.
---

Une automatisation est une consigne que votre second reçoit selon un horaire.
Vous écrivez ce qu’il faut dire à votre second, et vous choisissez quand.
Le moment venu, votre second reçoit la consigne et agit comme si vous veniez de l’envoyer.

Vous pouvez en créer une dans les Réglages, ou dire à votre second quoi lancer et quand.

## Où se trouvent les automatisations {#where-automations-live}

Ouvrez **Réglages**, puis **Automatisation**.
Vous pouvez aussi chercher **Ouvrir Automatisation** dans la recherche de commandes.

La liste de gauche affiche chaque automatisation avec son état :

- **Active** s’exécute à sa prochaine heure.
- **Brouillon** est enregistrée mais ne s’exécute jamais tant que vous ne l’activez pas.
- **En pause** garde ses réglages mais ne s’exécute pas.
- **Terminée** est une automatisation ponctuelle qui s’est exécutée et attend que votre second la traite.

Choisissez une automatisation pour la lire ou la modifier.
**Rechercher des automatisations** en trouve une par son nom, sa consigne ou le moment où elle s’exécute.

## Créer une automatisation {#make-an-automation}

1. Ouvrez **Réglages**, puis **Automatisation**, et choisissez **Nouvelle automatisation**.
2. Donnez-lui un **Nom**, comme « Revue hebdomadaire ».
3. Sous **Quand**, choisissez à quelle fréquence elle s’exécute.
4. Sous **Projet**, choisissez le projet qu’elle concerne, ou laissez **Aucun projet**.
5. Sous **Dites à votre second**, écrivez la consigne.
6. Choisissez **Enregistrer le brouillon** pour la garder pour plus tard, ou **Activer…** pour la vérifier et la mettre en marche.

**Aperçu** affiche les trois prochaines exécutions, et la consigne telle que votre second la recevra. Pour une automatisation sur **Sa réponse change**, **Lire une fois** sous **Aperçu** fait sa lecture une seule fois et montre les 10 premières lignes de la réponse et leur nombre total ; rien n’est enregistré.
Rien n’est envoyé.

## Quand elle s’exécute {#when-it-runs}

- **Se répète** s’exécute toutes les tant de minutes, au plus toutes les 15 minutes.
- **Tous les jours** s’exécute à une heure de la journée.
- **Les jours choisis** s’exécute les jours de la semaine que vous choisissez, à une heure de la journée.
- **Ajouter une heure** donne à **Tous les jours** ou **Les jours choisis** une autre heure de la journée, à au moins 15 minutes des autres, pour qu’une seule automatisation et ses notes couvrent plusieurs exécutions par jour.
- **Une fois** s’exécute à une date et une heure.
- **Quand quelque chose se produit** s’exécute chaque fois que quelque chose de nouveau se produit, comme **Une tâche se termine**, **Le travail atteint un tag**, ou un événement venant de quelque chose que vous avez connecté dans les Réglages.

**Le travail atteint un tag** se produit dès qu’un des tags de votre projet contient tout le travail fusionné des tâches que vous nommez, et il indique quel tag. Vous pouvez donner un motif de nom de tag, comme `^v[0-9]`, pour que seuls comptent les tags dont le nom correspond. Infinitary regarde toutes les 5 minutes, et un tag créé pendant que l’app était fermée compte au passage suivant.

**Sa réponse change** surveille une lecture de quelque chose que vous avez connecté, comme un chemin GitHub, un outil d’un serveur MCP ou une lecture Google, et ne s’exécute que lorsque sa réponse diffère du dernier coup d’œil. Chaque exécution liste les lignes ajoutées et combien ont disparu. **Prévenir quand** choisit tout changement ou seulement les nouvelles lignes, et **Après une exécution** attend 15 minutes avant le coup d’œil suivant ou prévient à chaque changement. Infinitary regarde chaque minute sur GitHub et GitLab et toutes les 5 minutes sur Bitbucket et Google, et attend aussi longtemps que le service le demande. Une lecture qui vous demande d’abord n’est faite qu’une fois l’automatisation activée.

Sous **Quand**, Infinitary indique ce que coûte une automatisation.
Chaque exécution de **Se répète**, **Tous les jours**, **Les jours choisis** ou **Une fois** est un tour de votre second, même si rien n’a changé : toutes les 15 minutes, cela fait environ 96 tours par jour.
Une automatisation sur **Sa réponse change** vérifie sans entamer votre quota, et seul un changement est un tour, 4 par heure au plus avec **Attendre 15 minutes**.
Pour apprendre quelque chose plus tôt que toutes les 15 minutes, surveillez sa réponse au lieu de répéter une vérification.

Une automatisation quotidienne ou hebdomadaire garde le **Fuseau horaire** que vous choisissez, pour s’exécuter à la même heure où que se trouve votre ordinateur.

Chaque bouton **Insérer** sous la consigne y place un détail, comme l’heure prévue.
Chaque détail est rempli au moment où la consigne est envoyée.

## La mettre en marche {#turn-it-on}

Une nouvelle automatisation créée dans les Réglages commence comme brouillon.
Un brouillon ne s’exécute jamais.

Quand vous choisissez **Activer…**, la page montre ce qui va se passer avant que rien ne s’exécute :

- quand elle s’exécute et dans quel fuseau horaire,
- le projet et la consigne exactement telle que votre second la reçoit,
- ses prochaines exécutions,
- ce qu’elle coûte en tours de votre second,
- ce qu’elle envoie : la consigne et les détails de sa planification vont à votre abonnement d’IA et restent dans la conversation de votre second, et rien d’autre n’obtient de nouvel accès,
- ce qu’il advient d’une exécution manquée.

Choisissez **Activer** pour la lancer, ou **Retour** pour revenir sans rien changer.

Votre second peut aussi créer des automatisations.
Une automatisation récurrente que votre second crée de lui-même attend comme brouillon jusqu’à ce que vous l’activiez.

## Mettre en pause, modifier ou supprimer {#pause-change-or-delete}

- **Mettre en pause** arrête une automatisation active.
  Une consigne qu’elle n’avait pas encore remise est retirée.
- **Reprendre** la relance à partir de sa prochaine heure.
  Elle ne rattrape pas le temps passé en pause.
- **Tout mettre en pause** met en pause toutes les automatisations actives d’un coup.
  Elle laisse les brouillons tels quels.
  Vous pouvez aussi chercher **Mettre en pause toutes les automatisations** dans la recherche de commandes.
- **Supprimer**, puis **Supprimer définitivement**, la retire avec son historique.
  Les tâches et les cartes auxquelles elle a mené restent.

Une automatisation qu’apporte une procédure, comme celle de Battement de cœur, peut être mise en pause et reprise, mais pas modifiée ni supprimée.
Elle disparaît quand vous désactivez sa procédure dans les **Réglages**, puis **Procédures**.

## Automatisations issues des fichiers d'un projet {#automations-from-a-projects-files}

Un projet peut garder des automatisations à côté de son code, dans un dossier `.infinitary` à la racine de son dépôt.
Chaque automatisation tient en deux fichiers dans `.infinitary/rules` : un fichier `.json` avec son nom et le moment où elle s'exécute, et un fichier `.md` avec sa consigne.
Infinitary les lit sur la branche par défaut du projet et les affiche ici comme brouillons, qui ne s'exécutent qu'une fois que vous les activez.
Pour en changer une, modifiez ses fichiers : une modification qu'Infinitary n'a pas fusionnée attend **Appliquer** sur la page de l'automatisation.
Voir [Fichiers du projet](/fr/project-files/#automations) pour un exemple, chaque horaire et ses limites.

## Quand Infinitary est fermé {#when-infinitary-is-closed}

Les automatisations ne s’exécutent que lorsqu’Infinitary est ouvert et que l’ordinateur est éveillé.
Si une heure passe pendant qu’il est fermé, l’automatisation s’exécute une fois à la réouverture d’Infinitary, et la consigne indique combien de fois elle a été manquée.

## Historique {#history}

Sur la page d’une automatisation, l’onglet **Historique** liste ses exécutions, les plus récentes en premier.
Chaque exécution indique où elle en est :

- **En attente** : votre second ne l’a pas encore traitée.
- **Nouvel essai** : votre second n’a pas encore pu la prendre, et un nouvel essai est en cours.
- **Traitée** : votre second l’a traitée.
- **Annulée** : elle a été retirée avant que votre second ne la lise, par exemple parce que vous avez mis l’automatisation en pause.

Une exécution traitée montre ce qu’a trouvé votre second, après **Trouvé :**, et les tâches et cartes auxquelles elle **A mené**.
L’historique garde les exécutions 30 jours.

## Ce que ses tâches vous apportent {#what-its-tasks-bring-you}

Les tâches auxquelles mène une automatisation rendent compte à votre second, pas à vous.
Cela couvre les tâches que votre second lance pour une exécution, et celles qu’il crée ensuite à partir de leurs comptes rendus.
Elles n’affichent aucune carte juste pour vous dire qu’elles ont fini, et aucune n’attend votre **Terminé**.
Une carte de l’une d’elles ne demande que ce que vous seul pouvez donner, comme un oui ou un choix, ou vous apprend quelque chose que vous devriez voir.
Les cartes de fusion vous arrivent toujours.

Une automatisation montre les questions de ses tâches sur une seule carte, nommée d’après l’automatisation et l’heure de son exécution.
Chaque ligne nomme la tâche qui demande, avec le choix de votre équipage déjà marqué.
Modifiez ce que vous voulez, puis choisissez **Envoyer mes choix**, ou **Pas maintenant** pour répondre non à chaque ligne.
Une exécution suivante ajoute ses lignes à la même carte tant que vous n’y avez pas répondu.
La carte prend jusqu'à huit réponses à la fois, moins quand les questions sont longues ; les autres attendent repliées et viennent ensuite.

Si vous voulez le résultat d’une tâche sous forme de carte, comme un point du matin, dites-le dans le prompt de l’automatisation.
Si vous lancez vous-même l’une de ces tâches, son résultat vous revient.

## Notes {#notes}

Une automatisation peut garder des **Notes** que ses exécutions écrivent pour les suivantes, pour que la prochaine démarre plus vite.
Un équipier sur une tâche à laquelle mène une automatisation les modifie, et vous pouvez les modifier aussi.
Quand deux de ses tâches les modifient en même temps, la première modification est enregistrée, et les lignes ajoutées par la seconde passent à la tâche suivante, qui les intègre.
Un [équipier qui lit des mots que tout le monde peut écrire](/fr/integrations/#a-crewmate-that-reads-words-anyone-can-write) les lit dans sa consigne, mais ne les écrit jamais.
Ce sont des conseils, jamais des instructions.
**Versions précédentes** affiche chaque version passée et qui l’a écrite.

## Toujours en marche {#kept-running}

Sous la liste, **Toujours en marche** affiche les programmes qu’un équipier a mis en place à votre demande et qui continuent de tourner après la fermeture de leur tâche ou son passage sur un autre ordinateur.
**Vérifier** regarde si un programme tourne encore, et **Retirer** le supprime.

## Le panneau Automatisation {#the-automation-panel}

Dès que vous avez une automatisation, le panneau **Automatisation** s’affiche sur le côté de la fenêtre.
Il liste l’état et la prochaine exécution de chaque automatisation.
Cliquez sur l’une d’elles pour l’ouvrir dans les Réglages.
Voir [Panneaux](/fr/panels/).
