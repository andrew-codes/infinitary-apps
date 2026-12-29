---
title: Seus outros computadores
description: Adicione seus outros computadores para controlar seu imediato de qualquer um deles, deixar que eles rodem o trabalho dos seus projetos e manter uma cópia que possa assumir.
---

Se sua organização desativar o acesso remoto em um computador gerenciado, apenas a janela e a linha de comando dele podem acessar o imediato e a tripulação. Os dispositivos emparelhados continuam na lista e podem se reconectar quando a restrição for removida.
Em um computador assim, a primeira abertura do Infinitary oferece só **Este computador**.

Seu imediato mora em um computador.
As tarefas, os cartões e a conversa dele ficam lá.
De qualquer computador que você adicionar, você pode controlar seu imediato, e qualquer computador que você adicionar pode rodar o trabalho de um projeto.

Você encontra tudo isso em Ajustes → **Dispositivos**, em **Seus dispositivos**.
Abra os Ajustes com ⌘, (Ctrl+, no Linux e no Windows).

## O computador onde seu imediato mora {#the-computer-where-your-first-mate-lives}

Escolha um computador que fique ligado o máximo possível.
Seus outros computadores e seu celular precisam dele acordado, com o Infinitary aberto.
A primeira abertura do Infinitary pergunta onde seu imediato deve morar: **Este computador**, **Outro computador** ou **Um que já está rodando** (veja [Primeira abertura](/pt-br/first-launch/)).
Você pode [mudar seu imediato de computador](#move-your-first-mate) depois.

Enquanto ele estiver em repouso ou fora de alcance:

- Outro computador mostra a última coisa que viu e diz “As alterações estão desativadas”.
  Uma mensagem que você digita lá não é enviada, e suas palavras ficam na caixa de mensagem até aquele computador voltar.
- As automações só rodam enquanto o Infinitary estiver aberto lá e o computador estiver acordado.
  Uma execução perdida nesse meio-tempo acontece uma vez quando ele volta.

## O mapa dos seus dispositivos {#the-map-of-your-devices}

Em **Seus dispositivos**, Ajustes → **Dispositivos** desenha seus dispositivos como um mapa.

<img class="picture-dark" src="/pictures/devices-map-dark.webp" alt="O mapa em Ajustes, Dispositivos: Este computador, marcado Computador principal, no centro, com build-box, MacBook Air, iPhone e iPad ao redor. Os traços dizem Conectado, Fora de alcance e, em laranja, Sem Tailscale; a barra acima diz 3 de 4 conectados e 2 de 5 no Tailscale ao lado de Mapa e Lista, e uma legenda abaixo nomeia cada traço." width="1056" height="486" />
<img class="picture-light" src="/pictures/devices-map-light.webp" alt="O mapa em Ajustes, Dispositivos: Este computador, marcado Computador principal, no centro, com build-box, MacBook Air, iPhone e iPad ao redor. Os traços dizem Conectado, Fora de alcance e, em laranja, Sem Tailscale; a barra acima diz 3 de 4 conectados e 2 de 5 no Tailscale ao lado de Mapa e Lista, e uma legenda abaixo nomeia cada traço." width="1056" height="486" />

O computador onde seu imediato mora fica no centro, marcado **Computador principal**, com seus outros computadores e celulares ao redor.
O mapa mostra até oito de cada vez; com mais, **Anterior** e **Próximo**, embaixo dele, viram a página.
Um traço liga cada dispositivo ao centro, e as palavras dele dizem como está essa conexão:

- **Conectado**, em um traço contínuo.
- **Conectando**, em um traço pontilhado.
- **Fora de alcance**, em um traço interrompido.
- **Entrando**, enquanto esse dispositivo entra no Tailscale.
- **Sem Tailscale**, em laranja, quando essa conexão não pode usar o Tailscale (veja [Tailscale integrado](#built-in-tailscale)).

Um dispositivo pode dizer mais embaixo do nome, como **Atualizando**, **Reiniciando**, **Conectado · sem novo trabalho** quando ele precisa de uma atualização antes de pegar novo trabalho, ou **Janela conectada · trabalho indisponível** enquanto o Infinitary está aberto lá e o trabalho dele ainda não começou.
A barra acima do mapa conta seus dispositivos, como “3 de 4 conectados” e “2 de 5 no Tailscale”; a segunda contagem inclui o computador onde seu imediato mora.

Selecione um dispositivo para mostrar a linha dele embaixo do mapa, com os detalhes, os botões e o menu dele.
Quando você abre Dispositivos, o computador onde seu imediato mora já está selecionado.
Sempre que esta página falar da linha de um computador, selecione primeiro esse computador.

**Lista**, ao lado de **Mapa** no canto superior direito, mostra todos os dispositivos de uma vez, cada um com o estado por extenso, e mantém o dispositivo que você selecionou.
Uma janela estreita demais para o mapa mostra a lista no lugar dele.
Pelo teclado, Tab chega a **Mapa**, **Lista** e aos dispositivos; em um dispositivo, as setas passam para o próximo ou o anterior, e Enter o seleciona.

## Adicionar um computador {#add-a-computer}

1. No computador onde seu imediato mora, abra Ajustes → **Dispositivos**.
2. Pressione **+ Um computador**.
3. Digite o endereço do outro computador e pressione **Adicionar**.

Adicionar um computador pelo endereço é o jeito de começar: o computador onde seu imediato mora depois mantém o outro atualizado e chega até ele sozinho, sem precisar ir até lá depois da configuração.
Digite o endereço que você usa com SSH para o outro computador, como `you@mini.local`.
O Login Remoto precisa estar ativado lá; no Linux, o servidor SSH dele.
Os computadores da mesma rede aparecem em **Nesta rede**, para você escolher um.
Você também pode pedir ao seu imediato para adicionar um computador, e ele recomenda o endereço.

Em um Mac novo ou em um computador Linux x64 ou ARM64 novo, a primeira abertura do Infinitary mostra o endereço a digitar: escolha **Um que já está rodando** e depois **Configurar pelo computador do seu imediato**.
Ela mostra primeiro o endereço do computador que você está usando na rede privada, como o do Tailscale, e depois o endereço dele na rede local, cada um com **Copiar**.
Assim que o computador onde seu imediato mora adicioná-lo, essa janela abre seu imediato sozinha, desde que nada tenha sido configurado nela ainda.
Uma janela em que você já fez login, adicionou um projeto ou conversou com o imediato dela mantém o próprio imediato, e o mesmo vale para uma janela ao lado de um Infinitary que você mesmo iniciou pelo Terminal.
Se o Infinitary estava fechado naquele computador quando ele foi adicionado, ele abre seu imediato na próxima vez que iniciar, seja o que for que tenha sido configurado nele.
Um PC com Windows entra com **Colar o link dele**, também em **Um que já está rodando**.

Abaixo do endereço, **Não dá para ativar o Login Remoto lá?** oferece outros dois jeitos.
Cada um adiciona um computador que pode fazer o que dizem os interruptores acima deles (veja [Adicione um computador que só aceita trabalho](#add-a-computer-that-only-takes-work)).

**Colar um link no Infinitary de lá**, quando você está naquele computador, ou quando ele é um PC com Windows.
Copie o link e abra o Infinitary no outro computador pela primeira vez.
Quando seu imediato perguntar onde ele deve morar, escolha **Um que já está rodando**.
Depois, em **Seu imediato está em outro computador**, escolha **Colar o link dele**, cole-o e pressione **Continuar**.
O Infinitary pergunta uma vez se você quer controlar seu imediato de lá; pressione **Controlar daqui**.

**Executar um comando lá**, quando você consegue digitar no Terminal de lá, mas o Login Remoto está desativado.
Copie o comando e rode-o uma vez no Terminal do outro computador, como o usuário que deve rodar o trabalho dele.
Ele baixa o Infinitary do computador onde seu imediato mora, então os dois precisam estar na mesma rede.

Quando seu imediato mora em um PC com Windows, **+ Um computador** oferece só o link e o comando.

Um link ou comando funciona uma vez, por dez minutos, e você pode pressionar **Parar** antes disso.
Você também pode entrar a partir do outro computador: na primeira abertura dele, escolha **Um que já está rodando**, depois **Entrar pelo endereço**, e digite o endereço do computador onde seu imediato mora.

## Controlar seu imediato de outro computador {#control-your-first-mate-from-another-computer}

Depois que um computador entra, abrir o Infinitary nele mostra seu imediato.
O topo da janela mostra o nome daquele computador depois de um ponto; deixe o ponteiro sobre o ponto, ou chegue até ele com Tab, para ler “Controlando” e esse nome.
Seus cartões, tarefas e conversa ficam no computador onde seu imediato mora.

Cada computador mantém seus ajustes de Aparência, Teclado e Painéis, além da tecla de ditado, do botão para ativá-lo e do modelo de fala próprios.
Seus próprios temas e estilos de música são a exceção: todos os computadores mostram os mesmos, guardados no computador onde seu imediato vive, e cada computador continua escolhendo qual usa e qual toca.
Quando você pede ao seu imediato para mudar um desses ajustes a partir de um computador, ele lê e muda nesse computador, a menos que você cite outro.
As outras seções dos Ajustes são lidas e alteradas no computador onde seu imediato mora.
Um painel que muda ajustes, como **Lotes**, também funciona lá: os ajustes do seu imediato mudam no computador onde ele mora, e a aparência do computador que você está usando muda nele.
Em Ajustes → **Geral**, você pode mudar **Abrir ao fazer login** ou reativar **Seus painéis** após um travamento, mesmo sem uma janela aberta nesse computador.

Para parar, abra Ajustes → **Dispositivos** nesse computador e pressione **Sair**.
Para desligar um computador do computador onde seu imediato mora, abra o menu dele, os três pontos na linha dele, e escolha **Remover**.
Um computador que só controla seu imediato precisa de um novo link para voltar.

## Controlar por um navegador web {#control-from-a-web-browser}

Um navegador que você pareia mostra a mesma janela que o Infinitary, com seus cartões, tarefas e conversa.
Ele controla seu imediato como outro computador faz.

1. No computador onde seu imediato mora, abra Ajustes → **Dispositivos**.
2. Em **Navegadores**, pressione **Controlar por um navegador web**.
3. Nesse computador, pressione **Abrir**, ou copie o link para uma versão atual do Chrome, Edge, Firefox ou Safari nele.
   Em outro dispositivo da sua rede Tailscale, leia o código ou abra o segundo link.

Cada link funciona uma vez, por dez minutos.
O navegador guarda uma chave que nunca sai dele, então não precisa de link de novo.

Para abrir de outro dispositivo, ative o **Tailscale integrado** em Ajustes → **Dispositivos** no computador onde seu imediato mora, ou rode o app do Tailscale nele, e ative MagicDNS e HTTPS nos ajustes de DNS do Tailscale.
Depois pressione **Obter o certificado**.
O certificado do Tailscale coloca o nome desse computador em registros públicos de certificados, que qualquer pessoa pode ler.
Enquanto o Tailscale integrado está ativado, o segundo link usa o nome próprio dele, que começa com `infinitary-`.

Em um celular, ou em qualquer janela de navegador com menos de 960 pixels de largura, você vê as telas do Infinitary no iPhone: **Início**, **Tarefas**, **Atividade** e **Painéis**, com Ajustes no topo.
Deslize um cartão para ver o próximo.

Um navegador não tem ditado, tecla que mostra cartões sobre outros apps nem atualizações próprias.

Um navegador pode avisar você de cartões novos e de respostas às suas mensagens, mesmo com a página dele fechada.
Nesse navegador, abra Ajustes → **Dispositivos**, pressione **Ativar notificações** e permita quando o navegador perguntar.
No celular, esse botão fica em Ajustes → **Este celular** → **Notificações**.
A linha de cada navegador diz se as notificações dele estão ativadas e quando a última foi exibida.
Nada é enviado enquanto você está em um computador ou página que mostra seu imediato.
Em um iPhone ou iPad, primeiro adicione a página à Tela de Início pelo menu **Compartilhar** do Safari e depois pareie-a ali com um link novo de **Controlar por um navegador web**.

Para desligar um navegador, pressione **Remover** na linha dele; qualquer aba que ele tenha aberta para na hora.

## Manter vários imediatos {#keep-several-first-mates}

Um computador pode manter vários imediatos, como o seu e um em outro computador, e a janela mostra um de cada vez.
Para adicionar um, abra os Ajustes → **Dispositivos** e, em **Adicionar outro imediato**, escolha **Colar o link dele** ou **Entrar pelo endereço**.
Seus outros imediatos continuam, e um imediato mantido no computador que você está usando segue rodando.
Na primeira abertura, quando nada foi configurado ainda, entrar substitui o imediato próprio do computador que você está usando, e a pergunta antes de entrar diz o que acontece.
Um computador que tem seu próprio imediato, ou executa trabalho para um, só controla os imediatos que adiciona, e o trabalho deles não roda ali.

Com mais de um, o canto superior esquerdo da janela mostra o nome do imediato exibido.
Clique nele, ou use ⌘I (Ctrl+I no Linux e no Windows), para trocar: o menu lista cada imediato e se ele responde daqui, depois **Adicionar outro imediato** e **Gerenciar imediatos**.
Cada imediato que você mantém e não está exibido envia seus cartões para cá como notificações, cada uma com o nome dele; clique em uma para exibir esse imediato e o cartão.

A linha de cada imediato em Ajustes → **Dispositivos** oferece **Sair**, esteja ele exibido ou não.
Ao sair do exibido, a janela mostra o que você exibia antes.

## Renomear um computador {#rename-a-computer}

Cada computador que você adiciona, seu celular e o computador onde seu imediato mora podem ter um nome escolhido por você.
Abra o menu da linha dele, os três pontos, e escolha **Renomear**, ou peça ao seu imediato para renomeá-lo.
Digite o nome e pressione Enter: todos os lugares do Infinitary passam a mostrá-lo, e o nome próprio dele continua selecionando-o quando você pede por ele.
Deixe o nome vazio para voltar ao nome próprio dele.
Um nome que outro dos seus dispositivos já mostra é recusado.

## Escolha o que um computador pode fazer {#choose-what-a-computer-can-do}

Cada computador da sua lista tem interruptores em **O que ele pode fazer**, na linha dele em Ajustes → Dispositivos.
**Pode controlar seu imediato**: o Infinitary aberto lá mostra seu imediato e os cartões dele.
Desative, e as janelas desse computador são cortadas na hora; ele continua na sua lista e continua executando trabalho.
**Pode aceitar trabalho**: novas tarefas podem começar lá.
Desative, e as tarefas que já estão lá terminam lá, nenhuma tarefa nova começa lá, e os projetos dele rodam no computador onde seu imediato mora.
Desativar um interruptor pergunta antes, e desativar o último que restar de **Pode controlar seu imediato**, **Pode aceitar trabalho** e **Pode executar seu imediato** (abaixo) pergunta se você quer remover o computador.
Um interruptor que um computador não pode usar fica desativado e diz por quê: um celular só controla, por exemplo.

Em qualquer janela que controla seu imediato, um computador que roda trabalho tem mais dois interruptores:

- **Pode executar seu imediato**: ele mantém uma cópia ao vivo do seu imediato, para poder [assumir](#take-over).
- **Executa seu imediato**: seu imediato roda lá.
  Só um computador o executa, e esse computador sempre pode controlá-lo e executá-lo.
  Ative-o em outro computador para [mudar seu imediato](#move-your-first-mate) para lá.

Nenhum interruptor espera por outro.
No computador que executa seu imediato, desativar **Executa seu imediato**, **Pode executar seu imediato** ou **Pode controlar seu imediato** pergunta antes para qual computador seu imediato se muda.

### O horário em que um computador aceita trabalho {#the-hours-a-computer-takes-work}

Em **Pode aceitar trabalho**, cada computador que roda trabalho, incluindo aquele onde seu imediato mora, diz quando aceita o trabalho que o app envia para ele por conta própria: a qualquer hora, ou só no horário que você deu a ele.
**Alterar horário** abre o horário ali mesmo: escolha os dias, uma hora em **De** e outra em **Até** para cada horário, e pressione **Salvar horário**; um fim antes do início passa da meia-noite.
**A qualquer hora** limpa o horário.
Você também pode dizer ao seu imediato, com suas próprias palavras, quando um computador deve aceitar trabalho, e ele define o mesmo horário a partir das suas palavras.

Fora do horário dele, o app não envia nenhuma tarefa nova para esse computador: ele escolhe outro computador, ou a tarefa espera e diz quando o horário do primeiro computador começa.
O trabalho que já está lá quando o horário dele termina se muda para outro computador no fim do seu turno, ou pausa até o horário começar de novo.
Uma tarefa que você envia para um computador pelo nome, ou que começa com **Começar agora**, continua saindo a qualquer hora e segue rodando ali até terminar.

### Adicione um computador que só aceita trabalho {#add-a-computer-that-only-takes-work}

**+ Um computador** mostra os mesmos dois interruptores em **O que ele pode fazer**, os dois ativados, acima do endereço, do link e do comando.
Para adicionar um computador que só roda o trabalho dos seus projetos, desative **Pode controlar seu imediato** ali e depois adicione-o pelo endereço, por um link ou por um comando.
Para adicionar um que só controla seu imediato, desative **Pode aceitar trabalho** em vez disso.
Não dá para desativar os dois: desativar o que ainda está ativado ativa o outro.

O computador entra com o que você escolheu, nada além disso.
O link dele avisa isso onde você o cola, e **Aceitar trabalho para ele** substitui **Controlar daqui**; o comando avisa no Terminal; a Atividade avisa quando ele entra.
Um computador que já tem um imediato próprio só pode entrar para controlar o seu, então um link que só aceita trabalho não funciona lá.
Aqui você não escolhe se seu imediato se muda para esse computador: depois que ele entrar, você escolhe isso na linha dele.
Você também pode pedir ao seu imediato um computador que só aceita trabalho; o cartão dele abre **+ Um computador** com esse interruptor já desativado.

## Um computador que roda trabalho {#a-computer-that-runs-work}

Qualquer computador que você adicionar pode rodar o trabalho de um projeto, sem nenhuma janela aberta lá.
Ele faz login nas próprias assinaturas, e uma tarefa que roda lá usa só essas.
Faça login dele em uma assinatura em Ajustes → **Inteligência**, onde os logins de cada computador ficam em uma aba com o nome dele.
Depois dê um projeto a ele.

Em Ajustes → **Projetos**, abra um projeto e defina **Roda em**: **Automático**, **Este computador**, que é o computador onde seu imediato mora, ou um de **Seus computadores**.
Enquanto aquele computador estiver fora de alcance, as tarefas do projeto esperam, e nunca rodam no computador onde seu imediato mora no lugar dele.

Um projeto que existe só no computador onde seu imediato mora também pode rodar nos seus outros computadores.
O Infinitary envia a esse computador o histórico do projeto, e o trabalho de cada tarefa volta para ser mesclado na pasta do projeto.

Quando o app escolhe o computador de uma tarefa, suas diretrizes permanentes podem dizer qual deles pega trabalho, como “faça o trabalho de cobrança no iMac” ou “não enquanto eu estiver usando”.
Ele as lê quando a tarefa começa, e a tarefa espera enquanto uma diretriz mantém trabalho novo fora de um computador por enquanto.
Ele só segue uma diretriz sobre alguém usar um computador quando um dos seus próprios modelos faz a escolha, não o **Jev** nem outro modelo de decisão.
Um computador com Linux não consegue saber se alguém está usando ele.
Uma tarefa que você começa com **Começar agora** começa mesmo assim.
Ajustes → **Dispositivos** cita a diretriz na linha de cada computador, e a **Atividade** da tarefa diz qual diretriz ela seguiu.
O horário de um computador é um ajuste próprio dele, descrito acima; uma diretriz que cita horas não o define.
O trabalho que já está rodando fica onde está quando alguém começa a usar o computador dele.
O horário do computador ainda pode mudá-lo ou pausá-lo, e uma execução pesada que esperou 30 minutos na fila ainda pode mudá-lo.
Uma tarefa que você colocou em um computador ou manteve nele fica, e também uma cuja mudança você cancelou depois que o horário do computador terminou.
Quando uma diretriz pede algo sobre seus computadores que nada consegue seguir, como quantas tarefas um deles pega, seu imediato avisa você.

Um computador também pode rodar trabalho como outro usuário no computador onde seu imediato mora.
Pressione **+ Rodando como outro usuário** para criar o comando dele.

Remover um computador que roda trabalho traz de volta primeiro o trabalho não mesclado dele.

**Reiniciar o Infinitary** na linha de um computador inicia o Infinitary lá de novo, como fechar e abrir, sem mudar nada lá.
O trabalho da tripulação dele é salvo primeiro, por no máximo um minuto, e **Reiniciar mais tarde** desiste do reinício enquanto salva.
Um computador que você adicionou pelo endereço reinicia pelo seu SSH, o que funciona mesmo quando o Infinitary lá está travado.
Seu imediato também pode reiniciar um quando você pede.

Seu imediato sabe quais dos seus computadores ele alcança com sua chave SSH: os que você adicionou pelo endereço.
Um computador em que o Infinitary precisou colocar a própria chave com uma senha não está entre eles.
Em um deles, ele usa primeiro ações dos Ajustes, como atualizar ou reiniciar.
Para um passo que nenhuma ação cobre, como ler um registro lá, ele inicia uma tarefa no computador onde mora, que faz só esse passo pelo seu SSH e deixa todo o resto lá como está.

Um computador Linux vinculado que executa o Infinitary a partir de um pacote pode se atualizar sozinho se conseguir executar uma cópia sem desativar a sandbox.
Em Dispositivos, ele aparece como executando sua própria cópia do Infinitary.
O pacote e o comando `infinitary` permanecem na versão instalada. Remover o computador apaga a cópia e mantém o pacote.
Se o computador não puder manter sua própria cópia, atualizar o pacote do Ubuntu ainda exige um clique e a senha da conta.

## Manter um computador acordado enquanto trabalha {#keep-a-computer-awake-while-it-works}

Enquanto sua tripulação trabalha em um computador, o Infinitary impede que esse computador durma quando está ocioso, desde que esteja na tomada.
Isso inclui um comando que sua tripulação deixou rodando em segundo plano, até ele terminar.
Na bateria, ele dorme como sempre.
A tela ainda pode apagar, e fechar a tampa de um notebook ainda o faz dormir.
A linha de cada computador em Ajustes → **Dispositivos** diz o que ele faz, como **Fica acordado enquanto trabalha** ou **Dorme como sempre: na bateria**, e cita a diretriz que decidiu, se houver.
Para mudar, diga ao seu imediato, por exemplo "Deixe meu MacBook dormir depois das 22h" ou "Mantenha o Mac mini acordado mesmo na bateria", e guarde isso como diretriz.
Um computador Linux cuja área de trabalho não oferece um modo de impedir o sono, e que não tem `systemd-inhibit`, não pode ser mantido acordado, e a linha dele diz isso.

## Deixe as execuções pesadas esperarem a vez {#let-heavy-runs-wait-their-turn}

As execuções pesadas da sua tripulação, como instalações, builds e suítes de testes, começam na hora em todo computador, a menos que você ative o **Agendador de recursos do sistema** desse computador.
Ative-o em Ajustes → **Dispositivos**, em **Enquanto trabalha** na linha desse computador, e as execuções pesadas dele esperam a vez delas para que ele mantenha processadores e memória suficientes.
O registro da tarefa então mostra uma execução que aguarda a vez, e ela começa sozinha assim que houver espaço.
Desativá-lo enquanto há execuções esperando pede confirmação primeiro e diz quantas começam na hora.
As execuções já em andamento continuam de qualquer forma.
Depois da atualização que o trouxe, um computador cuja tripulação tinha execuções esperando ou rodando o manteve ativado; os outros começam com ele desativado.

Quando outro computador pode pegar esse trabalho agora, ele não espera por horas.
Quando uma execução já esperou 30 minutos, o app passa a tarefa dela para um computador que aceita trabalho, está dentro do seu horário, não tem nenhuma execução pesada e tem espaço para ela, a menos que você tenha escolhido ou mantido o computador da tarefa ou que suas diretrizes digam outra coisa.
Ela se muda no fim do turno, sua execução mantém o lugar na fila, e a **Atividade** da tarefa diz quanto tempo ela esperou e para onde foi.

## Espaço em disco em um computador que executa tarefas {#disk-space-on-a-computer-that-runs-work}

A Atividade avisa uma vez quando o disco pode ficar cheio em até duas horas ou tem menos de 20 GiB livres, mesmo quando a tripulação não está trabalhando.
Seu imediato avisa o tripulante cuja tarefa está gravando o arquivo ou consulta você se a tripulação não puder agir.
Um aviso não impede que novas tarefas sejam iniciadas.
Enquanto o disco que guarda o trabalho de uma tarefa tiver menos de 10 GiB livres, o computador dela, se o Agendador de recursos do sistema estiver ativado, roda uma execução pesada por vez nesse disco, como uma instalação, um build ou uma verificação, para que um disco pequeno também conclua seu trabalho; as que já estão rodando continuam.
O registro da tarefa mostra uma execução que aguarda a vez como aguardando espaço em disco, com o espaço livre, e ela começa sozinha assim que a execução anterior termina ou o disco tiver mais.
Se o espaço livre em um Mac cair abaixo de 10 GiB, o Infinitary pode pausar um programa de uma tarefa cujo arquivo continua crescendo e ocuparia todo o disco em 30 minutos.
A atividade e o registro da tarefa mostram qual programa foi pausado. As outras tarefas continuam, e nada é pausado quando o pouco espaço livre permanece estável.
O tripulante pode encerrar ou retomar o programa. O Infinitary nunca o retoma automaticamente.

## Mover uma tarefa para outro computador {#move-a-task-to-another-computer}

Uma tarefa iniciada pode ir para outro computador que roda trabalho.
Abra o registro dela, pressione **Mover para um computador** e escolha para onde ela vai.
Ela mantém a chave, o branch, os arquivos e o registro.
A tarefa muda assim que o tripulante dela termina o que está fazendo; até lá, você pode pressionar **Cancelar mudança**.

Quando o computador em que uma tarefa roda está desligado ou fora de alcance, **Mover para um computador** ainda funciona.
A tarefa continua então a partir do commit mais recente que o computador onde seu imediato mora trouxe dele.
Antes de você mover, uma linha embaixo dos computadores nomeia esse commit, diz há quanto tempo ele foi trazido e lista o que fica para trás no outro computador: os commits depois desse, as edições ainda sem commit, os arquivos que o git não acompanha e os arquivos das pastas da tarefa lá.
Pressione **Mover sem isso** para seguir com a mesma tarefa, os cartões e o branch dela no computador que você escolher, em uma nova conversa que é avisada do que pode estar faltando.
Uma mudança que esperava o tripulante quando esse computador ficou fora de alcance oferece **Mover sem isso** ao lado de **Cancelar mudança**, e também uma cujo computador continua conectado mas não responde nada há 15 minutos.
Quando o outro computador volta, ele para de trabalhar na tarefa e salva o trabalho não mesclado dele no computador onde seu imediato mora.

## Arquivos em outro computador {#files-on-another-computer}

Um tripulante pode copiar um arquivo de outro dos seus computadores para a tarefa dele, para lê-lo.
Ele só lê: nada é escrito em outro computador.
Cada cópia acrescenta uma linha à Atividade da tarefa, com o nome do arquivo e o computador de onde ele veio.

## Mudar seu imediato de computador {#move-your-first-mate}

Você pode mudar seu imediato, manter uma cópia ou escolher entre dois imediatos sem abrir uma janela no computador onde seu imediato mora.
Se o computador que você usa roda trabalho, você pode mudar seu imediato para ele. A janela acompanha seu imediato após a mudança.
Ative **Executa seu imediato** na linha de um computador que roda trabalho para levar seu imediato para lá.
Uma lista mostra antes qualquer coisa que esteja no caminho, e só **Mudar agora** começa a mudança.
A lista também verifica se seus outros dispositivos alcançariam seu imediato lá: aquele computador escuta por um momento em cada endereço que daria a eles, e o computador onde seu imediato mora o chama lá.
Com o Tailscale integrado ligado lá, ele também escuta pelo Tailscale, e o computador onde seu imediato mora tenta esse endereço pelo próprio Tailscale integrado; quando um endereço responde, a lista o nomeia e diz se respondeu pelo Tailscale.
Quando nenhum responde, a lista nomeia cada endereço e o motivo, e **Mudar agora** fica desligado; se o firewall daquele computador pode bloquear seus dispositivos, a lista mostra o comando que os deixa entrar.
Se você souber outro endereço para esse computador, como uma porta encaminhada, escolha **Informar outro endereço**, digite-o e selecione **Verificar**.
Se o novo computador responder nesse endereço, seus dispositivos o tentam primeiro após a mudança.
Num Mac em que o macOS não deixou o Infinitary usar sua rede local, a lista diz isso e nomeia onde permitir: Ajustes do Sistema › Privacidade e Segurança › Rede Local.
Seus outros computadores, janelas e celulares conectados também o chamam, cada um pelo próprio Tailscale integrado quando ligado, e a lista nomeia os que chegaram; um que não conseguiu aparece como aviso com cada endereço que tentou, e **Mudar agora** continua disponível, já que você talvez alcance seu imediato de outro jeito depois da mudança.
A lista também oferece **Iniciar o imediato ao fazer login em Mac mini**, com o nome desse computador, e a opção fica ativada a menos que você a desmarque.
Quando seu imediato chega, Atividade diz se ele inicia lá ao fazer login; você pode mudar isso depois com **Abrir ao fazer login** em Ajustes → **Geral** em qualquer janela que controle seu imediato.
Quando ele roda lá, esse computador pode controlar e executar seu imediato.
O computador que ele deixou continua aceitando trabalho, e mantém **Pode controlar seu imediato** e **Pode executar seu imediato** ativados, a menos que você tenha desativado um deles para começar a mudança.
Ele mantém as assinaturas e os outros logins que seu imediato tinha ali, então aceita trabalho sem pedir que você entre de novo.
Para levar seus [Segredos](/pt-br/secrets/#when-your-first-mate-moves), confirme no computador que seu imediato deixa ou no Mac ou PC com Windows que você usa se ele puder aprovar. No novo computador, entre apenas nas assinaturas que faltam.
O que esse computador já executava para você passa a ser do seu imediato: as assinaturas, os outros logins e as tarefas dele, então ele continua sendo um só computador na sua lista.
Se o seu imediato se mudou para lá numa versão anterior, ele faz o mesmo na primeira vez que inicia depois de uma atualização, e Atividade avisa uma vez; se não conseguir, a linha desse computador em Ajustes → **Dispositivos** diz isso, o trabalho dele continua rodando como antes e o seu imediato tenta de novo depois da próxima atualização.
Quando falta a um computador o espaço em disco de que a mudança precisa, **Procurar espaço para liberar** abaixo dessa linha pede ao seu imediato que verifique lá; o cartão dele lista o que pode sair, e nada é apagado sem a sua escolha.

## Manter uma cópia em outro computador {#keep-a-copy-on-another-computer}

Um computador que roda trabalho pode manter uma cópia ao vivo do registro do seu imediato.
Se o computador onde seu imediato mora se perder, ou ficar fora de alcance por muito tempo, esse computador pode [assumir](#take-over).

1. Em qualquer janela que controle seu imediato, abra Ajustes → **Dispositivos** e escolha o computador que vai guardar a cópia.
2. Ative **Pode executar seu imediato** na linha dele.

Ele faz uma cópia completa e depois recebe cada mudança que seu imediato salva.
Abaixo desse interruptor, a linha dele diz em que ponto a cópia está, como **Cópia em dia** ou **Cópia se atualizando · 3 mudanças**, e, enquanto ele estiver fora de alcance, **Cópia das** e um horário.
Você pode manter uma cópia em mais de um computador.

A cópia guarda as tarefas, os cartões, a conversa, o conhecimento e as automações do seu imediato.
Esse computador nunca a abre até assumir.
Sozinha, a cópia não guarda nenhum dos seus projetos, logins ou Segredos:

- Quando ele assume, cada projeto é clonado de novo de onde o projeto fica.
  Um projeto guardado só no computador que se perdeu começa vazio lá.
- **Pronto para assumir**, abaixo do interruptor, lista o que esse computador ainda precisaria, como um login próprio em cada assinatura que seu imediato usa e onde seus projetos ficam.
  Um botão para cada um, como **Fazer login em GitHub lá**, começa esse login a partir desta janela.
- **Guardar os Segredos lá**, na mesma lista, mantém seus Segredos com a cópia assim que você confirma nesse próprio computador.
  Veja [Segredos](/pt-br/secrets/#when-your-first-mate-moves).

Desativar **Pode executar seu imediato**, ou **Parar de manter uma cópia** nessa lista, encerra a cópia, e esse computador a exclui assim que estiver ao alcance.

Antes de uma mesclagem, de um push ou do uso de um segredo, seu imediato espera até que cada cópia ao alcance tenha todas as mudanças até ali.
Um computador que assume sabe então o que já foi feito, e não faz de novo.

## Assumir {#take-over}

Enquanto o computador que executa seu imediato estiver fora de alcance, um computador que pode executar seu imediato pode assumir: seu imediato começa lá a partir da cópia.
Nada assume sozinho, e nenhum cronômetro decide: só o seu clique.

Abra o Infinitary em um computador que pode executar seu imediato e abra Ajustes → **Dispositivos**.
Se esse computador não puder controlar seu imediato, **Assumir** aparece no meio da janela dele em vez disso.
Se a janela dele mostrar outro imediato, **Assumir** aparece na linha do imediato que ele não pode controlar, no menu no topo da janela e em Ajustes → **Dispositivos**.
Em **Controlando**, **Assumir** diz de quando é esta cópia, e se o computador do seu imediato avisou que ia entrar em repouso ou que o Infinitary foi encerrado lá.
Ele lista também cada outra cópia, marcada com **pode ser mais recente** quando ela pode ter mais mudanças.
Se uma cópia mais recente estiver ao alcance, o computador que você está usando a traz primeiro.

1. Pressione **Assumir**.
2. Pressione **Assumir** de novo para confirmar, ou **Ficar** para deixar tudo como está.
3. No Mac, confirme com Touch ID ou sua senha; em um PC com Windows, com o Windows Hello ou sua senha do Windows.

Seu imediato então começa no computador que você está usando, que agora executa seu imediato.
Seus outros computadores e seu celular o encontram lá sozinhos, sem um novo link.
Um cartão lá pede cada login que falta, e você adiciona seus Segredos de novo, a menos que ele os tenha guardado.

Seu celular também pode pedir que um computador assuma.
Enquanto o computador onde seu imediato mora estiver fora de alcance, toque na linha abaixo da barra superior do celular que avisa isso, ou abra Ajustes no celular e toque no nome desse computador.
Ali aparece **Assumir** para cada computador que pode executar seu imediato, e depois é pedido Face ID ou o código.

### Se o computador perdido voltar {#if-the-lost-computer-comes-back}

Quando o computador que se perdeu volta, ele deixa de executar seu imediato e passa a manter uma cópia.
Em **Passou o posto**, os Ajustes → **Dispositivos** dele listam o que ele salvou depois da cópia, que nunca chegou ao seu imediato.
Ele pôs esse registro de lado, e nada o abre de novo.
Para liberar o espaço dele, remova-o em **Cópias antigas de uma mudança**, em Ajustes → **Geral**.

Se dois computadores disserem que executam seu imediato, Ajustes → **Dispositivos** pergunta em **Dois imediatos**: **Manter este**, ou manter o outro.
Em outra janela, cada botão mostra o nome do computador que você vai manter.
Mesclagens, pushes e usos de um segredo esperam até você escolher, e aquele que você não mantém deixa de executar seu imediato e passa a manter uma cópia do outro.

## Como os computadores se encontram {#how-computers-find-each-other}

No computador onde seu imediato mora, Ajustes → **Dispositivos** mostra **Como outros dispositivos encontram este computador**: **Nesta rede** e **Na sua rede privada**.
**Pela internet** diz “Nunca. O Infinitary não abre este computador para a internet.”
Para controlar seu imediato de outro lugar, coloque os dois computadores na mesma rede privada.

### Alcançar seu imediato em outro endereço {#reach-your-first-mate-at-another-address}

Um computador pode passar uma de suas portas para outro, como um PC com Windows para um sistema Linux que ele executa.
Seu imediato então responde em um endereço que o próprio computador dele não conhece.
Em um computador que o controla, enquanto ele está fora de alcance, abra Ajustes → **Dispositivos** e pressione **Alcançar … em outro endereço** abaixo da linha dele.
Digite o endereço, ou o endereço e a porta, e pressione **Tentar**.
O Infinitary guarda o endereço só se seu imediato responder ali com a própria chave, e então se conecta ali.
Seu imediato então oferece esse endereço aos seus outros dispositivos depois dos próprios, em **Endereços que seus dispositivos deram**, onde **Remover** o tira.

## Tailscale integrado {#built-in-tailscale}

Você também pode conectar um computador com o Infinitary diretamente à sua rede Tailscale sem instalar o app separado do Tailscale nele. Abra **Ajustes → Dispositivos**, ative **Tailscale** e entre na página do Tailscale. No computador onde seu imediato mora ou em qualquer computador de controle, você também pode ativar, entrar e sair do Tailscale integrado na linha de cada computador conectado em **Ajustes → Dispositivos**.
Em um computador que controla seu imediato, o botão do computador que você está usando fica na linha dele em **Seus dispositivos**, com o título **Tailscale neste computador**. Ele continua ali enquanto o computador onde seu imediato mora está fora de alcance, só nessa linha.

**Seus dispositivos** mostra quais dos seus dispositivos estão no Tailscale. Cada linha entre dois dispositivos diz **Sem Tailscale** em laranja quando uma das pontas está fora do Tailscale, e a barra conta quantos dos seus dispositivos estão nele. Um computador fora do Tailscale diz na linha dele que, de outra rede, não consegue alcançar o computador onde seu imediato mora. Um computador com o app separado do Tailscale conta como conectado. Um iPhone ou iPad diz se está no Tailscale, no Infinitary ou pelo app do Tailscale, e um que está fora diz na linha dele para ativar lá no Infinitary, em **Ajustes → Dispositivos**. Um telefone com uma versão mais antiga do Infinitary nunca avisa por conta própria.

Enquanto o Tailscale integrado estiver ativo, o computador aparece na sua tailnet como `infinitary-<computer>`, novos links de pareamento incluem seu endereço Tailscale e um computador de controle ou de trabalho com o Tailscale integrado ativado disca diretamente pelo seu próprio dispositivo quando os endereços locais não respondem. O acesso continua exigindo o pareamento do Infinitary e as chaves fixadas; o nome no Tailscale é exibido apenas como referência.

O Tailscale vê apenas que o computador está online na sua tailnet e retransmite pacotes WireGuard criptografados quando a conexão direta falha; ele nunca vê suas tarefas, mensagens, arquivos ou chaves, e o envio de logs do Tailscale é excluído na compilação.

Veja também [iPhone e iPad](/pt-br/iphone-and-ipad/) e [Solução de problemas](/pt-br/troubleshooting/).
