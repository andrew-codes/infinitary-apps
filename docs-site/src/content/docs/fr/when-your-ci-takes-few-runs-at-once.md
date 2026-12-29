---
title: Quand votre CI accepte peu d’exécutions à la fois
description: Limitez les exécutions des vérifications d’un projet à ce que ses exécuteurs peuvent prendre, dans ses propres fichiers de CI, et voyez comment Infinitary lit une exécution qui attend dans cette file.
---

Chaque équipier qui pousse une branche, et chaque lot de changements que vous avez approuvés, lance une exécution des vérifications de votre projet.
Quand votre CI a peu d’exécuteurs, ces exécutions peuvent s’accumuler et se ralentir les unes les autres.
Infinitary ne fixe aucune limite de son côté : la limite se trouve dans les fichiers de CI de votre projet, où votre CI l’applique à tout le monde, humains compris.
Cette page donne les lignes pour GitHub Actions, GitLab CI et Bitbucket Pipelines.

## Comment Infinitary lit une exécution en attente {#how-infinitary-reads-a-waiting-run}

Une exécution que votre CI retient jusqu’à la fin d’une autre se lit comme en attente dans la file de sa CI, et non comme en cours.
La ligne des vérifications de la tâche, les Vérifications de la carte de fusion, le panneau Lots et ce que lit l’équipage le disent tous, avec la durée d’attente, par exemple « en attente dans la file de sa CI depuis 40 min ».
Le changement d’un équipier est suivi pendant deux heures tant que ses vérifications tournent.
Le temps que son exécution attend pendant qu’une autre exécution du même projet tourne ne compte pas dans ces deux heures, si bien qu’une longue file ne met pas fin au suivi avant que l’exécution démarre.
Quand rien d’autre du projet ne tourne, l’attente compte comme d’habitude : une exécution qu’aucune machine ne prend jamais met quand même fin au suivi au bout de deux heures, et l’équipier apprend qu’elle n’a jamais démarré.
Tout suivi prend fin 24 heures après son début, quelle que soit la durée d’attente de son exécution.
Quand un suivi prend fin avant que ses vérifications soient terminées, l’équipier apprend combien de temps son exécution a attendu dans la file, à part du temps pendant lequel elle a tourné.
Les lots ne changent pas : ils se forment, s’exécutent et fusionnent comme avant, et l’exécution d’un lot attend son tour dans la même file.

## GitHub Actions {#github-actions}

Ajoutez un bloc `concurrency` au workflow qui lance vos vérifications.
Le premier groupe arrête une version remplacée de la même branche : quand un équipier pousse à nouveau, l’exécution de l’ancienne version est annulée.
Le second groupe, sur le job, laisse passer une exécution lourde à la fois et fait attendre les autres dans l’ordre.
Les lots utilisent des branches dont le nom commence par `infinitary-batch/`, si bien qu’un lot a sa propre place et n’attend jamais derrière l’exécution d’une tâche.

```yaml
concurrency:
  # stop a replaced version of the same branch
  group: ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.head_ref || github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  test:
    concurrency:
      # one heavy run at a time; the batch in its own place
      group: heavy-${{ startsWith(github.head_ref || github.ref_name, 'infinitary-batch/') && 'batch' || 'other' }}
      queue: max
```

Écrivez le nom de votre branche par défaut à la place de `main`, pour qu’une exécution sur cette branche ne soit jamais annulée.
Avec `queue: max`, jusqu’à 100 exécutions attendent dans un groupe et démarrent dans leur ordre d’arrivée.
Pour une seule exécution à la fois sans place réservée aux lots, donnez au groupe du job un nom fixe, comme `heavy`.
Une exécution annulée quitte la file, et la suivante démarre.
Ces lignes ont été exécutées telles quelles sur un dépôt de test : les exécutions d’un groupe ont attendu puis démarré dans l’ordre, l’exécution d’un lot a démarré tout de suite, et une poussée plus récente a annulé l’ancienne version.

### Garder queue: max sur un groupe partagé {#keep-queue-max-on-a-shared-group}

Sans `queue: max`, GitHub ne garde qu’une exécution en attente dans un groupe : une exécution en attente plus récente annule la plus ancienne.
Infinitary lit une vérification annulée comme échouée, si bien que l’exécution d’un lot annulée ainsi retient ce lot jusqu’à ce qu’elle soit relancée.

## GitLab CI {#gitlab-ci}

Marquez les jobs comme interruptibles et laissez un nouveau commit les annuler, pour qu’une version remplacée s’arrête.
Un `resource_group` laisse tourner un seul job du groupe à la fois, et les autres attendent.
Une règle sur le workflow donne aux lots leur propre groupe.

```yaml
workflow:
  auto_cancel:
    on_new_commit: interruptible
  rules:
    - if: $CI_COMMIT_BRANCH =~ /^infinitary-batch\//
      variables:
        RUN_PLACE: batch
    - when: always
      variables:
        RUN_PLACE: other
default:
  interruptible: true
test:
  resource_group: heavy-$RUN_PLACE
```

Un job qui attend son groupe se lit comme en attente dans la file de sa CI, tout comme un pipeline créé ou en attente.
Pour démarrer les jobs en attente dans leur ordre d’arrivée, réglez le mode de traitement du groupe de ressources sur le plus ancien d’abord via l’API de GitLab.
Ces lignes suivent la documentation de GitLab et n’ont pas été exécutées sur un projet de test.

## Bitbucket Pipelines {#bitbucket-pipelines}

Un `concurrency-group` sur une étape laisse tourner une seule étape du groupe à la fois dans tout le dépôt, et les autres attendent.
Donnez aux étapes des branches `infinitary-batch/` un groupe à elles.

```yaml
pipelines:
  default:
    - step:
        name: Test
        concurrency-group: heavy-other
        script:
          - ./run-tests
  branches:
    "infinitary-batch/**":
      - step:
          name: Test
          concurrency-group: heavy-batch
          script:
            - ./run-tests
```

Un pipeline dont les étapes n’ont pas démarré se lit comme en attente dans la file de sa CI.
Les fichiers de Bitbucket n’ont aucune clé qui arrête une version remplacée d’une branche, si bien que le pipeline d’une ancienne version garde sa place jusqu’à ce qu’il se termine ou que quelqu’un l’arrête.
Ces lignes suivent la documentation de Bitbucket et n’ont pas été exécutées sur un dépôt de test.

## Demander au second {#ask-the-first-mate}

Le second peut ajouter ces lignes pour vous : demandez-lui de limiter les exécutions des vérifications de votre projet à une à la fois, ou à ce que vos exécuteurs peuvent prendre, et il modifie le fichier de CI sous la forme d’un changement que vous relisez et fusionnez.
Pour le jugement sur les exécutions qu’un équipier lance lui-même, comme ne pas lancer tous les tests pour un petit changement, écrivez-le dans le `AGENTS.md` ou le `CLAUDE.md` de votre projet, que lit chaque équipier.
Les lots et les poussées propres à l’app ne lisent pas ces fichiers ; la limite du fichier de CI les couvre.

## Pour la suite {#next}

- [Projets](/fr/projects/) : ajouter un projet et choisir comment ses changements sont fusionnés.
- [Fichiers du projet](/fr/project-files/) : garder les réglages d’un projet à côté de son code.
