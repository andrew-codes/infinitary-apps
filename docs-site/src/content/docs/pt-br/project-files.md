---
title: Arquivos do projeto
description: Guarde as automações, os manuais, os painéis e alguns dos ajustes de um repositório ao lado do código, numa pasta .infinitary, para que todos que trabalham nele os compartilhem.
---

Um repositório pode guardar alguns dos próprios ajustes, as suas automações, os seus manuais e os seus painéis ao lado do código, numa pasta `.infinitary` na raiz.
Todos que adicionam o repositório ao Infinitary passam a compartilhar esses ajustes, automações, manuais e painéis, e uma mudança neles é revisada e mesclada como qualquer outra.
O Infinitary lê a pasta só do branch padrão do repositório, então uma edição em outro branch, ou ainda sem commit, não muda nada.
Um arquivo pode descrever um ajuste, uma automação, um manual ou um painel, mas nunca aprova nada por você: uma automação, um manual ou um painel novo espera você ativá-lo.

## A pasta {#the-folder}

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

- `settings.json` define os ajustes do próprio repositório.
- Cada automação é um par de arquivos em `rules`: um arquivo `.json` com o nome e quando ela roda, e um arquivo `.md` com a mensagem.
- Cada pasta em `runbooks` é um manual do projeto.
- Cada pasta em `panels` é um painel do projeto.

O Infinitary não lê nenhum outro arquivo da pasta e mostra o nome de qualquer outro arquivo que encontrar ali na página do projeto.
Todo arquivo é opcional, e cada um fora de `runbooks` e `panels` guarda no máximo 64 KB de texto.

## Ajustes {#settings}

`settings.json` pode definir quatro dos ajustes da página de um projeto em **Ajustes → Projetos**.
Cada um é opcional:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` é o **Escopo** do projeto: o trabalho que pertence a ele, como o seu imediato o lê, em no máximo 4.000 caracteres.
- `rigor` é o seu **Cuidado**: `quick`, `standard` ou `reviewed`, para **Rápido**, **Padrão** ou **Cuidadoso**.
  As tarefas novas do projeto começam com esse cuidado.
- `requireChecks` é **Exigir verificações nas solicitações de pull**.
  `false` diz que o repositório não roda verificações nas suas solicitações de pull, então as suas alterações são mescladas sem esperar verificações.
- `workingBranch` é o seu **Branch de trabalho**: o branch de onde o trabalho novo parte e para onde vai.
  O próprio arquivo continua sendo lido do branch padrão.

Um ajuste que o arquivo nomeia aparece na página do projeto com o arquivo e a versão de onde veio, e só muda no arquivo.
Um ajuste que o arquivo deixa de fora continua sendo seu para mudar em Ajustes, e remover um ajuste do arquivo traz de volta o valor que Ajustes guardou.
Num projeto de vários repositórios, o arquivo de cada repositório define só os ajustes dele.

## Automações {#automations}

Cada automação são dois arquivos com o mesmo nome, a sua chave: letras minúsculas e números em palavras unidas por hífens, como `weekly-tidy`, com no máximo 64 caracteres.

`rules/weekly-tidy.json` dá o nome, com no máximo 80 caracteres, e quando ela roda:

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

`rules/weekly-tidy.md` é a mensagem, como o seu imediato a recebe:

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` aceita um de quatro tipos, os mesmos horários que **Configuração** oferece, exceto **Quando algo acontece**:

| Tipo | Campos | Exemplo |
| --- | --- | --- |
| `every` | `minutes`, pelo menos 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`, e um `timeZone` opcional | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times`, e um `timeZone` opcional | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, uma data e hora com o seu fuso | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Os horários usam o relógio de 24 horas, como `"17:30"`, e dois horários do mesmo dia ficam a pelo menos 15 minutos um do outro.
- Os dias são escritos em inglês e em minúsculas, de `"sunday"` a `"saturday"`.
- `timeZone` é um nome como `"America/New_York"`.
  Sem ele, uma automação diária ou semanal roda no fuso horário do computador onde o seu imediato vive.

