---
title: Projetos
description: Como adicionar um projeto ao Infinitary, reunir vários repositórios em um só, criar etiquetas para ele, focar a janela em um deles, escolher como as mudanças dele são mescladas e removê-lo.
---

Um projeto é aquilo em que sua tripulação trabalha: um repositório, ou vários que andam juntos, como um app e o serviço dele.
Um repositório é uma pasta sua, mantida com git.
Toda tarefa pertence a um projeto, e toda chave de tarefa começa com a chave do projeto dela, como `WEB-12`.
Seus projetos ficam listados em **Ajustes → Projetos**, e pressionar a linha de um projeto abre a página dele.

## Adicionar um projeto {#add-a-project}

Você pode adicionar um projeto de dois jeitos.

- **Peça ao seu imediato.**
  Diga em qual projeto trabalhar, por exemplo “Clone o projeto em” seguido do link dele, ou peça um trabalho para começar em um novo projeto.
  Quando o seu pedido nomeia um trabalho a fazer, o cartão de configuração começa com esse trabalho, recolhe as configurações sugeridas em uma linha e começa quando você pressiona **Iniciar**.
  Quando ainda não há trabalho para iniciar, o cartão diz qual é o projeto e os ajustes dele, e nada é adicionado até você pressionar **Adicionar projeto**.
- **Adicione você mesmo.**
  Abra **Ajustes → Projetos** e pressione **Adicionar projeto** no pé da lista.

**Adicionar projeto** abre uma linha com quatro botões:

1. **Pasta neste computador** adiciona uma pasta que você já tem no computador onde seu imediato mora.
   Em um computador que controla seu imediato, ela nomeia esse computador, como **Pasta em Mac mini**, e recebe o caminho da pasta lá.
   Se a pasta ainda não usa git, o Infinitary inicia o git nela com um primeiro commit vazio.
   Para cada outro computador que roda trabalho para seu imediato, a linha também tem um botão como **Pasta em Studio Mac**: digite o caminho da pasta lá, e o Infinitary copia a pasta para sua pasta de projetos com cada branch, cada tag e cada mudança ainda sem commit.
   Arquivos que o git ignora, como `.env`, ficam para trás, e a pasta naquele computador fica como está e não recebe nada do trabalho da sua tripulação; numa janela naquele computador, **Pasta neste computador** faz a mesma cópia pelo seletor de pastas dele.
   Numa pasta que não usa git, os arquivos dela chegam como o primeiro commit da cópia, e só ficam para trás os arquivos que o `.gitignore` dela nomeia.
2. **Repositório do GitHub**, **Repositório do GitLab** ou **Repositório do Bitbucket** clona um projeto de onde ele fica.
   Escolha-o em **Seus repositórios do GitHub**, use **Buscar um repositório** para procurar ou cole o link dele.
   Com muitos repositórios, alguns podem não ter sido verificados, e a lista avisa; cole um link para adicionar um que esteja faltando.
3. **Novo projeto** cria um projeto vazio com o nome que você digitar.
4. **Migrar uma configuração do kunchenguid/firstmate** abre o seletor de pastas no computador do seu imediato e prepara o pedido de migração com o caminho dessa pasta na caixa de mensagem sem enviar (ou prepara só o texto a partir de outro computador); veja [Migrar do kunchenguid/firstmate](/pt-br/from-firstmate/).

Um projeto clonado ou novo vai para a sua pasta de projetos.
A linha **Novos projetos vão para** mostra essa pasta, e **Escolher pasta** a muda.
Os projetos que você já adicionou nunca saem do lugar quando você a muda.

**Chave das tarefas** é opcional.
Digite até quatro letras ou números, e as tarefas do próximo projeto são numeradas com ela.
Deixe em branco, e o Infinitary cria uma chave a partir do nome do projeto.

Para um projeto em outro host, peça ao seu imediato.

Se houver contas limitadas a projetos selecionados, **Adicionar projeto** as lista com as caixas desmarcadas. Marque só as contas que o novo projeto pode usar. As contas em **Todos os projetos** já o incluem.

