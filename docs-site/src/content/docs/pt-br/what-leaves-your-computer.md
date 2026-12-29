---
title: O que sai do seu computador
description: O que o Infinitary envia, para onde vai e o único botão que envia algo para nós.
---

O Infinitary roda no seu computador, com as assinaturas que você já tem.
Ele não precisa de uma conta conosco, e seu trabalho não passa por nós.
Esta página lista o que o app envia, e para onde.

## Seu trabalho vai para o provedor que você escolheu {#your-work-goes-to-the-provider-you-chose}

Seu imediato e sua tripulação pensam por meio das assinaturas de IA em que você fez login.
Suas mensagens, e o que um tripulante lê do seu projeto para fazer a tarefa dele, vão para esse provedor pela sua assinatura.
Com o Claude, o Infinitary usa o Claude Code que você instalou, com login na sua própria conta.
Com um provedor personalizado, tudo vai para o endereço que você digitou.
Com o Amazon Bedrock enviado pelo endereço da sua organização, tudo vai para esse endereço em vez da AWS.

Seus logins ficam no seu computador.

## Pesquisas na web que sua tripulação faz {#web-searches-your-crew-makes}

Quando um tripulante pesquisa na web, as palavras que ele pesquisa saem para uma fonte que você permite em **Pesquisa na web**, em Ajustes → **Inteligência**, e com elas a sua chave de API quando essa fonte é um serviço que você adicionou.
Uma pesquisa com o Codex ou o Claude vai para a OpenAI ou a Anthropic pelo seu plano.
Uma pesquisa com a **Exa Free** vai para a Exa, sem conta e sem nada seu além das palavras; a Exa pode guardá-las.
Uma pesquisa com um serviço que você adicionou, **Brave Search** ou **Exa**, vai para esse serviço com a chave de API que você deu a ele e é cobrada nessa chave.
Desligue uma fonte e nenhuma pesquisa vai para ela.
Veja [Pesquisa na web](/pt-br/subscriptions-and-quota/#web-search).

## Imagens que sua tripulação cria {#pictures-your-crew-makes}

Quando um tripulante cria uma imagem, o prompt dele e as imagens de referência que ele indica saem para a OpenAI pelo seu plano do Codex ou para a xAI pela sua assinatura do Grok, e a imagem volta.
Nada mais do seu projeto vai junto.
Desligue **Geração de imagens** em Ajustes → **Inteligência** e nada sai.
Veja [Geração de imagens](/pt-br/subscriptions-and-quota/#image-generation).

## Vídeos que sua tripulação cria {#videos-your-crew-makes}

Quando um tripulante cria um vídeo, o prompt dele e a imagem inicial que ele indica, se houver, saem para a xAI pela sua assinatura do Grok, e o vídeo volta.
Nada mais do seu projeto vai junto.
Desligue **Geração de vídeos** em Ajustes → **Inteligência** e nada sai.
Veja [Geração de vídeos](/pt-br/subscriptions-and-quota/#video-generation).

## Seus projetos vão para onde eles ficam {#your-projects-go-where-they-live}

Um tripulante trabalha em uma cópia de trabalho do seu projeto no seu computador.
Quando uma tarefa é oferecida como solicitação de pull, o branch dela recebe um push para onde seu projeto fica, como o GitHub, o GitLab ou o Bitbucket, e a solicitação de pull é aberta lá.
Um projeto guardado só no computador onde seu imediato mora fica lá.

Quando um tripulante prepara uma cópia de trabalho ou faz a tarefa dele, ele pode buscar o que seu projeto precisa, como você faria à mão.

## Seus outros computadores e seu celular {#your-other-computers-and-your-phone}

Os computadores e celulares que você adiciona conversam com o computador onde seu imediato mora.
Ajustes → **Dispositivos** diz como eles o encontram.
**Pela internet** diz “Nunca. O Infinitary não abre este computador para a internet.”

Quando você ativa as notificações em um navegador pareado, seu computador envia o título e as primeiras palavras de cada cartão novo ao serviço de notificações desse navegador, operado pelo Google, pela Mozilla, pela Microsoft ou pela Apple.
Elas são criptografadas de ponta a ponta, então só esse navegador consegue lê-las: o serviço sabe que uma chegou, mas nunca o que ela diz.

Um login que você digita para outro computador vai para esse computador uma vez.
O computador onde seu imediato mora não guarda nenhuma cópia.
Veja [Seus outros computadores](/pt-br/your-other-computers/).

## Um cartão que você compartilha como link {#a-card-you-share-as-a-link}

Quando você pressiona **Criar link** ou **Atualizar link** no painel de compartilhamento de um cartão, esse cartão vai para o nosso serviço de compartilhamento, lacrado no seu computador com uma chave que faz parte do link, então não conseguimos lê-lo.
Ele leva só o que o painel mostrou a você: o que você ocultou continua oculto, e a conversa, a tarefa e os arquivos anexados ficam no seu computador.
Os votos e as notas na página são lacrados do mesmo jeito, e o seu computador os lê de volta para mostrá-los no cartão.
A exceção são a imagem e o título que o painel mostra em **Prévia em posts e chats**: quem vê o link vê os dois, e o nosso serviço de compartilhamento pode lê-los enquanto responde a um pedido do link.
**Encerrar link** apaga tudo isso.
Veja [Compartilhar um cartão como link](/pt-br/share-a-card/).

O menu **⋯** de um cartão também pode perguntar ao nosso serviço de compartilhamento se ele aceita links de cartões, sem levar nada do cartão.
Ele nunca pergunta enquanto a política `disableCardSharing` de um administrador estiver ativa; veja [Gerenciar o Infinitary na sua organização](/pt-br/manage-in-your-organization/).

## Integrações que você conecta {#integrations-you-connect}

Uma integração que você conecta em Ajustes → **Integrações**, como o Google, é alcançada com o próprio login, que fica no computador em que você fez login.
Seu imediato e sua tripulação só a leem depois que você a conecta.
Veja [Integrações](/pt-br/integrations/).

## Os modelos de decisão que você ativa {#decision-models-you-turn-on}

Em Ajustes → **Inteligência** → **Decisões**, um modelo que você mesmo ativa pode responder às perguntas de decisão do Infinitary, como o Jev da TypeSafe ou o Gemini Decision 1 do Google.
Cada um fica desativado até você colar a sua própria chave e aceitar a tela de aprovação dele.
Uma pergunta pode incluir detalhes de tarefas, suas respostas, a conversa ao redor e código.
Ela vai do seu computador para o serviço do fabricante com a sua chave: o Jev para a TypeSafe e o Gemini Decision 1 para a API Gemini do Google, em `generativelanguage.googleapis.com`.
A chave fica no seu computador, em [Segredos](/pt-br/secrets/), e nem o seu imediato nem a sua tripulação a recebem.
O Infinitary a envia só ao serviço desse modelo, a cada pergunta, sem perguntar a você: ativar o modelo com a sua chave foi o seu consentimento.
Com uma chave do Google AI Studio do nível gratuito, o Google pode usar o que é enviado para melhorar seus produtos, e pessoas podem lê-lo.
Os termos do Google para uma chave paga são diferentes.
Se o modelo não puder responder, os seus próprios modelos respondem no lugar dele.
Desative-o ou remova-o no mesmo lugar.

## Os relatórios de uso da sua empresa {#your-companys-usage-reporting}

Se o seu arquivo de ajustes do Claude Code ou o seu shell configura relatórios de uso para a sua empresa, como o guia do Claude Code descreve, o Infinitary envia o uso de todo o trabalho feito aqui para o mesmo lugar.
O trabalho do Claude vai como os registros que o próprio Claude Code enviaria para lá.
O trabalho de qualquer outro modelo vai com os mesmos nomes, com o modelo, o provedor, o nível de raciocínio, os tokens, o custo estimado, se o seu imediato ou um tripulante o fez, o tipo de trabalho, o `session.id` e o `prompt.id` que agrupam as solicitações de um turno e o e-mail do seu login do Claude Code, nunca as suas palavras, os títulos das tarefas nem os nomes dos projetos.
Para o modelo de uma API personalizada, o provedor é o que estiver em **Nome do provedor**, dentro de **Nome e preço**, ou então `anthropic` ou `openai`, conforme o protocolo de API.
Ajustes → **Uso** diz para onde ele vai.
Se esse lugar continuar recusando o uso da sua tripulação, ou não puder ser alcançado, essa linha diz isso no lugar.
Uma configuração que o administrador da sua empresa gerencia para o computador inteiro chega ao Claude Code diretamente, como sempre, e o Infinitary também envia para lá o trabalho de qualquer outro modelo, do mesmo jeito.
Isso vale seja qual for o jeito como a configuração envia seu uso: por HTTP, como JSON ou protobuf, ou por gRPC.
O Infinitary também envia para essa configuração cada etapa com falha do trabalho do seu imediato e da sua tripulação, cada tarefa que termina com falha e cada vez que uma parte do app para inesperadamente, com a tarefa, o modelo, o tipo de falha e o nome e a conta do computador.
As próprias palavras do erro só vão quando essa configuração envia detalhes de ferramentas, com as chaves ocultas.
Ele também envia para essa configuração cada página que o navegador da sua tripulação abre ou que lhe é recusada, cada arquivo que ele baixa com o tamanho e o hash SHA-256 do arquivo, e cada chamada de integração com o que a permitiu, nunca enquanto você mesmo está no controle do navegador.
O endereço completo de uma página, o nome de um arquivo baixado e os detalhes de uma chamada só vão quando essa configuração envia detalhes de ferramentas, com as chaves ocultas; caso contrário, vão só o site e os nomes.
Ele também envia cada comando de shell que seu imediato ou sua tripulação pede, com o modo como terminou, como o Claude Code envia os seus; o comando completo e a pasta onde ele rodou só vão quando essa configuração envia detalhes de ferramentas, com as chaves ocultas, e caso contrário vai só o nome do programa.
A cada poucos minutos, ele também envia que o app está rodando, com o nome e a conta do computador, a versão e o que a política da sua organização desliga.
Se esse lugar não puder ser alcançado, o Infinitary guarda no computador o que enviaria por até 7 dias, e Ajustes → **Uso** diz isso.
Ajustes → **Geral** mostra esse lugar em **Definido pela sua organização**, e cada um dos seus outros computadores envia os próprios erros para a configuração gerenciada nele.

## Seus próprios relatórios de uso {#your-own-usage-reporting}

Uma conexão de relatórios que você adiciona em Ajustes → **Inteligência** envia o uso da sua tripulação para a ferramenta de monitoramento ou rastreamento que você indicar, como Grafana, Datadog ou Langfuse, assim que você salva.
Ela envia os mesmos registros: tempos, modelos, tokens e custo estimado, se o trabalho foi do seu imediato ou de um tripulante e o tipo de trabalho, nunca títulos de tarefas ou nomes de projetos.
Quando **Qual ferramenta o lê** é **Uma ferramenta que lê os relatórios do próprio Claude Code**, cada solicitação leva também o nível de raciocínio e o `session.id` e o `prompt.id` que agrupam as solicitações de um turno.
Cada registro leva também o e-mail do seu login no Claude Code, quando o computador onde seu imediato mora tem um, para que a ferramenta conte o seu trabalho por pessoa.
Suas palavras só vão junto se você ligar **Enviar também prompts e respostas**: os prompts que sua tripulação recebe, as respostas dela e o que ela passa às ferramentas, com as chaves e senhas que o Infinitary reconhece ocultadas antes.
A configuração de relatórios de uma empresa nunca recebe suas palavras.
Ela envia a cada dez minutos, e mais uma vez ao sair.
Ela envia por OTLP/HTTP, ou por OTLP/gRPC quando você o escolhe em **Protocolo**.
Os cabeçalhos que a ferramenta pede, como um token, ficam em Segredos e só vão para esse endereço.
Ajustes → **Uso** diz para onde ele vai, e Remover o interrompe.
Em um computador que a sua organização gerencia, o administrador dela pode desativar isso: a linha passa a mostrar **Desativado** e de onde vem a política, uma conexão salva não envia nada, e só **Remover** continua disponível.

## O endereço da política da sua organização {#your-organizations-policy-address}

Em um computador que sua organização gerencia, o administrador pode servir a política de um endereço próprio.
O Infinitary então pede a política a esse endereço ao iniciar e de novo com a frequência que o administrador definiu, a cada hora se ele não escolheu outra.
O pedido leva a versão do app e nada sobre você, o computador ou seu trabalho.
O Infinitary só aplica uma política assinada com uma chave que o administrador definiu nesse computador, e guarda a última que aplicou para que ela continue valendo enquanto o endereço não puder ser alcançado.
Ajustes → **Geral** mostra o endereço em **Definido pela sua organização**, com quando ele respondeu pela última vez.
Os administradores configuram isso como descrito em [Gerenciar o Infinitary na sua organização](/pt-br/manage-in-your-organization/#serve-the-policy-from-your-own-address).

## Verificações de atualização {#update-checks}

O Infinitary verifica se há uma versão mais nova a cada poucas horas, no lugar onde as versões dele são publicadas.
Essa verificação não envia nenhum conteúdo seu e nenhum ID.
A primeira verificação de cada dia, e a primeira de cada mês, também diz que é a primeira, para que a Infinitary Labs possa contar quantos computadores usam o Infinitary.
Isso acontece seja qual for a posição do botão **Diagnóstico**, e uma cópia instalada com o Homebrew não envia esse aviso.
Ele só baixa uma nova versão quando você escolhe atualizar.
Se esse download estiver lento ou for interrompido, o Infinitary pode buscar o mesmo arquivo no GitHub, que então vê o endereço de internet de onde vem a solicitação, como qualquer site.
Você também pode pressionar **Verificar atualizações** por conta própria.
Veja [Atualizar e remover o Infinitary](/pt-br/update-and-remove/).

## Painéis e manuais compartilhados {#shared-panels-and-runbooks}

O Infinitary lê uma vez por dia a lista pública de painéis e manuais que as pessoas compartilham, um único arquivo no GitHub, e lê de novo quando você abre **Comunidade** em Ajustes ou pede para adicionar um.
A solicitação informa a versão da lista que já tem, então uma lista sem mudanças não é enviada de novo.
Ela não leva conta, ID nem contagem, nem nada sobre você, seu trabalho ou o que você busca.
O GitHub vê o endereço de internet de onde ela vem, como qualquer site.
Quando você abre um item da lista ou pede para adicioná-lo, os arquivos vêm do repositório público do autor no GitHub.

## Ditado {#dictation}

O Ditado transforma sua voz em palavras no seu computador.
Na primeira vez que você o usa, ele pergunta antes de baixar, uma única vez, o modelo de fala dele.
Mesmo quando o imediato roda em outro computador, o áudio não sai do computador em que você dita.
Cada computador tem sua própria tecla de ditado, seu próprio botão para ativá-lo e seu próprio modelo de fala.

## Um cartão que usa sua câmera ou seu microfone {#a-card-that-uses-your-camera-or-microphone}

O que um cartão vê ou ouve por uma câmera ou um microfone que você permitiu fica naquele computador até você pressionar algo no cartão.
Ao pressionar, um pouco disso pode ser enviado como parte da sua resposta, como uma pontuação, um movimento ou um instante de som.
Isso vai para o seu imediato ou para o tripulante que escreveu o cartão e, portanto, para o provedor por meio do qual eles pensam.
Veja [Um cartão que usa sua câmera ou seu microfone](/pt-br/cards-and-decisions/#a-card-that-uses-your-camera-or-microphone).

## Ligações com o seu imediato {#calls-with-your-first-mate}

Uma ligação envia a sua voz enquanto você fala.
Durante uma ligação que você iniciou, o que você diz, o título, o texto e as opções do cartão à sua frente, o título, o título da tarefa e a chave da tarefa de cada cartão aberto e as respostas faladas do seu imediato vão para o modelo de voz ao vivo que você escolheu, com o seu próprio login ou chave: para a xAI no Grok Voice, o Google no Gemini, a OpenAI no GPT-Live e no GPT-Realtime, a Amazon no Nova Sonic, ou o OpenRouter, que os repassa à xAI.
O GPT-Live, que só conversa, não recebe a lista dos seus cartões abertos.
Escolher um modelo também faz uma breve ligação de teste, que envia palavras fixas, não a sua voz.
**Ouvir**, nos ajustes da voz, também envia palavras fixas, não a sua voz, e só na primeira vez de cada voz e ritmo.
Nada vai até você aceitar a tela de aprovação desse provedor em Ajustes → **Inteligência** → **Voz ao vivo**.
Uma ligação do seu celular ou tablet envia a sua voz ao seu computador pela mesma conexão que o resto do trabalho dele ([Seus outros computadores e seu celular](#your-other-computers-and-your-phone)), e o seu computador a repassa.
O Infinitary guarda as palavras ouvidas e ditas como texto no seu computador e nunca guarda o som.
Nas versões alfa, ele também guarda por uma semana uma nota dos primeiros 20 segundos de cada ligação, para descobrir por que uma ligação começa cortada: quão alto foi cada décimo de segundo e quando cada lado falou, com quantas palavras, mas nunca as palavras nem o som.
Uma chave do Gemini fica no seu computador, em [Segredos](/pt-br/secrets/), e o Infinitary só a envia ao Google, para listar os modelos ao vivo dele e abrir cada ligação.

## Diagnóstico, o único botão que envia para nós {#diagnostics-the-one-switch-that-sends-to-us}

Ajustes → **Geral** → **Compartilhamento** tem o botão **Diagnóstico**.
É o único botão que envia algo para nós; sem ele, só chegam até nós o aviso de primeira do dia e primeira do mês da verificação de atualização, descrito acima, que **Compartilhamento** também explica, a pergunta do menu de um cartão sobre se os links de cartões estão abertos e um cartão que você compartilha como link (acima) e uma denúncia que você envia do seu celular (abaixo).
Ele fica ligado a menos que você o desligue, e nada no app depende dele.

Na sua primeira abertura, um aviso abaixo da caixa de mensagem diz o que ele envia, com **Desativar** e **OK**.
Nada é enviado até você responder.

O Diagnóstico envia eventos de uso anônimos:

- o app sendo aberto,
- seu imediato terminando ou falhando uma rodada, com apenas o tipo de falha,
- até onde chegou a configuração da primeira vez,
- um cartão que você compartilha com **Criar link**, sem nada do cartão nem do link,
- e, de um iPhone, iPad ou celular Android que você adicionou, o app sendo aberto, sendo configurado, uma mensagem enviada e um cartão respondido.

Um celular Android também envia o nível de qualidade em que a cena da tripulação se estabilizou: completo, leve ou econômico.
Cada evento leva a versão do app e um ID de instalação aleatório.
O ID não está ligado a nada sobre você nem sobre seu computador, e é trocado sempre que o Diagnóstico é desligado e ligado de novo.
Nenhum texto que você escreveu, nenhum nome e nenhum caminho são enviados: nunca uma conversa, código ou cartão.
Seu celular não envia nada por conta própria; seu computador envia os eventos dele sob o mesmo botão.

Para ver exatamente o que sairia, abra **O que sairia deste computador** em **Compartilhamento**.
Ele mostra o ID de instalação, o que aguarda envio, o que foi enviado e todos os eventos que o Diagnóstico pode enviar.
Desligue o **Diagnóstico**, e nada mais é registrado nem enviado.
Em um computador que a sua organização gerencia, o administrador dela pode desativar o **Diagnóstico**: a linha passa a mostrar **Desativado** e de onde vem a política no lugar do botão, e nada é registrado nem enviado.

## O feedback que você envia {#feedback-you-send}

O feedback não é um dos botões de **Compartilhamento**: você mesmo o escreve, lê e envia.
Quando você digita `/feedback`, um tripulante redige uma issue para o projeto público do Infinitary no GitHub.
Seu clique em **Enviar feedback** a publica, publicamente, na sua própria conta do GitHub.

- A issue traz as palavras do tripulante e alguns fatos sobre o app e os seus computadores, como versões, sistemas e tipos de provedor.
- Ela deixa de fora seus nomes, suas pastas, seus projetos e seus logins.
  O Infinitary recusa um rascunho que contenha um que ele conhece, um endereço de e-mail ou uma chave.
- Antes do seu clique, uma única coisa vai para o GitHub: uma busca por issues parecidas, cujas palavras passam pela mesma verificação.

Veja [Obter ajuda](/pt-br/get-help/#send-feedback-from-the-app).

## Um painel ou manual que você compartilha {#a-panel-or-runbook-you-share}

É você quem começa: pressione **Compartilhar** em um painel ou manual que você fez, ou peça ao seu imediato.
Um cartão mostra cada arquivo, a ficha e a conta do GitHub, e seu clique em **Compartilhar publicamente** os publica para qualquer pessoa ler.

- Os arquivos vão para um repositório público seu no GitHub, e um pull request os lista no projeto público do Infinitary.
- Sua conta do GitHub também recebe uma cópia desse projeto, de que o GitHub precisa para o pull request.
- O Infinitary interrompe o que contiver uma chave, um caminho para sua pasta pessoal ou um dado pessoal que ele conhece, a menos que você diga que esse dado deve ser público.
- Antes do seu clique, o Infinitary só lê do GitHub: sua conta, seu repositório com esse nome e as fichas que já estão lá.

## Uma denúncia que você envia do seu celular {#a-report-you-send-from-your-phone}

Em um iPhone, iPad ou celular Android, **Denunciar** avisa à Infinitary Labs que um modelo escreveu algo ofensivo ou prejudicial.
Ele fica na barra superior de um cartão e no menu que se abre com um toque longo em uma resposta do seu imediato.
Antes de você pressionar **Enviar denúncia**, o painel lista exatamente o que vai:

- o motivo que você escolher: ofensivo ou de ódio, sexual, violento ou perigoso, ou outra coisa,
- se era um cartão ou uma resposta, e se quem escreveu foi seu imediato ou um tripulante,
- o tipo de modelo que escreveu, como Claude, ou apenas que era uma conexão personalizada,
- o tipo do seu celular e a versão do app.

As próprias palavras, seu trabalho, seus nomes e o ID de instalação nunca vão.
Seu computador envia a denúncia uma vez, de forma privada, com um ID aleatório criado só para essa denúncia, seja qual for a posição do botão **Diagnóstico**, já que você escolheu enviá-la.
Em um computador que a sua organização gerencia, com o Diagnóstico desativado, nada é enviado, e o painel avisa isso.
Uma denúncia enviada aparece no que foi enviado, em **O que sairia deste computador**.
Para contar mais, digite `/feedback`.

## Segredos {#secrets}

Os valores que você guarda em Ajustes → **Segredos** ficam no computador onde vive seu imediato.
Um valor que você digita em **Segredos** em outro dos seus computadores vai para esse computador uma vez, criptografado na sua própria conexão com ele, e o computador onde você o digitou não guarda nenhuma cópia.
Cada valor vai direto para Segredos: o Infinitary nunca o mostra de novo, e nem o imediato nem a tripulação o recebem.
Veja [Segredos](/pt-br/secrets/).
