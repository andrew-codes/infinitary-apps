---
title: Cuando tu CI admite pocas ejecuciones a la vez
description: Limita las ejecuciones de comprobaciones de un proyecto a lo que admiten sus ejecutores, en sus propios archivos de CI, y cómo lee Infinitary una ejecución que espera en esa cola.
---

Cada tripulante que inserta una rama, y cada lote de cambios que aprobaste, inicia una ejecución de las comprobaciones de tu proyecto.
Cuando tu CI tiene pocos ejecutores, esas ejecuciones pueden acumularse y frenarse unas a otras.
Infinitary no mantiene un límite propio: el límite vive en los archivos de CI de tu proyecto, donde tu CI lo aplica a todos, personas incluidas.
Esta página da las líneas para GitHub Actions, GitLab CI y Bitbucket Pipelines.

## Cómo lee Infinitary una ejecución en espera {#how-infinitary-reads-a-waiting-run}

Una ejecución que tu CI retiene hasta que termina otra se lee como en espera en la cola de su CI, no como en curso.
La línea de comprobaciones de la tarea, las Comprobaciones de la tarjeta de fusión, el panel Lotes y lo que lee la tripulación lo dicen, con cuánto tiempo lleva esperando, como «esperando en la cola de su CI desde hace 40 min».
El cambio de un tripulante se vigila durante dos horas mientras se ejecutan sus comprobaciones.
El tiempo que su ejecución espera mientras otra ejecución del mismo proyecto está en curso no cuenta para esas dos horas, así que una cola larga no termina la vigilancia antes de que empiece la ejecución.
Cuando no hay nada más del proyecto en curso, la espera cuenta como siempre: una ejecución que ninguna máquina toma termina igualmente la vigilancia a las dos horas, y al tripulante se le dice que nunca empezó.
Toda vigilancia termina 24 horas después de empezar, espere lo que espere su ejecución.
Cuando una vigilancia termina antes de que acaben sus comprobaciones, al tripulante se le dice cuánto esperó su ejecución en la cola, aparte de cuánto tiempo se ejecutó.
Los lotes no cambian: se forman, se ejecutan y se fusionan como antes, y la ejecución de un lote espera su turno en la misma cola.

## GitHub Actions {#github-actions}

Agrega un bloque `concurrency` al flujo de trabajo que ejecuta tus comprobaciones.
El primer grupo detiene una versión reemplazada de la misma rama: cuando un tripulante vuelve a insertar, la ejecución de la versión anterior se cancela.
El segundo grupo, en el job, deja pasar una ejecución pesada a la vez y mantiene las demás esperando en orden.
Los lotes usan ramas cuyos nombres empiezan por `infinitary-batch/`, así que un lote tiene un lugar propio y nunca espera detrás de la ejecución de una tarea.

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

Escribe el nombre de tu rama predeterminada en lugar de `main`, para que una ejecución en ella nunca se cancele.
Con `queue: max`, hasta 100 ejecuciones esperan en un grupo y empiezan en el orden en que llegaron.
Para una ejecución a la vez sin un lugar reservado para los lotes, da al grupo del job un nombre fijo, como `heavy`.
Una ejecución cancelada sale de la cola, y empieza la siguiente.
Estas líneas se ejecutaron tal cual en un repositorio de prueba: las ejecuciones de un grupo esperaron y luego empezaron en orden, la ejecución de un lote empezó enseguida y una inserción más reciente canceló la versión anterior.

### Mantén queue: max en un grupo compartido {#keep-queue-max-on-a-shared-group}

Sin `queue: max`, GitHub mantiene solo una ejecución esperando en un grupo: una ejecución en espera más reciente cancela la anterior.
Infinitary lee una comprobación cancelada como fallida, así que la ejecución de un lote cancelada de esta forma retiene ese lote hasta que se vuelve a ejecutar.

## GitLab CI {#gitlab-ci}

Marca los jobs como interrumpibles y deja que un commit nuevo los cancele, para que una versión reemplazada se detenga.
Un `resource_group` deja que se ejecute un job del grupo a la vez, y los demás esperan.
Una regla en el flujo de trabajo da a los lotes su propio grupo.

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

Un job que espera a su grupo se lee como en espera en la cola de su CI, igual que una pipeline creada o pendiente.
Para que los jobs en espera empiecen en el orden en que llegaron, configura el modo de proceso del grupo de recursos como el más antiguo primero mediante la API de GitLab.
Estas líneas siguen la documentación de GitLab y no se han ejecutado en un proyecto de prueba.

## Bitbucket Pipelines {#bitbucket-pipelines}

Un `concurrency-group` en un step deja que se ejecute un step del grupo a la vez en todo el repositorio, y los demás esperan.
Da a los steps de las ramas `infinitary-batch/` un grupo propio.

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

Una pipeline cuyos steps no han empezado se lee como en espera en la cola de su CI.
Los archivos de Bitbucket no tienen ninguna clave que detenga una versión reemplazada de una rama, así que la pipeline de una versión anterior conserva su lugar hasta que termina o alguien la detiene.
Estas líneas siguen la documentación de Bitbucket y no se han ejecutado en un repositorio de prueba.

## Pregúntale al primer oficial {#ask-the-first-mate}

El primer oficial puede agregar estas líneas por ti: pídele que limite las ejecuciones de comprobaciones de tu proyecto a una a la vez, o a lo que admiten tus ejecutores, y edita el archivo de CI como un cambio que revisas y fusionas.
Los criterios sobre las ejecuciones que un tripulante inicia por su cuenta, como no ejecutar todas las pruebas por un cambio pequeño, escríbelos en el `AGENTS.md` o el `CLAUDE.md` de tu proyecto, que lee cada tripulante.
Los lotes y las inserciones propias de la app no leen esos archivos; el límite del archivo de CI también los cubre.

## Siguiente {#next}

- [Proyectos](/es/projects/): agrega un proyecto y elige cómo se fusionan sus cambios.
- [Archivos del proyecto](/es/project-files/): guarda los ajustes de un proyecto junto a su código.