## Seu login do GitHub, do GitLab ou do Bitbucket {#your-github-gitlab-or-bitbucket-sign-in}

Para clonar um projeto e oferecer as mudanças dele, o Infinitary usa seu login do GitHub, do GitLab ou do Bitbucket.

Se você não tiver feito login quando pressionar **Repositório do GitHub**, **Repositório do GitLab** ou **Repositório do Bitbucket**, a linha mostra **Fazer login no GitHub**, **Fazer login no GitLab** ou **Fazer login no Bitbucket** em vez dos seus projetos.
Esse botão abre **Ajustes → Integrações**, onde ficam seus logins; veja [Integrações](/pt-br/integrations/).
No GitHub, você digita um código na página do GitHub no seu navegador.
No GitLab, você pode fazer login no navegador ou colar uma chave, no gitlab.com ou no seu próprio servidor GitLab.
No Bitbucket, você cria um token de API na sua conta da Atlassian e cola, para projetos no bitbucket.org.
O formulário da chave diz quais escopos marcar na página da Atlassian.
Para o seu próprio servidor Bitbucket Data Center, versão 8.19 ou mais recente, você informa o endereço dele e cola um token de acesso HTTP com as permissões Project read e Repository write.
As mudanças de um projeto do Data Center são oferecidas como solicitações de pull, e a mesclagem só acontece na versão que você aprovou: se alguém fizer push nesse meio-tempo, nada é mesclado e a tarefa avisa.
Um projeto do Data Center também pode escolher solicitações de pull em lote, e sua tripulação pode ler e escrever no servidor, contribuir pelo seu fork e acordar com comentários novos na solicitação de pull dela e com uma verificação que falhou no branch principal.
Um servidor Data Center não guarda registros de verificação, execuções nem arquivos de versão próprios: as verificações dele vêm de outro serviço, e cada uma leva ao lugar onde está o registro.
Seus projetos do Bitbucket são listados a partir dos espaços de trabalho de que você faz parte; com muitos, alguns podem não ter sido verificados, e a lista avisa.
As mudanças de um projeto do Bitbucket são oferecidas como solicitações de pull, como no GitHub e no GitLab; um projeto que você adicionou antes disso funciona do mesmo jeito a partir da próxima tarefa.
A descrição de uma solicitação de pull do Bitbucket traz a história como texto, e as imagens dela ficam no cartão.
Um projeto do Bitbucket também pode escolher solicitações de pull em lote, e as mesclagens dele seguem as estratégias e a fila de mesclagem que o branch principal dele tem no bitbucket.org.
Em um projeto do Bitbucket, sua tripulação também pode ler os pipelines do projeto e o log de uma etapa, colocar um arquivo de versão em Downloads e acordar com novos comentários na solicitação de pull dele, como no GitHub e no GitLab; o Bitbucket não oferece download dos artefatos de um pipeline.
Seu login fica no computador onde seu imediato mora.

Se um login parar de funcionar, um cartão pede que você faça login de novo.
O trabalho que precisa dele espera até você fazer isso.

### Uma organização que bloqueia o Infinitary {#an-organization-that-blocks-infinitary}

Uma organização do GitHub pode limitar quais apps abrem seus projetos privados, e o GitHub os esconde do Infinitary até a organização aprová-lo.
Quando o GitHub informa o nome da organização, **Adicionar projeto** e seu imediato também informam, e uma tarefa que não pode iniciar espera em um cartão que mostra esse nome.
Há duas formas de seguir:

- Um dos proprietários da organização aprova o Infinitary na página dele no GitHub, para a qual o cartão tem um link.
  Um membro pode pedir isso a eles na mesma página.
- Você escolhe **Usar o GitHub CLI** em **Ajustes → Integrações**, no computador em que a tarefa roda.
  O Infinitary só pede o login ao GitHub CLI depois que você escolhe isso.