O Infinitary lista cada automação em **Ajustes → Automação** com o arquivo e a versão de onde ela veio.
Uma nova começa como rascunho e só roda depois que você a ativa, como qualquer automação (veja [Ativar](/pt-br/automation/#turn-it-on)).
**Configuração** mostra o nome, os horários e a mensagem, mas não os edita: mude os arquivos.
Você ainda pode pausá-la e retomá-la.
Para excluí-la, remova os dois arquivos do branch padrão.

## Manuais {#runbooks}

Cada pasta em `runbooks`, como `runbooks/release/`, é um manual do projeto em que o repositório está.
Ele é escrito como qualquer manual que você cria (veja [Crie os seus](/pt-br/runbooks/#make-your-own)): um `runbook.json` cujo `id` é o nome da pasta, e os arquivos que ele nomeia.
Uma pasta de manual guarda no máximo 400 arquivos e 8 MB.
Um repositório traz no máximo 20 manuais.

Um manual de um repositório orienta só o próprio projeto, então o seu `runbook.json` não pode nomear `wakes`, `offers`, `startsOff`, `projects` nem `naming`.
Ele pode nomear um manual incluído em `replaces`: enquanto o seu estiver ativado, esse manual incluído não orienta ninguém neste projeto, e continua orientando os seus outros projetos.
Os painéis que ele nomeia aparecem neste projeto enquanto o manual estiver ativado, e o cartão dele diz o que cada um lê e faz.

Um manual novo chega desativado e não orienta ninguém.
Ative-o em **Ajustes → Manuais**, em **Dos seus projetos**, e escolha **Adicionar** no cartão que nomeia o repositório, a versão, o que ele alcança e qualquer manual incluído que ele desativa.
O Infinitary guarda uma cópia dessa versão, e só a cópia orienta alguém: o seu imediato e a tripulação das tarefas deste projeto.

## Painéis {#panels}

Cada pasta em `panels`, como `panels/deploys/`, é um painel do projeto em que o repositório está.
Ela guarda um `manifest.json` e um `panel.tsx`, como qualquer painel adicionado, sem `name` nem `version`, já que o repositório é o autor dele e cada commit é uma versão.
Uma pasta de painel não pode guardar um `server.ts`: um painel de um projeto não roda código próprio no Infinitary, e a pasta é nomeada na página do projeto.
Um repositório traz no máximo 20 painéis, e o nome de uma pasta é feito de palavras em minúsculas unidas por hífens.

Um painel novo chega desativado e não aparece em lugar nenhum.
Ative-o em **Ajustes → Painéis**, em **Dos seus projetos**, e escolha **Adicionar** no cartão que nomeia o repositório, a versão e o que o painel lê, quais serviços ele alcança, se ele move tarefas e quais ajustes ele muda.
O Infinitary guarda uma cópia dessa versão, mostra-a só neste projeto e mantém o que você aceitou.
Veja [Painéis dos seus projetos](/pt-br/panels/#panels-from-your-projects) para saber como ele aparece.

## Quando uma mudança vale {#when-a-change-takes-effect}

- Uma mudança que o Infinitary mesclou vale assim que está no branch padrão, seja porque você clicou no cartão de mesclagem, seja porque ela foi mesclada sozinha, como permitem as configurações do seu projeto ou uma diretriz.
  Se ela chega ao branch padrão a partir do branch de trabalho em um único commit combinado, espera por **Aplicar**.
  Ela também espera por **Aplicar** se o serviço do projeto mesclou um envio feito depois que a mesclagem foi aprovada.
- Qualquer outra mudança espera, como uma mesclada por outra pessoa fora do Infinitary, ou enviada direto para o branch padrão.
  A página do projeto, ou a da automação, mostra **Antes**, **Depois** e **Aplicar**, e mantém o que você aprovou até você escolher **Aplicar**.
- Quando você adiciona um repositório cuja pasta já define algo, os ajustes dele esperam por **Aplicar**, as automações chegam como rascunhos e os manuais chegam desativados.
- Um manual segue a mesma regra: uma mudança esperando por você mostra cada arquivo alterado em **Dos seus projetos**, em **Ajustes → Manuais**, com **Antes**, **Depois** e **Aplicar**, e a versão que você adicionou continua orientando até você escolher **Aplicar**.
- Um painel segue a mesma regra, desde que a nova versão não leia nem faça mais do que você aceitou.
  Uma versão que pede mais nunca vale por uma mesclagem: a versão que você adicionou continua aparecendo, o ponto dela diz que uma versão mais nova pede mais, e **Permitir** ali ou em **Ajustes → Painéis** mostra o cartão de novo.
- Mover um repositório para outro projeto desativa os manuais e os painéis dele lá até você adicioná-los de novo, e remover o repositório os para na hora e apaga os dados salvos dos painéis dele.

Antes de você mesclar uma mudança na pasta, o cartão de mesclagem diz o que a mesclagem faz, como "A mesclagem define o cuidado deste repositório como Cuidadoso."

## O que fica em Ajustes {#what-stays-in-settings}

Um arquivo nunca pode ativar uma automação, aprovar trabalho ou ampliar o que alguém pode fazer.
Etiquetas, **Para onde vão as alterações**, **Perguntar antes de mesclar**, **Mostrar uma nota quando o trabalho é mesclado por conta própria**, **Cartões de decisão**, o limite de custo, os segredos, o computador em que um projeto roda e **Roda dentro de** ficam em Ajustes.
Um arquivo que nomeia um desses não é usado, e a página do projeto mostra o ajuste que ele tentou definir.

## Quando um arquivo tem um problema {#when-a-file-has-a-problem}

Um arquivo que o Infinitary não consegue usar, como um que não é JSON válido, nomeia um ajuste que ele não conhece, tem um arquivo de automação sem o seu par, tem uma mensagem vazia ou roda com mais frequência do que a cada 15 minutos, aparece na página do projeto em **Ajustes → Projetos**, com a versão que o Infinitary leu.
O seu imediato também avisa você numa nota, uma vez para cada versão com problema.
Um problema segura só o próprio arquivo: uma automação mantém a última versão aplicada, os ajustes mantêm os deles, e todo o resto da pasta continua valendo.

## Confira um arquivo enquanto escreve {#check-a-file-as-you-write-it}

Um editor que entende JSON Schema, como o Visual Studio Code, confere um arquivo e sugere os seus campos quando o arquivo nomeia o seu esquema em `$schema`:

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` para `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` para o arquivo `.json` de cada automação
- `https://docs.getinfinitary.com/schemas/project-runbook.schema.json` para o `runbook.json` de cada manual

## Próximos passos {#next}

- [Projetos](/pt-br/projects/): adicione um projeto e escolha como as alterações dele são mescladas.
- [Automação](/pt-br/automation/): rode uma mensagem num horário.
