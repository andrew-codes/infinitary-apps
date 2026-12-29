---
title: Solução de problemas
description: Problemas comuns no Infinitary, as palavras que o app mostra para cada um e o que fazer.
---

Cada problema abaixo começa com as palavras que o Infinitary mostra para você.

## O Infinitary não responde {#infinitary-is-not-answering}

Aguarde enquanto as etapas avançam. Após 30 segundos na mesma etapa ou 3 minutos no total, tente reiniciar. Se não funcionar, tente iniciar aqui.
Se a janela indicar que a conexão local foi recusada após a inicialização, confira se o software de segurança permite conexões locais do Infinitary.
Em um Mac, se esta janela disser que seu imediato não conseguiu continuar rodando em segundo plano, pressione Iniciar aqui para executá-lo nesta janela. Depois abra Ajustes do Sistema › Geral › Itens de Início e ative o Infinitary se estiver desativado. Ele pode aparecer como Infinitary Labs, Inc.

Copiar detalhes inclui até 50 linhas de run.log. Relatar este problema abre um rascunho para revisar e enviar com uma conta do GitHub.
Confira se há dados privados no registro copiado antes de compartilhar. O rascunho público no GitHub não inclui o registro.

## Uma assinatura precisa que você faça login de novo {#a-subscription-needs-you-to-sign-in-again}

Você pode ver um cartão chamado “Seu imediato precisa que você faça login de novo”, ou uma assinatura em Ajustes → **Inteligência** que diz “Faça login de novo.”
O trabalho nessa assinatura espera: “O trabalho está pausado até você fazer login de novo.”

1. Pressione **Fazer login** no cartão, ou abra Ajustes → **Inteligência**.
2. Faça login nessa assinatura do jeito que seu provedor pedir.
3. O trabalho que estava esperando continua sozinho.

Uma tarefa que roda em outro computador usa o login próprio daquele computador, então faça login de novo para aquele computador, sob o nome dele.

## A franquia do seu plano acabou {#your-plans-allowance-ran-out}

Seu imediato mostra um cartão chamado “Seu imediato usou toda a franquia”.
Uma resposta a um tripulante nessa assinatura diz “Salva, ainda não enviada”, com o momento em que a franquia renova.
O trabalho continua sozinho assim que ela renova.
Quando a renovação está longe, seu imediato pode continuar antes o trabalho já começado, com outra conta ou outro modelo do mesmo nível.
Diga a ele para esperar, ou para perguntar a você antes, se preferir.

Para continuar antes:

- Pressione **Verificar a franquia de novo** se você mudou algo do lado do seu provedor.
- Se a verificação não encontrar mudança, o cartão também oferece tentar seu provedor de novo, como **Try Claude again**: suas palavras vão uma vez e, se a franquia ainda estiver esgotada, o imediato pausa de novo.
- Pressione **Mudar para** outro provedor, quando o cartão oferecer um.
- Peça ao seu imediato para passar o trabalho para outro modelo, ou [troque você mesmo o modelo da tarefa](/pt-br/tasks-and-crewmates/#switch-a-tasks-model).

Ajustes → **Inteligência** mostra quanto resta da franquia de cada plano, e quando ela renova.
Para o Claude, o Codex e o OpenCode Go, **Continuar com créditos** deixa uma conta seguir usando créditos configurados com seu provedor.

## Seu imediato não está respondendo {#your-first-mate-is-not-answering}

Se uma mensagem não trouxe nada de volta, um cartão diz “Seu imediato não respondeu à sua mensagem”.
Pressione **Perguntar de novo** para enviá-la mais uma vez, ou **Deixar assim**.

Se o próprio provedor não está respondendo, um cartão diz que ele “não está respondendo ao seu imediato agora”.
Pressione **Tentar o Claude de novo**, ou o mesmo botão com o nome do seu provedor, ou **Abrir Ajustes** para escolher outra assinatura.
Quando um provedor tem um problema passageiro, a Atividade avisa, e o app tenta de novo sozinho.

Se o seu provedor recusar o modelo do seu imediato três vezes do mesmo jeito, seu imediato para de tentar, e o cartão avisa.
Pressione **Mudar para** com o nome de outro modelo da mesma conta, ou **Abrir Ajustes** para escolher um por conta própria.
Suas mensagens ficam guardadas e são respondidas depois da mudança, e o modelo só muda quando você pressiona.

## Um tripulante está esperando {#a-crewmate-is-waiting}

Uma tarefa que diz **Aguardando você** tem um cartão para você.
Abra a tarefa, pressione **Mostrar o cartão** e decida.

Outras palavras em uma tarefa dizem o que a retém:

- “Aguardando as verificações”: o tripulante dela espera as verificações da solicitação de pull dela.
- “Tentando de novo no provedor”: o provedor falhou, e o app tenta de novo sozinho.
- “Travada no provedor”: o provedor recusou o mesmo pedido três vezes, e seu imediato está escolhendo o que fazer.
- “Bloqueada por outra tarefa”: ela começa assim que aquela tarefa terminar.
- “Aguardando enquanto outra tarefa trabalha”: aquele Mac está com pouca memória e começa uma tarefa por vez, então esta começa sozinha assim que a tarefa que trabalha lá pausar ou terminar.
- “Aguardando” e algo fora do app, como a versão de outro projeto: uma parte de um plano aprovado começa quando isso chegar.

## As verificações falharam em uma solicitação de pull {#the-checks-failed-on-a-pull-request}

Quando as verificações falham, o tripulante que fez a solicitação de pull as corrige e traz uma nova versão.
Um cartão de mesclagem então oferece **Mesclar depois de corrigir os erros**.
Se você pressioná-lo, sua mesclagem fica guardada: “Sua mesclagem aguarda uma correção: as verificações falharam.”
Ela acontece assim que as verificações da correção passarem, ou o tripulante pergunta de novo em um novo cartão se a correção mudou o trabalho.
Em uma tarefa que mescla por conta própria, ou quando uma das suas diretrizes permanentes abrange a correção, uma correção que mudou o trabalho é mesclada assim que as verificações dela passarem, sem perguntar de novo.

## Outro computador está fora de alcance {#another-computer-is-out-of-reach}

Uma janela em outro computador diz “Alterações desativadas até” o outro computador “voltar. Ele pode estar em repouso, ou em outra rede.”
Ou: “O Infinitary está fechado em” aquele computador.

1. Acorde o computador onde seu imediato mora e abra o Infinitary nele.
2. Coloque os dois computadores na mesma rede, ou na mesma rede privada.
3. Em Ajustes → **Dispositivos**, pressione **Tentar de novo** na linha dele.

Se um computador que você adicionou pelo endereço tiver um endereço novo, abra o menu dele, os três pontos na linha dele, e escolha **Mudar endereço**.
No Mac, o macOS pode impedir o Infinitary de usar a rede local até que alguém naquele Mac permita.
A linha dele então oferece **Adicionar pelo endereço** no lugar.
Veja [Seus outros computadores](/pt-br/your-other-computers/).

## Um computador aparece duas vezes {#a-computer-is-listed-twice}

Ajustes → **Dispositivos** mostra o mesmo nome duas vezes: uma linha ao alcance e outra fora de alcance, ainda com tarefas.
Isso acontece quando um computador que roda trabalho entra de novo depois que o trabalho salvo dele foi excluído, ou depois que o Infinitary foi instalado do zero lá.
A linha ao alcance diz “Uma entrada anterior com este nome e usuário está fora de alcance”.

1. Na linha ao alcance, pressione **Continuar as tarefas dele aqui**.
2. Leia o que continua e o que fica para trás, depois pressione **Continuar**.
3. Cada tarefa continua a partir do último commit que o computador onde seu imediato mora trouxe.
   A linha anterior sai da sua lista quando todas as tarefas tiverem mudado.

Commits depois desse, edições sem commit e arquivos nas pastas antigas das tarefas ficam com a entrada antiga.
Para uma linha fora de alcance sem correspondente, pressione **Mover as tarefas dele para…** e escolha um computador.
Veja [O que exclui seu trabalho salvo](/pt-br/update-and-remove/#what-deletes-your-saved-work).

## A janela para de responder {#the-window-stops-answering}

Espere um momento primeiro.
Se ela continuar travada, encerre o Infinitary e abra-o de novo.
As mensagens que seu imediato ou um tripulante não tinham terminado são retomadas quando ele abre.

## O Infinitary não conseguiu iniciar {#infinitary-could-not-start}

Depois de duas inicializações que pararam antes de o Infinitary terminar de iniciar, ele mostra uma tela com o título “O Infinitary não conseguiu iniciar”.
A tela diz “Ele parou duas vezes antes de terminar de iniciar. Seu trabalho salvo não foi alterado.”

- **Tentar de novo** inicia o Infinitary mais uma vez.
- **Redefinir o Infinitary** recomeça como se ele tivesse acabado de ser instalado.
  Ele pergunta primeiro, com **Manter tudo** para voltar, e depois seu computador confirma que é você.
  Ele apaga tudo o que o Infinitary guarda no computador que você está usando, enquanto os projetos nas suas próprias pastas mantêm todos os arquivos e commits.
- **Sair** fecha a tela, que aparece de novo na próxima vez que o Infinitary iniciar.

As telas que o Infinitary mostra quando não consegue abrir seu trabalho salvo também oferecem **Redefinir o Infinitary**.
Veja [Redefinir o Infinitary](/pt-br/update-and-remove/#reset-infinitary) para saber o que uma redefinição apaga.

### Redefinir por um terminal {#reset-from-a-terminal}

Quando nenhuma janela abre, encerre o Infinitary e execute isto em um terminal:

```sh
infinitary reset
```

Em um Mac, digite `/Applications/Infinitary.app/Contents/MacOS/Infinitary` no lugar de `infinitary`, e para um AppImage, digite o caminho do arquivo.
Seu computador confirma que é você, e o comando responde “O Infinitary foi redefinido. Na próxima vez, ele abre na tela de boas-vindas.”
Enquanto o Infinitary está aberto nesse computador, ou quando você não confirma, o comando diz que nada foi redefinido.

## O macOS pergunta sobre arquivos ou pastas {#macos-asks-about-files-or-folders}

O macOS pode perguntar, na tela de um Mac, se o Infinitary pode abrir dados de outros apps ou uma pasta como Documentos.
Isso acontece quando um programa que um tripulante executa alcança arquivos que o macOS protege.
O trabalho do Infinitary raramente precisa de dados de outros apps, então **Não Permitir** costuma ser suficiente para essa pergunta.

O programa espera até que alguém naquele Mac responda.
Se ninguém estiver usando aquele Mac, o Infinitary encerra o programa depois de dois minutos ou um pouco mais e diz o motivo ao tripulante, para que ele siga por outro caminho.
O tripulante só pergunta a você em um cartão quando o trabalho dele precisa daquela pasta.
A tarefa dele diz “Aguardando o macOS”, com o Mac, o programa e o que ele quer ler.
Na aba **Info** da tarefa, **Parar o comando** encerra esse programa e não permite nada.
Em outro Mac, **Abrir Compartilhamento de Tela** abre a tela daquele Mac para você responder, se ele permitir o Compartilhamento de Tela.
Ajustes → **Dispositivos** mostra cada Mac cuja pergunta ainda espera uma resposta.

O Infinitary só vê essas perguntas em uma conta de administrador.

## O Claude Code não está instalado {#claude-code-is-missing}

Para usar uma assinatura do Claude, instale primeiro o Claude Code nesse computador.
Sem ele, o Infinitary diz “O Claude Code não está instalado neste computador. Instale-o para usar o Claude aqui.”
Se o seu for antigo demais, ele diz a versão necessária e pede para rodar `claude update`.
Em outro computador, o Claude Code faz login lá por conta própria: faça login nele lá uma vez, e o Infinitary usa esse login.

## Ainda com problemas {#still-stuck}

Veja [Obter ajuda](/pt-br/get-help/).
Conte o que você fez, o que esperava e o que aconteceu em vez disso.