Se a organização exigir o login único dela, o cartão tem um link para essa página no GitHub.
A tarefa inicia sozinha quando o GitHub abrir o projeto.

### Várias contas em um host de código {#several-accounts-on-one-host}

Você pode fazer login no GitHub, no GitLab, no GitHub Enterprise ou no Bitbucket com mais de uma conta, e cada projeto usa exatamente uma delas para tudo: clonar, fazer push, as solicitações de pull dele e o nome que os commits dele levam.
Com duas ou mais contas em um host, **Adicionar projeto** tem uma escolha **Conta** que lista os projetos dessa conta, e a página de um projeto em **Ajustes → Projetos** tem uma configuração **Conta**.
Um link colado, uma pasta adicionada ou um endereço alterado usa a conta que consegue abri-lo, ou, entre essas, a que consegue fazer push; quando isso deixa mais de uma, escolha uma em **Conta** e adicione de novo.
Projetos que você adicionou antes da segunda conta mantêm a conta que usavam.
Se a conta de um projeto sair ou perder o acesso, as tarefas dele esperam em um cartão que nomeia a conta e o computador, e nunca usam outra conta.

Em **Configurações → Integrações**, pressione **Alterar** em **Commits como**, abaixo de um login no grupo de um computador, para definir o nome e o e-mail dos novos commits de tarefas nesse computador.
Escolha **Usar as configurações do Git** para manter o padrão.
Se nenhum dos dois definir um nome, os novos commits levam o endereço privado de commit que o GitHub ou o GitLab dá à sua conta, que os vincula a você sem mostrar seu e-mail; **Commits como** mostra esse endereço.
Em um GitHub Enterprise Server, esse endereço pode não ser vinculado à sua conta.
Isso não altera seu login nem os commits anteriores.

## Vários repositórios em um projeto {#several-repositories-in-one-project}

Um projeto começa com um repositório e pode ter mais.
A página dele tem uma aba para cada um e depois **Projeto inteiro** para o que eles compartilham.

Você pode adicionar um repositório a um projeto de dois jeitos.

- **Peça ao seu imediato.**
  Diga em qual projeto o repositório entra.
  Seu imediato traz um cartão, e nada é adicionado até você pressionar **Adicionar repositório** nele.
- **Adicione você mesmo.**
  Pressione **Adicionar um repositório**, depois da última aba, e escolha uma pasta, um repositório para clonar ou **Novo repositório**, como você faz para um projeto.

As tarefas do repositório usam a chave das tarefas do projeto.
Cada tarefa trabalha em um só repositório, e a aba **Info** da tarefa mostra o nome dele ao lado do projeto.
Cada repositório mantém os próprios ajustes, como **Para onde vão as alterações**, **Perguntar antes de mesclar** e **Cuidado**: escolha a aba dele para mudá-los.
Um projeto com vários repositórios tem um nome próprio, que você muda em **Nome**, na caixa **Projeto**.

## Mover um repositório para outro projeto {#move-a-repository-to-another-project}

Um repositório pode ir para outro projeto ou para um projeto próprio.

- **Peça ao seu imediato.**
  Quando você diz exatamente qual repositório vai para qual projeto, a mudança acontece na hora.
  Quando é seu imediato quem sugere a mudança, um cartão mostra para onde vai cada repositório e quais tarefas vão junto, e nada sai do lugar até você pressionar **Aplicar mudança**.
- **Mova você mesmo.**
  Na aba do repositório, escolha um projeto na linha que oferece movê-lo para outro projeto, pressione **Mover** e pressione **Mover** de novo para confirmar.

O repositório mantém o nome, a pasta e os ajustes.
As tarefas dele vão junto, e cada uma mantém a própria chave.
Um projeto que fica sem nenhum repositório sai da lista: as tarefas que restam nele, as etiquetas e as automações dele passam para o outro projeto, e a chave dele nunca mais é usada.
Para juntar dois projetos, mova os repositórios de um para o outro.

## Mover a pasta de um projeto {#move-a-projects-folder}

