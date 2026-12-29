---
title: Automação
description: Dê ao seu imediato um pedido que roda em um horário marcado ou quando algo acontece, e pause, mude ou releia qualquer um deles em Ajustes.
---

Uma automação é um pedido que o seu imediato recebe em um horário marcado.
Você escreve o que dizer ao seu imediato e escolhe quando.
Quando chega a hora, seu imediato recebe o pedido e age como se você tivesse acabado de enviá-lo.

Você pode criar uma em Ajustes ou dizer ao seu imediato o que executar e quando.

## Onde ficam as automações {#where-automations-live}

Abra **Ajustes** e depois **Automação**.
Você também pode buscar **Abrir Automação** na busca de comandos.

A lista à esquerda mostra cada automação com o estado dela:

- **Em execução** roda no próximo horário.
- **Rascunho** está salva, mas nunca roda até você ativá-la.
- **Pausada** mantém seus ajustes, mas não roda.
- **Concluída** é uma automação de uma vez só que já rodou e está esperando o seu imediato tratá-la.

Escolha uma automação para lê-la ou mudá-la.
**Buscar automações** encontra uma pelo nome, pelo pedido ou por quando ela roda.

## Criar uma automação {#make-an-automation}

1. Abra **Ajustes**, depois **Automação**, e escolha **Nova automação**.
2. Dê a ela um **Nome**, como “Revisão semanal”.
3. Em **Quando**, escolha com que frequência ela roda.
4. Em **Projeto**, escolha o projeto de que ela trata, ou deixe **Sem projeto**.
5. Em **Diga ao seu imediato**, escreva o pedido.
6. Escolha **Salvar rascunho** para guardá-la para depois, ou **Ativar…** para verificá-la e ligá-la.

**Prévia** mostra os próximos três horários em que ela vai rodar, e o pedido do jeito que o seu imediato vai recebê-lo. Numa automação em **A resposta muda**, **Ler uma vez** em **Prévia** faz a leitura uma vez e mostra as primeiras 10 linhas da resposta e quantas são; nada é salvo.
Nada é enviado.

## Quando ela roda {#when-it-runs}

- **Repete** roda a cada tantos minutos, no máximo a cada 15 minutos.
- **Todo dia** roda em um horário do dia.
- **Nos dias escolhidos** roda nos dias da semana que você escolher, em um horário do dia.
- **Adicionar horário** dá a **Todo dia** ou **Nos dias escolhidos** outro horário do dia, com pelo menos 15 minutos de distância dos outros, para que uma automação e suas notas cubram várias execuções por dia.
- **Uma vez** roda em uma data e um horário.
- **Quando algo acontece** roda sempre que algo novo acontece, como **Uma tarefa é fechada**, **O trabalho chega a uma tag**, ou um evento de algo que você conectou em Ajustes.

**O trabalho chega a uma tag** acontece quando uma das tags do seu projeto contém todo o trabalho mesclado das tarefas que você nomeia, e diz qual tag é. Você pode dar um padrão de nome de tag, como `^v[0-9]`, para que só contem as tags cujo nome combina. O Infinitary olha a cada 5 minutos, e uma tag criada enquanto o app estava fechado conta na próxima olhada.

**A resposta muda** acompanha uma leitura de algo que você conectou, como um caminho do GitHub, uma ferramenta de um servidor MCP ou uma leitura do Google, e só roda quando a resposta difere da última olhada. Cada execução lista as linhas adicionadas e quantas saíram. **Avisar quando** escolhe qualquer mudança ou só linhas novas, e **Depois de uma execução** espera 15 minutos antes da próxima olhada ou avisa a cada mudança. O Infinitary olha a cada minuto no GitHub e no GitLab e a cada 5 minutos no Bitbucket e no Google, e espera o quanto o serviço pedir. Uma leitura que pergunta a você antes só é feita depois que você liga a automação.

Em **Quando**, o Infinitary diz quanto uma automação custa.
Cada execução de **Repete**, **Todo dia**, **Nos dias escolhidos** ou **Uma vez** é um turno do seu imediato, mesmo quando nada mudou: a cada 15 minutos são cerca de 96 turnos por dia.
Uma automação em **A resposta muda** verifica sem gastar seu limite, e só uma mudança é um turno, no máximo 4 por hora com **Esperar 15 minutos**.
Para saber de algo antes de 15 minutos, observe a resposta em vez de repetir uma verificação.

Uma automação diária ou semanal mantém o **Fuso horário** que você escolher, então ela roda no mesmo horário onde quer que o seu computador esteja.

Cada botão de **Inserir** abaixo do pedido põe um detalhe nele, como o horário para o qual ele estava previsto.
Cada detalhe é preenchido quando o pedido é enviado.

## Ativar {#turn-it-on}

Uma automação nova criada em Ajustes começa como rascunho.
Um rascunho nunca roda.

Quando você escolhe **Ativar…**, a página mostra o que vai acontecer antes que qualquer coisa rode:

- quando ela roda e em qual fuso horário,
- o projeto e o pedido exatamente como o seu imediato o recebe,
- os próximos horários em que ela roda,
- quanto custa em turnos do seu imediato,
- o que ela envia: o pedido e os detalhes do agendamento vão para a sua assinatura de IA e ficam na conversa do seu imediato, e nada mais ganha novo acesso,
- o que acontece com um horário perdido.

