---
title: Quando seu CI aceita poucas execuções ao mesmo tempo
description: Limite as execuções das verificações de um projeto ao que os executores dele aguentam, nos próprios arquivos de CI dele, e veja como o Infinitary lê uma execução que espera nessa fila.
---

Cada tripulante que faz push de um branch, e cada lote de mudanças que você aprovou, inicia uma execução das verificações do seu projeto.
Quando seu CI tem poucos executores, essas execuções podem se acumular e atrasar umas às outras.
O Infinitary não mantém um limite próprio: o limite fica nos arquivos de CI do seu projeto, onde seu CI o aplica a todos, pessoas incluídas.
Esta página traz as linhas para GitHub Actions, GitLab CI e Bitbucket Pipelines.

## Como o Infinitary lê uma execução em espera {#how-infinitary-reads-a-waiting-run}

Uma execução que seu CI segura até outra terminar aparece como aguardando na fila do seu CI, não como em execução.
A linha de verificações da tarefa, as Verificações do cartão de mesclagem, o painel Lotes e o que a tripulação lê dizem isso, com quanto tempo ela já esperou, como “aguardando na fila do seu CI há 40 min”.
A mudança de um tripulante é acompanhada por duas horas enquanto as verificações dela rodam.
O tempo que a execução dela espera enquanto outra execução do mesmo projeto está rodando não conta para essas duas horas, então uma fila longa não encerra o acompanhamento antes de a execução começar.
Quando nada mais do projeto está rodando, a espera conta como de costume: uma execução que nenhuma máquina pega encerra o acompanhamento mesmo assim depois de duas horas, e o tripulante fica sabendo que ela nunca começou.
Todo acompanhamento termina 24 horas depois de começar, por mais que a execução dele espere.
Quando um acompanhamento termina antes de as verificações dele acabarem, o tripulante fica sabendo quanto tempo a execução esperou na fila, separado de quanto tempo ela rodou.
Os lotes não mudam: eles se formam, rodam e são mesclados como antes, e a execução de um lote espera a vez dela na mesma fila.

## GitHub Actions {#github-actions}

Adicione um bloco `concurrency` ao workflow que executa suas verificações.
O primeiro grupo para uma versão substituída do mesmo branch: quando um tripulante faz push de novo, a execução da versão mais antiga é cancelada.
O segundo grupo, no job, deixa passar uma execução pesada por vez e mantém as outras esperando em ordem.
Os lotes usam branches cujos nomes começam com `infinitary-batch/`, então um lote ganha um lugar próprio e nunca espera atrás da execução de uma tarefa.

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

Escreva o nome do seu branch padrão no lugar de `main`, para que uma execução nele nunca seja cancelada.
Com `queue: max`, até 100 execuções esperam em um grupo e começam na ordem em que chegaram.
Para uma execução por vez sem lugar reservado para lotes, dê ao grupo do job um nome fixo, como `heavy`.
Uma execução cancelada sai da fila, e a próxima começa.
Estas linhas foram executadas como estão em um repositório de teste: as execuções de um grupo esperaram e depois começaram em ordem, a execução de um lote começou na hora, e um push mais recente cancelou a versão mais antiga.

### Mantenha queue: max em um grupo compartilhado {#keep-queue-max-on-a-shared-group}

Sem `queue: max`, o GitHub mantém só uma execução esperando em um grupo: uma execução em espera mais recente cancela a mais antiga.
O Infinitary lê uma verificação cancelada como falha, então a execução de um lote cancelada desse jeito retém esse lote até ser executada de novo.

## GitLab CI {#gitlab-ci}

Marque os jobs como interrompíveis e deixe um novo commit cancelá-los, para que uma versão substituída pare.
Um `resource_group` deixa um job do grupo rodar por vez, e os outros esperam.
Uma regra no workflow dá aos lotes um grupo próprio.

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

Um job esperando pelo grupo dele aparece como aguardando na fila do seu CI, assim como um pipeline criado ou pendente.
Para iniciar os jobs em espera na ordem em que chegaram, defina o modo de processamento do grupo de recursos como o mais antigo primeiro pela API do GitLab.
Estas linhas seguem a documentação do GitLab e não foram executadas em um projeto de teste.

## Bitbucket Pipelines {#bitbucket-pipelines}

Um `concurrency-group` em um step deixa um step do grupo rodar por vez em todo o repositório, e os outros esperam.
Dê aos steps dos branches `infinitary-batch/` um grupo próprio.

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

Um pipeline cujos steps não começaram aparece como aguardando na fila do seu CI.
Os arquivos do Bitbucket não têm nenhuma chave que pare uma versão substituída de um branch, então o pipeline de uma versão mais antiga mantém o lugar até terminar ou até alguém pará-lo.
Estas linhas seguem a documentação do Bitbucket e não foram executadas em um repositório de teste.

## Peça ao imediato {#ask-the-first-mate}

O imediato pode adicionar estas linhas para você: peça que ele limite as execuções das verificações do seu projeto a uma por vez, ou ao que seus executores aguentam, e ele edita o arquivo de CI como uma mudança que você revisa e mescla.
Para critérios sobre as execuções que um tripulante inicia por conta própria, como não rodar todos os testes para uma mudança pequena, escreva-os no `AGENTS.md` ou no `CLAUDE.md` do seu projeto, que todo tripulante lê.
Os lotes e os pushes do próprio app não leem esses arquivos; o limite do arquivo de CI vale para eles também.

## Próximos passos {#next}

- [Projetos](/pt-br/projects/): adicione um projeto e escolha como as mudanças dele são mescladas.
- [Arquivos do projeto](/pt-br/project-files/): mantenha as configurações de um projeto ao lado do código dele.