Um projeto pode acompanhar a pasta dele até um novo local no computador onde seu imediato vive.

1. Primeiro, mova ou renomeie a pasta você mesmo.
   Mudar a pasta em Ajustes nunca move arquivos.
2. Abra o projeto em **Ajustes → Projetos** e digite o novo local em **Pasta**.
3. Pressione **Salvar detalhes**.

As tarefas abertas vão junto, com os commits e as edições que ainda não têm commit, e um tripulante no meio do trabalho continua.
Informe a pasta que mudou de lugar, não outra cópia do projeto: se a pasta não tiver o trabalho de uma tarefa começada, o Infinitary diz qual é a tarefa e não muda nada.

## Etiquetas {#tags}

Cada projeto tem a própria lista de etiquetas, como bug, recurso ou ideia.
Uma etiqueta tem um nome e uma descrição que diz quais tarefas se encaixam nela.
As etiquetas ajudam você a encontrar e agrupar tarefas, e o Infinitary não faz mais nada com elas.

A página de um projeto lista as etiquetas dele em **Etiquetas**, cada uma com o número de tarefas que a levam.

- **Sugerir etiquetas**, que aparece enquanto um projeto não tem etiquetas, pede ao seu imediato que leia as tarefas do projeto e responda com um cartão de etiquetas sugeridas que você pode mudar respondendo.
- **Adicionar uma etiqueta** pede o nome da etiqueta e quais tarefas se encaixam nela.
- **Editar** muda o nome ou a descrição de uma etiqueta.
  Uma etiqueta que muda de nome continua nas tarefas que a levam.
- **Remover** tira a etiqueta de todas as tarefas que a levam, depois de uma pergunta que diz quantas são.