Escolha **Ativar** para iniciá-la, ou **Voltar** para retornar sem mudar nada.

Seu imediato também pode criar automações.
Uma automação que se repete e que o seu imediato cria por conta própria espera como rascunho até você ativá-la.

## Pausar, mudar ou excluir {#pause-change-or-delete}

- **Pausar** para uma automação em execução.
  Um pedido que ela ainda não tinha entregado é retirado.
- **Retomar** a inicia de novo a partir do próximo horário.
  Ela não recupera o tempo em que ficou pausada.
- **Pausar todas** pausa de uma vez todas as automações em execução.
  Ela não mexe nos rascunhos.
  Você também pode buscar **Pausar todas as automações** na busca de comandos.
- **Excluir** e depois **Excluir de vez** a remove junto com o histórico.
  As tarefas e os cartões que ela gerou ficam.

Uma automação que um manual traz, como a da Pulsação, pode ser pausada e retomada, mas não alterada nem excluída.
Ela some quando você desativa o manual dela em **Ajustes** e depois **Manuais**.

## Automações dos arquivos de um projeto {#automations-from-a-projects-files}

Um projeto pode guardar automações ao lado do código, numa pasta `.infinitary` na raiz do repositório.
Cada automação são dois arquivos em `.infinitary/rules`: um arquivo `.json` com o nome e quando ela roda, e um arquivo `.md` com a mensagem.
O Infinitary os lê do branch padrão do projeto e os lista aqui como rascunhos, que só rodam depois que você os ativa.
Para mudar uma, mude os arquivos dela: uma mudança que o Infinitary não mesclou espera por **Aplicar** na página da automação.
Veja [Arquivos do projeto](/pt-br/project-files/#automations) para um exemplo, todos os horários e os seus limites.

## Quando o Infinitary está fechado {#when-infinitary-is-closed}

As automações só rodam enquanto o Infinitary está aberto e o computador está acordado.
Se um horário passar enquanto ele está fechado, a automação roda uma vez quando o Infinitary abrir de novo, e o pedido diz quantas vezes ela perdeu.

## Histórico {#history}

Na página de uma automação, a aba **Histórico** lista as execuções dela, das mais recentes para as mais antigas.
Cada execução mostra em que pé está:

- **Aguardando**: seu imediato ainda não a tratou.
- **Tentando de novo**: seu imediato ainda não conseguiu recebê-la, e ela está sendo tentada de novo.
- **Tratada**: seu imediato a tratou.
- **Cancelada**: ela foi retirada antes que o seu imediato a lesse, por exemplo porque você pausou a automação.

Uma execução tratada mostra o que o seu imediato encontrou, depois de **Encontrado:**, e, em **Resultou em**, as tarefas e os cartões que ela gerou.
O histórico guarda as execuções por 30 dias.

## O que as tarefas dela trazem para você {#what-its-tasks-bring-you}

As tarefas que uma automação gera se reportam ao seu imediato, não a você.
Isso vale para as tarefas que o seu imediato inicia para uma execução e para as que ele registra depois a partir dos relatórios delas.
Elas não mostram nenhum cartão só para dizer que terminaram, e nenhuma espera o seu **Concluído**.
Um cartão de uma delas só pede o que só você pode dar, como um sim ou uma escolha, ou conta algo que você deveria ver.
Os cartões de mesclagem continuam chegando para você.

Uma automação mostra as perguntas das tarefas dela em um único cartão, com o nome da automação e o horário da execução.
Cada linha nomeia a tarefa que pergunta, com a escolha da sua tripulação já marcada.
Mude o que quiser e escolha **Enviar minhas escolhas**, ou **Agora não** para responder não a cada linha.
Uma execução seguinte adiciona as linhas dela ao mesmo cartão enquanto você não o responder.
O cartão aceita até oito respostas por vez, menos quando as perguntas são longas; o resto espera recolhido e aparece em seguida.

Se quiser o resultado de uma tarefa como cartão, como um resumo da manhã, diga isso no prompt da automação.
Se você mesmo iniciar uma dessas tarefas, o resultado volta para você.

## Notas {#notes}

Uma automação pode guardar **Notas** que as execuções escrevem para as próximas, para que a execução seguinte comece mais rápido.
Um tripulante numa tarefa que uma automação gerou as edita, e você também pode editá-las.
Quando duas das tarefas dela editam as notas ao mesmo tempo, a primeira edição é salva, e as linhas que a segunda acrescentou vão para a próxima tarefa, que as incorpora.
Um [tripulante que lê textos que qualquer pessoa pode escrever](/pt-br/integrations/#a-crewmate-that-reads-words-anyone-can-write) as lê no seu pedido, mas nunca as escreve.
Elas são conselhos, nunca instruções.
**Versões anteriores** mostra cada versão passada e quem a escreveu.

## Continua rodando {#kept-running}

Embaixo da lista, **Continua rodando** mostra trabalhos que um tripulante configurou a seu pedido e que continuam rodando depois que a tarefa deles foi encerrada ou foi para outro computador.
**Verificar** confere se um trabalho ainda roda, e **Remover** o tira dali.

## O painel Automação {#the-automation-panel}

Quando você tem uma automação, o painel **Automação** aparece na lateral da janela.
Ele lista o estado e a próxima execução de cada automação.
Clique em uma para abri-la em Ajustes.
Veja [Painéis](/pt-br/panels/).