Você também pode pedir ao seu imediato para adicionar, mudar ou remover as etiquetas de um projeto.
Uma tarefa que vai para outro projeto perde as etiquetas, a não ser que todo o projeto dela tenha se juntado a esse outro.
Para etiquetar uma tarefa e para encontrar tarefas por etiqueta, veja [Tarefas e tripulantes](/pt-br/tasks-and-crewmates/#tags).

## Cópias de trabalho {#working-copies}

Sua tripulação nunca trabalha direto na pasta do seu projeto.
Cada tripulante trabalha na própria cópia de trabalho do seu projeto, no próprio branch.
Seus arquivos ficam como estão até você mesclar uma mudança.

Na página do projeto em **Ajustes → Projetos**, **Roda dentro de** escolhe onde sua tripulação roda os comandos: **Cópia de trabalho**, que é o padrão, ou um contêiner local com **Docker**, **Podman** ou **Apple container**.
Em um contêiner, os comandos alcançam a rede e a cópia e as pastas da própria tarefa, não os outros arquivos do seu computador.
Instale o app de contêineres por conta própria e deixe-o aberto em cada computador que roda as tarefas do projeto, ou essas tarefas não começam.
O Antigravity roda os comandos no próprio computador, então não assume tarefas em um projeto assim.
Uma tarefa já iniciada fica onde está quando você muda isso.

## Focar em um projeto {#focus-on-one-project}

Com dois projetos ou mais, a barra do topo mostra uma pílula de projeto.
Pressione-a, ou pressione ⇧⌘P (Ctrl+Shift+P no Linux e no Windows), para abrir uma fileira com seus projetos.
Cada pílula conta as tarefas que aguardam você, a tripulação trabalhando agora e as tarefas ociosas em Trabalhando, como uma que aguarda suas verificações.
Escolha um projeto para focar a janela nele.

Enquanto um projeto está em foco:

- O painel Tarefas e o quadro de tarefas mostram só as tarefas desse projeto.
- Atividade mostra só as linhas sobre esse projeto e as linhas que não são de nenhuma tarefa.
- Os cartões sobre outros projetos esperam até o foco mudar.
  Nada é fechado, e todos os projetos continuam mandando avisos.
- As linhas acima da caixa de mensagem e a [conversa inteira](/pt-br/the-first-mate/#the-whole-conversation) mostram só as mensagens e os cartões desse projeto e os que não são de nenhum projeto.
- Uma linha curta ao lado da pílula diz quantas tarefas aguardam você em outros projetos, como “2 esperando em outros projetos”.
- Seu imediato fica sabendo do foco a cada mensagem que você envia.
  A não ser que você cite outro projeto, ele põe o trabalho novo nesse projeto, e suas respostas e ações sobre muitas tarefas cobrem só esse projeto e dizem o que deixaram de fora.

Para ver onde o trabalho de um projeto está rodando sem focar nele, aponte para um tripulante no centro da janela, ou toque nele no seu celular.
Enquanto o resumo dele está aberto, cada tripulante de outro projeto fica com um quarto da luz, em cada computador, e ninguém se move.
Feche o resumo e a luz volta.

Toda chave de tarefa no cabeçalho de um cartão, no seu texto, no seu título e na sua conversa, na página de uma tarefa, no painel Atividade e nos Ajustes tem uma parte do projeto, como `WEB` em `WEB-12`: aponte para ela para ver as contagens e os repositórios desse projeto.

Pressione o **×** ao lado da pílula (**Mostrar todos os projetos**), ou escolha **Todos os projetos** na fileira, para ver tudo de novo.
O Infinitary lembra do seu foco quando você o reinicia.

No seu iPhone ou iPad, toque em **Filtro** à direita da barra superior para focar o celular em um projeto.
O celular guarda o próprio foco para cada computador, separado do foco no seu computador.
Enquanto ele está ativo, uma linha abaixo da barra superior diz o nome do projeto; toque no **×** dela para ver todos os projetos de novo.
Como no seu computador, os cartões sobre outros projetos esperam fora do **Início** até você escolher o projeto deles ou **Todos os projetos**; toque na notificação de um cartão para vê-lo mesmo assim.

## Como as mudanças chegam ao seu projeto {#how-changes-reach-your-project}

Abra um projeto em **Ajustes → Projetos** para escolher como o trabalho terminado dele é mesclado.

**Branch de trabalho** nomeia o branch de onde o trabalho novo começa, com o qual ele é atualizado e para o qual ele é oferecido.
A pasta do projeto é atualizada nesse branch depois de uma mesclagem.
Um computador pareado é pedido a atualizar antes que o trabalho novo desse projeto comece lá.
Deixe vazio para usar o branch padrão do projeto.
Um nome que não é um branch onde o projeto vive é recusado, e o trabalho não começa de outro branch.
Uma pull request que você aponta para outro branch continua apontada para lá.
Quando você nomeia um branch para um único trabalho, essa tarefa começa dele e a alteração dela vai para ele.
Essa alteração abre a própria pull request e é mesclada sozinha quando você a aprova, mesmo quando o projeto mescla em lotes.
Os detalhes da tarefa e o cartão de mesclagem dela nomeiam esse branch.
**Para onde vão as alterações** oferece:

- **solicitações de pull**: cada mudança é oferecida como uma solicitação de pull no GitHub, no GitLab ou no Bitbucket.
- **solicitações de pull em lote**: suas mudanças aprovadas são combinadas em uma única solicitação de pull em lote, com um commit para cada mudança, e mescladas assim que as verificações dela passam.
- **mesclagem local**: a mudança é mesclada no projeto no computador onde seu imediato mora, sem solicitação de pull.

Um projeto que fica só no computador onde seu imediato mora oferece apenas **mesclagem local**.

Quando uma mudança está pronta, o tripulante dela traz um cartão de mesclagem.
O botão do cartão diz o que ele faz, como **Mesclar a solicitação de pull**, **Mesclar o branch** ou **Mesclar no próximo lote**.
Se as verificações ainda estiverem em execução, o botão diz **Mesclar quando as verificações passarem**, e o Infinitary mescla assim que elas passarem.

Em um projeto com solicitações de pull em lote, o painel **Lotes** deixa você conduzir os lotes à mão, e seu imediato faz o mesmo quando você pede.
**Começar agora** começa o lote em espera antes de acabar a espera entre lotes.
**Pausar** segura os novos lotes, mesmo depois dessa espera e de um reinício, até você apertar **Retomar**.
Esses botões funcionam do mesmo jeito na janela do Infinitary em outro computador que controla seu imediato.
**Parar** fecha o lote em verificação depois de perguntar: as mudanças dele voltam para o começo da fila, mantêm a aprovação e esperam pausadas até você começá-las.
As verificações dele ainda em andamento onde o projeto fica são canceladas, exceto no Bitbucket Data Center, cujas verificações outro serviço executa.
**Tentar de novo** aparece em destaque em um lote retido quando uma configuração bloqueia a mesclagem, nenhum reparo está trabalhando nele ou nada está movendo ele (o reparo parou, nenhuma verificação está rodando e nenhuma correção está a caminho), combinando o lote novamente e rodando todas as verificações outra vez.
Quando nada está movendo um lote retido, seu imediato fica sabendo uma vez e o faz andar: cutuca o reparo, tenta o lote de novo ou diz a você o que o impede.
Um lote espera as verificações que a própria solicitação de pull dele executa, mesmo quando o branch de cada mudança não executou nenhuma.
Quando um lote espera duas horas sem nenhuma verificação começar, seu imediato fica sabendo uma vez e oferece uma saída, como desligar **Exigir verificações nas solicitações de pull** em um projeto cujas solicitações de pull não executam verificações.
Quando as verificações de um lote são aprovadas, o painel **Lotes** diz **mesclando** em vez de **verificando**.
Se a mesclagem falhar onde o projeto fica, como durante uma queda lá, o Infinitary tenta de novo a cada olhada, e os detalhes do lote dizem quantas tentativas falharam e a última resposta que recebeu.
Quando um lote cujas verificações foram aprovadas ainda não foi mesclado meia hora depois, seu imediato fica sabendo uma vez e diz a saída que serve, como esperar, parar o lote e começá-lo de novo, ou mesclá-lo você mesmo onde o projeto fica.
Enquanto um reparo está trabalhando ou uma correção aguarda sua aprovação, o painel **Lotes** mostra apenas o estado (com **Revisar a correção** ou **Abrir cartão** quando um cartão espera por você), e as ações manuais ficam em **Configurações → Projetos** em **Intervir você mesmo**.
O painel diz o que está acontecendo, como **em reparo há 14 min** ou **precisa de você há 14 min**, quem tem o próximo passo e a última linha do relatório do reparo, e mostra sua barra de verificações só enquanto verificações estão rodando.
Abaixo das mudanças em espera, uma linha conta quantas se encaixam no próximo lote, estão sendo reconstruídas, aguardam um reparo, aguardam outra mudança sobre a qual foram construídas (nomeada pela chave dela) ou ainda não foram verificadas, e nomeia a correção de um lote retido que espera ali, então os números somam as mudanças em espera.
Essa linha também diz quantas estão em conflito com outra mudança ou com o branch para onde vai o seu trabalho, não podem entrar como foram aprovadas, estão em teste agora ou foram alteradas desde que você as aprovou.
O resultado de cada mudança aparece assim que o próprio teste dela termina e permanece até o teste seguinte terminar.
Os números permanecem depois de um reinício e depois que um lote é mesclado: a linha então termina com há quanto tempo a verificação rodou, como **verificado há 8 min**, até uma nova substituí-la.
Enquanto as verificações de um lote retido rodam de novo com a correção dele, essa linha conta as mudanças em espera contra a versão dessa execução, marcada **na execução antecipada**, e não pede a nenhuma mudança que se reconstrua até essa execução virar a versão do lote; sem essa execução, diz quantas aguardam o reparo do lote.
Seu cartão de detalhes, pelo botão do cabeçalho do painel ou pela linha de um lote, que o abre nesse lote, diz qual verificação falhou primeiro e quantas mais depois, quem está corrigindo e com qual correção, e como cada mudança em espera se encaixa no próximo lote, inclusive quando verificada contra o instantâneo de um lote retido sem misturar o trabalho em espera no reparo dele.
**Verificações** e **Alterações** ficam recolhidas abaixo com sua contagem, e as listas mais longas mostram cinco linhas até você pedir o resto.

Quando as verificações do seu projeto reescrevem os arquivos gerados dele em um lote (os arquivos que o `.gitattributes` dele marca como `linguist-generated`), uma mudança que entra em conflito com o lote só nesses arquivos entra mesmo assim.
Esses arquivos mantêm a cópia do lote, o lote os reescreve, e a descrição da solicitação de pull em lote cita esses arquivos.

**Perguntar antes de mesclar** decide quem mescla.
Essa opção vem ativada em novos projetos.
Ao receber uma proposta de mesclagem, o modelo compara o cartão e a lista de arquivos alterados com suas diretrizes permanentes, sem ler o diff.
Ele também lê o desenho de risco do cartão, então uma diretriz pode citar as avaliações dele, como “mescle sem perguntar uma mudança avaliada como baixa em tudo” ou “me pergunte antes sobre qualquer mudança avaliada como alta em Desfazer”; uma avaliação que o tripulante deixou de fora nunca conta como baixa.
Primeiro ele lê o que cada diretriz diz por si mesma sobre mesclar, então uma diretriz sobre como o trabalho é feito, como a ordem das suas capturas de tela, não aprova nenhuma mesclagem.
Se uma diretriz que permite mesclar mudanças sem você abranger esta mudança, o aplicativo mescla a versão proposta e informa qual diretriz seguiu.
Se as suas diretrizes disserem para perguntar, ou proibirem o aplicativo de mesclar esta mudança, a mesclagem espera seu clique.
Uma diretriz que proíbe algumas mesclagens, como “nunca mescle você mesmo as mudanças de cobrança”, também as segura em um projeto que mescla sozinho, e ali uma mudança também espera por você quando o modelo de decisão não consegue saber se essa diretriz a abrange.
Quando um reparo muda um trabalho que você já aprovou, como a correção de um lote parado refeita sobre um trabalho mais novo, o novo cartão de mesclagem é comparado às suas diretrizes da mesma forma, então uma correção que elas abrangem é mesclada sem o seu clique.
Se nenhuma diretriz decidir, vale a configuração do projeto.
Seu imediato também pode definir que uma tarefa seja mesclada sozinha ao começar, quando uma das suas diretrizes cita esse tipo de trabalho, como a correção de um lote parado; o cartão de mesclagem dela ainda espera o seu clique quando essa diretriz não diz que mudanças podem ser mescladas sem você ou diz para perguntar sobre a mudança, as avaliações de risco dela não atendem essa diretriz, o modelo de decisão não tem uma leitura clara dessa diretriz ou outra diretriz proíbe a mesclagem; depois que o cartão aparece, uma mudança posterior nessa diretriz não interrompe a mesclagem, mas uma nova diretriz que a proíba interrompe.
Se você adicionar ou mudar uma diretriz enquanto uma mesclagem aprovada por uma delas ainda espera, o modelo lê de novo essa mesma versão: a mesclagem segue se uma diretriz ainda a permitir e, se não, espera por você, e a tarefa diz qual diretriz mudou.
Desligue-o, e o trabalho que passa nas verificações pode ser mesclado sem perguntar a você.

**Mostrar uma nota quando o trabalho é mesclado por conta própria** fica ligado em todo projeto.
Ligado, o trabalho mesclado sem o seu clique deixa uma nota sobre o que mudou.
Desligado, não deixa nenhuma: a mesclagem aparece em **Atividade**, e o registro da tarefa guarda a nota.
O que falha ou precisa de você continua chegando como cartão, assim como uma nota que o tripulante diz que você precisa ler.

**Mesclagens precisam de revisão** liga sozinho quando as regras do projeto, ou a primeira solicitação de pull dele, mostram que uma mesclagem espera a revisão de uma pessoa, e você também pode ligar ou desligar.
Enquanto está ligado, cada solicitação de pull abre como rascunho, e **Enviar para revisão** no cartão dela a marca como pronta para revisão.
Se o serviço do projeto recusa rascunhos, a solicitação de pull não abre até você desligar esta opção.

Mesmo com esta opção desativada, você pode enviar um rascunho existente da tarefa para revisão sem aprovar a mesclagem.

**Cartões de decisão** decide quem responde aos cartões de decisão de um tripulante neste repositório.
**Me perguntar**, o padrão, espera por você em cada cartão.
**Recomendar padrões** continua esperando por você, com as respostas recomendadas de cada cartão já marcadas, então um toque na opção sugerida as aceita.
**Decidir automaticamente** aceita na hora a opção sugerida e as respostas recomendadas de cada cartão, e uma nota mostra o que foi decidido; responda embaixo dela para mudar o rumo.
Mesclar, segredos, gastos, logins e outros consentimentos sempre perguntam a você.
Para definir só em uma tarefa, peça ao seu imediato.

**Cuidado** define o quanto o trabalho é verificado: **Rápido**, **Padrão** ou **Cuidadoso**.
A descrição de uma solicitação de pull traz a história da mudança sem linhas ocultas.
No GitHub, uma mudança **Cuidadoso** termina a descrição com um registro de revisão, oculto na página, só quando as verificações do projeto leem um.

**Informar a ajuda de IA** fica ligado em um projeto cujas mudanças passam por solicitações de pull.
Quando um tripulante revisa a solicitação de pull de outra pessoa, o comentário que ele publica começa com uma linha dizendo que um tripulante do Infinitary o escreveu.
Mude a linha e pressione **Salvar**, ou desligue a chave para deixá-la de fora.

## Ajustes a partir dos arquivos de um projeto {#settings-from-a-projects-files}

Um repositório pode definir seu próprio **Escopo**, **Cuidado**, **Exigir verificações nas solicitações de pull** e **Branch de trabalho** em `.infinitary/settings.json` no seu branch padrão, para que todos que trabalham nele os compartilhem.
Um ajuste que o arquivo nomeia aparece na página do projeto com o arquivo e a versão de onde veio, e só muda no arquivo.
Uma alteração que o Infinitary não mesclou espera por **Aplicar** na página do projeto.
Veja [Arquivos do projeto](/pt-br/project-files/) para cada ajuste, um exemplo e o que fica em Ajustes.

## As contas de um projeto {#the-accounts-a-project-uses}

Assim que uma conta é limitada com **Usar em**, a página de um projeto em **Ajustes → Projetos** mostra uma linha **Contas**: as contas em que o trabalho dele pode rodar, no computador onde seu imediato mora e nos seus outros computadores.
Para mudar, abra o menu da conta em **Ajustes → Inteligência** e escolha **Usar em**; veja [Escolher o que cada conta faz](/pt-br/subscriptions-and-quota/#choose-which-account-does-what).
Se nenhuma conta puder rodar o projeto, o trabalho dele espera até que alguma possa.

## Remover um projeto {#remove-a-project}

1. Abra o projeto em **Ajustes → Projetos**.
2. Pressione **Remover** na última linha dele.
3. Pressione **Remover** de novo para confirmar.

Remover tira o projeto da lista.
A pasta dele e as tarefas terminadas ficam.
Se você adicioná-lo de novo, o Infinitary usa a pasta que ele deixou na sua pasta de projetos em vez de clonar uma segunda cópia, e o projeto recomeça com os ajustes padrão.
Se o projeto ainda tiver tarefas, o Infinitary diz quais são, e você as termina ou abandona antes.

Em um projeto com vários repositórios, **Remover** tira o repositório cuja aba está escolhida, e o projeto fica com os outros.

## Próximos passos {#next}

- [Tarefas e tripulantes](/pt-br/tasks-and-crewmates/)
- [Cartões e decisões](/pt-br/cards-and-decisions/)
