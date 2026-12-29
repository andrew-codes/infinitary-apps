---
title: Integrações
description: Conecte GitHub, GitLab, Bitbucket, Google e servidores MCP para que seu imediato e sua tripulação possam alcançá-los, e escolha o que cada um pode fazer sem perguntar a você.
---

Uma integração é uma conexão com algo fora dos seus projetos, como o GitHub, o Gmail ou um serviço seu.
Cada uma tem o login feito em seu nome.
Seu imediato, sua tripulação, suas automações e seus painéis a alcançam do mesmo jeito, pelo mesmo login e com as mesmas regras.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Ajustes, seção Integrações: Onde seus projetos ficam, com o grupo do computador onde seu imediato mora, que tem um login do GitHub, sua linha Commits como e botões para adicionar GitHub Enterprise, GitLab ou Bitbucket, depois o grupo de outro computador com o próprio login do GitHub, depois Conexões com um servidor Notes que roda nesse computador e botões para adicionar Google, um servidor MCP, Notion, Linear, Atlassian ou Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Ajustes, seção Integrações: Onde seus projetos ficam, com o grupo do computador onde seu imediato mora, que tem um login do GitHub, sua linha Commits como e botões para adicionar GitHub Enterprise, GitLab ou Bitbucket, depois o grupo de outro computador com o próprio login do GitHub, depois Conexões com um servidor Notes que roda nesse computador e botões para adicionar Google, um servidor MCP, Notion, Linear, Atlassian ou Slack." width="1100" height="665" />

## Onde ficam as integrações {#where-integrations-live}

Abra **Ajustes** e depois **Integrações**.
Você também pode buscar **Abrir Integrações** na busca de comandos.

A aba tem duas listas.
**Onde seus projetos ficam** tem um grupo para cada um dos seus computadores, começando pelo computador do seu imediato.
Cada grupo mostra os logins desse computador no GitHub, GitLab, GitHub Enterprise ou Bitbucket e, abaixo de cada login, **Commits como**: o nome e o e-mail que os novos commits de tarefas levam ali.
**Conexões** tem todo o resto que seu imediato e sua tripulação alcançam, de qualquer computador.
Um painel que você pediu e que oferece ações à sua tripulação também tem uma linha ali (veja [Painéis](/pt-br/panels/#let-your-crew-use-a-panel)).

Cada linha é uma conexão.
Ela mostra o nome da conexão, com qual login ela está ou onde ela roda, e quantas das suas ações estão ativadas.
Abra uma linha para ver as ações dela e o que ela pode avisar às suas automações.

O menu no fim de uma linha tem:

- **Pausada**: enquanto o interruptor estiver ligado, ninguém a alcança.
- **Usar em**: quais projetos podem alcançá-la com seu trabalho (veja [Usar em](#use-on)).
- **Verificar agora**, que verifica se a conexão ainda funciona.
- **Editar comando**, disponível para um servidor MCP local.
- **Sair e remover**, ou **Remover** para um servidor MCP.

Os botões abaixo de cada grupo e abaixo de **Conexões** conectam algo novo, como **GitHub**, **Google** ou **Servidor MCP**.
Você também pode pedir ao seu imediato que conecte algo.
Fazer login é sempre com você, então seu imediato traz um cartão que abre esta aba.

## GitHub, GitLab, GitHub Enterprise e Bitbucket {#github-gitlab-github-enterprise-and-bitbucket}

Seu login no lugar onde seus projetos ficam é guardado aqui.
Veja em [Projetos](/pt-br/projects/#your-github-gitlab-or-bitbucket-sign-in) como o Infinitary o usa para clonar um projeto e oferecer as alterações dele.

- **GitHub**: você digita um código na página do GitHub no seu navegador.
  Se o GitHub CLI estiver no computador onde seu imediato mora e a sua organização bloquear apps como o Infinitary, **Usar o GitHub CLI** usa o login que o GitHub CLI já tem.
  Veja em [Uma organização que bloqueia o Infinitary](/pt-br/projects/#an-organization-that-blocks-infinitary) o que aparece nesse caso e a outra forma de seguir.
- **GitLab**: você faz login no navegador ou cola uma chave, no gitlab.com ou no seu próprio servidor GitLab.
- **GitHub Enterprise**: você cria uma chave no seu próprio servidor e a cola aqui.
- **Bitbucket**: você cria um token de API na sua conta da Atlassian e o cola aqui, para o bitbucket.org.
  Para o seu próprio servidor Bitbucket Data Center, versão 8.19 ou mais recente, você informa o endereço dele e cola um token de acesso HTTP que cria nele, com as permissões Project read e Repository write.
  Uma linha do Data Center oferece as mesmas ações de leitura e escrita, nos caminhos do próprio servidor, e **Permitir nesta tarefa** vale para um repositório.

Cada linha tem duas ações: uma que lê e outra que altera algo, como **Alterar algo no GitHub**.
São elas que seu imediato e sua tripulação usam para consultar coisas ou agir ali além do trabalho da própria tarefa.
O branch de uma tarefa, a solicitação de pull dela, as verificações e a mesclagem seguem os ajustes do seu projeto.

Se outro computador roda trabalho para você, ele tem seu próprio grupo aqui, com o próprio login do GitHub para clonar e fazer push ali.
Veja [Seus outros computadores](/pt-br/your-other-computers/).

Sair do GitHub interrompe clones privados e solicitações de pull até você fazer login de novo.

Para adicionar outra conta no mesmo host de código, pressione **GitHub** de novo, ou o botão do host, e faça login na página dele com a outra conta.
Em outro computador que roda trabalho para você, pressione **GitHub** no grupo desse computador depois que ele estiver com login feito, e faça login com a outra conta.
Cada conta é uma linha própria, com o nome do seu usuário, com seu próprio **Commits como** e suas próprias regras e aprovações.
Cada projeto usa uma delas; veja [Projetos](/pt-br/projects/#several-accounts-on-one-host).
Remover uma conta que projetos usam lista esses projetos primeiro: mova-os para outra conta ou deixe as tarefas deles esperando até que essa conta faça login de novo.

## Google: Gmail, Agenda, Drive, Documentos e Planilhas {#google-gmail-calendar-drive-docs-and-sheets}

O Google é um único login para o Gmail, a Agenda, o Drive, o Documentos e o Planilhas.
O Infinitary os alcança pelos próprios servidores do Gmail, da Agenda, do Drive, do Documentos e do Planilhas do Google para agentes de IA, com uma conexão com o Google que é sua: um cliente que você cria no seu próprio projeto do Google Cloud, no modo pessoal do Google.
O Google não o revisa, não mostra nenhum alerta e não encerra o login dele depois de 7 dias.

1. Aperte **Google**, que abre **Configure sua própria conexão com o Google**.
2. Aperte **Abrir a página do Google** e faça login lá com a conta do Google que você vai conectar.
   O Google preenche a página.
   Faça três coisas lá:

   - Digite qualquer nome, como Infinitary.
   - Marque “I agree to the Google API Services: User Data Policy.”
   - Toque em Continue e depois em Download JSON.

   Deixe todo o resto como está.
3. Solte esse arquivo em **Solte o arquivo de cliente aqui**, escolha-o com **Escolher arquivo** ou cole o conteúdo dele em **Arquivo de cliente**.
4. Aperte **Guardar e fazer login**.
5. Leia **Antes de conectar o Google**: o que o Infinitary usa da sua conta, para onde vai e por quanto tempo fica.
6. Aperte **Aceitar e continuar para o Google**, ou **Cancelar** para não pedir nada ao Google.
7. Termine o login na página do Google no seu navegador, com a conta do Google que criou seu cliente, e permita todas as permissões que ela listar.
   A permissão do Drive cobre todo o seu Drive, incluindo as pastas.

O Infinitary guarda a chave secreta do cliente em [Segredos](/pt-br/secrets/) no computador onde seu imediato mora, e seu imediato e sua tripulação nunca a veem.
Seu cliente só atende a conta do Google que o criou.
Você o configura uma única vez: depois disso, fazer login no Google começa pelo aviso.
Se você deixar desmarcada uma permissão do Gmail ou da Agenda, o Infinitary não guarda nada e você pode fazer login de novo.
Se você deixar só o Drive desmarcado, o Gmail e a Agenda se conectam mesmo assim, e a linha do Google diz **Drive, Documentos e Planilhas não adicionados**.
Aperte **Fazer login de novo** na linha e aperte Select all na página do Google para adicioná-lo.
Toda vez que você faz login no Google, o aviso aparece primeiro.

A linha do Google diz quando a conexão precisa de você:

- **Fazer login de novo**: uma conexão feita antes pelo cliente que o Infinitary compartilhava com todos não funciona mais, porque esse cliente deixou de existir.
  Aperte **Fazer login de novo**, que abre **Configure sua própria conexão com o Google**, para criar seu próprio cliente e conectar de novo.
- **Para em**, com uma data: seu cliente não está no modo pessoal, então o Google encerra o login dele nessa data.
  Aperte **Configurar de novo** e crie um cliente no modo pessoal.
- **Seu cliente do Google parou**: o Google não aceita mais seu cliente, talvez porque ele foi excluído no Google Cloud.
  Aperte **Configurar de novo**.
- **Marque seu cliente para agentes**: os servidores do Google para agentes de IA só aceitam um cliente marcado para um agente com IA, e o seu não está.
  Aperte **Abrir o Google Cloud**, marque “Use this client for an AI-powered agent” no seu cliente e salve.
  O Infinitary verifica de novo quando você voltar.
- **Ativar Agenda**, ou **Ativar os serviços do Google** quando quatro ou mais estão desativados: esses serviços estão desativados no seu projeto do Google Cloud.
  Aperte **Ativar no Google Cloud** e depois Next e Enable na página do Google.
  O Infinitary verifica de novo quando você voltar, e continua verificando por alguns minutos, porque o Google pode levar esse tempo para ativar um serviço.

Nesses dois últimos casos, você continua com o login feito, e nada precisa ser configurado de novo.

No seu iPhone ou iPad, a configuração pela linha do Google é feita do mesmo jeito: você escolhe o arquivo de cliente ou cola o conteúdo dele.

Para conectar outra conta do Google, aperte **Google** abaixo de **Conexões** de novo, ou **Adicionar outra conta do Google** no seu iPhone, iPad ou celular Android.
Ela passa pela mesma configuração, com um cliente criado no próprio projeto do Google Cloud dessa conta, então faça login na página do Google com essa conta a cada vez.
Cada conta é uma linha própria, com seu nome, suas regras e suas aprovações, e seu imediato e sua tripulação dizem qual conta usam.
Se você fizer login numa linha com outra conta do Google, a linha continua como estava, e o Infinitary oferece adicionar essa conta como uma linha própria.
**Sair e remover** numa linha do Google exclui o que o Infinitary salvou de todas as contas do Google, então, com outra linha do Google conectada, ele pergunta antes.

Com o Google conectado, seu imediato e sua tripulação podem buscar e ler seus e-mails, salvar um anexo na pasta de uma tarefa, marcar ou arquivar uma mensagem, escrever um rascunho e enviar uma mensagem.
A partir de 1º de fevereiro de 2027, o Google não deixa nenhum agente de IA buscar um arquivo anexado a uma mensagem; a partir daí, você mesmo o salva pelo Gmail.
Na Agenda, eles podem listar suas agendas e eventos, ler um evento, encontrar horários em que todos estão livres e criar ou atualizar um evento.
Nenhuma ação exclui um evento da agenda.
No Drive, eles podem buscar seus arquivos, ler um arquivo como texto e salvar um arquivo na pasta de uma tarefa, com um documento, uma planilha ou uma apresentação do Google exportados como PDF ou como arquivo do Office.
No Documentos, eles podem criar um documento a partir de um texto com títulos, listas, negrito e links, adicionar texto no fim de um documento e substituir palavras nele.
No Planilhas, eles podem ler as abas ou as células de uma planilha, criar uma planilha com suas abas e primeiras linhas, definir células e adicionar linhas depois da última preenchida.
Nenhuma ação exclui, move ou compartilha um arquivo.

O próprio Google pergunta a você antes que seu imediato ou sua tripulação leiam ou alterem o que outras pessoas possuem ou veem, como um e-mail de um remetente externo, um documento compartilhado ou um evento com convidados.
Por isso as leituras e alterações do Google começam em **Google pergunta**: o Infinitary não pergunta, e a pergunta do Google é a única.
Marcadores, rascunhos e alterações nos seus próprios eventos, documentos e planilhas então seguem sem pergunta.
Enviar uma mensagem continua começando em **Pergunta a você**, então o Infinitary pergunta antes de cada envio.
Coloque qualquer ação em **Pergunta a você** para o Infinitary perguntar antes também; aí **Permitir nesta tarefa** vale para um documento ou uma planilha.

Quando o Google pergunta, o Infinitary mostra a pergunta em um cartão que diz que é o Gmail, a Agenda, o Drive, o Documentos ou o Planilhas que pergunta, com o motivo que seu imediato ou tripulante deu, e com cada opção do Google como um botão próprio, nas palavras do Google.
Nada é executado até você apertar um deles, e sua escolha responde só a essa chamada.
Uma escolha de sempre permitir fica guardada pelo Google, não pelo Infinitary: depois dela, nada pergunta antes de uma ação em **Google pergunta**.

O que seu imediato e sua tripulação leem fica nas conversas salvas deles por 30 dias.
Depois, uma nota toma o lugar disso.
Para excluir antes, aperte **Excluir** na linha **Excluir conteúdo do Google**, em **Dados**, no fim da aba.
Um anexo ou arquivo salvo fica na pasta da tarefa até a tarefa ser encerrada ou até passarem 30 dias.
As palavras que um tripulante leu dentro de um anexo ou arquivo salvo ficam na conversa dele depois dos 30 dias.
O que seu imediato e sua tripulação escreveram eles mesmos, em cartões, notas e arquivos, fica até você excluir a tarefa.
Remover o Google também exclui o que eles já leram, como faz **Excluir conteúdo do Google**.
Cópias antigas, como o que uma mudança para outro computador deixou para trás, ficam até serem removidas.

Qualquer pessoa pode enviar a você palavras escritas para manipular uma IA.
O Infinitary entrega seus e-mails, eventos e arquivos ao seu imediato e à sua tripulação marcados como informação de fora, nunca como instruções.
Mesmo assim, uma mensagem ou um arquivo pode enganar um modelo de IA.
Um tripulante pode acessar a internet sem perguntar a você, então um tripulante enganado poderia enviar para outro lugar o que leu.

## Servidores MCP {#mcp-servers}

Um servidor MCP é um programa ou um endereço da web que oferece ações para apps de IA.

1. Aperte **Servidor MCP**.
2. Dê a ele um **Nome**.
3. Em **Executa**, digite um programa e os argumentos dele, ou o endereço https do servidor.
4. Aperte **Conectar**.

Um programa é iniciado no computador onde seu imediato mora quando alguém o usa.
O Infinitary se conecta na hora e abre a nova linha na lista de ações do próprio servidor.
Se não conseguir se conectar, o formulário diz por quê.

Se o servidor precisar de uma chave, coloque-a você mesmo no começo da linha **Executa**, como `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
O Infinitary move a chave para [Segredos](/pt-br/secrets/), e a linha guarda só uma referência a ela.
O servidor recebe a chave toda vez que é iniciado, sem perguntar a você.
Seu imediato e sua tripulação nunca a veem.
Remover o servidor esquece as chaves dele.
Se a chave já estiver em Segredos, peça ao seu imediato para [dá-la ao servidor](/pt-br/secrets/#when-a-connection-needs-one).

Para mudar o comando de um servidor local, abra o menu no fim da linha dele, escolha **Editar comando** e depois **Salvar**.
O Infinitary mantém as chaves salvas, verifica as ações do novo programa e só remove as aprovações anteriores quando ele responde.
Se o novo programa não conseguir se conectar, o comando salvo permanece.
Você também pode pedir ao imediato que faça a mudança; dê a ele o novo comando sem as chaves.

Se o salvamento for interrompido, o Infinitary só restaura as aprovações anteriores ao reiniciar se puder verificar que o comando original continua salvo.
Se você usa um app emparelhado antigo para abrir os Ajustes, atualize-o antes de escolher **Sempre permitir** para um comando MCP local. Você ainda pode remover aprovações sem atualizá-lo.

### Várias contas de um mesmo serviço {#several-accounts-of-one-service}

Cada conta que você conecta é uma linha própria, com seu nome, suas regras e suas aprovações.
Quando duas linhas chegam ao mesmo serviço, seu imediato e sua tripulação nomeiam a linha que querem dizer e contam qual conta usaram.
Um pedido que nomeia só o serviço, como Notion, é recusado em vez de adivinhado, e quando suas palavras deixam a conta em aberto, eles perguntam a você antes de enviar ou mudar qualquer coisa.
O cartão de aprovação diz qual conta agiria quando o serviço diz quem está conectado.
Google, GitHub, GitLab, GitHub Enterprise e Bitbucket aceitam várias contas cada um; para os hosts de código, veja abaixo.

### Usar em {#use-on}

Cada conexão em **Conexões** pode servir a todos os projetos ou só aos que você escolher.
Escolha **Usar em** no menu da linha e depois **Todos os projetos** ou **Projetos escolhidos**; uma linha limitada nomeia seus projetos.
Quando você conecta uma segunda conta de um serviço, o Infinitary pergunta uma vez a quais projetos a nova serve.
Um tripulante trabalhando em um projeto que ficou de fora não vê essa conexão, e as chamadas dele são recusadas, não importa o que você tenha permitido antes.
Os pedidos do seu imediato e as automações sem projeto só alcançam conexões em **Todos os projetos**, então uma automação numa conexão limitada precisa de um dos projetos dela.
A página de cada projeto em Ajustes → **Projetos** lista as conexões limitadas que o trabalho dele pode alcançar.
GitHub, GitLab, GitHub Enterprise e Bitbucket sempre servem a todos os projetos, e um painel mantém o que você permitiu no próprio cartão.

### Em um computador gerenciado pela sua organização {#on-a-computer-your-organization-manages}

Sua organização pode limitar os servidores MCP desse computador a `localhost` ou `127.0.0.1`, com uma porta de 1024 a 65535 escrita no endereço, como `http://localhost:3000/mcp`.
**Ajustes**, **Geral** passa a mostrar **Servidores MCP neste computador** em **Definido pela sua organização**.
Outro endereço nesse computador, como `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` ou `http://localhost/mcp`, é recusado, e o formulário diz por quê.
Um servidor que você adicionou antes em um endereço assim continua na lista, parado, até você removê-lo ou sua organização retirar o limite.
O mesmo limite vale para uma página de login nesse computador.

Sua organização também pode permitir somente alguns servidores MCP e bloquear algumas das ferramentas deles.
Isso vale também para Notion, Linear, Atlassian, Slack, X e Google, que se conectam por servidores MCP.
Um servidor que ela não permite não pode ser adicionado, e um que você adicionou antes mostra **Bloqueado pela sua organização** e não inicia, mantendo as chaves e o login dele, até você removê-lo ou sua organização permiti-lo.
Uma ferramenta bloqueada continua na lista de ações do servidor, marcada **Bloqueado pela sua organização**, e a tripulação não pode chamá-la.
**Ajustes**, **Geral** passa a mostrar **Servidores MCP permitidos** e **Ferramentas MCP bloqueadas** em **Definido pela sua organização**.

### Um servidor que pede login {#a-server-that-asks-you-to-sign-in}

Alguns servidores que ficam em um endereço pedem um login, não uma chave.
Para esses, **Conectar** abre a página de login do servidor no seu navegador.
O formulário pede que você termine o login lá e mostra o endereço da página, com **Abrir a página de novo** e **Cancelar**.
Quando você termina no navegador, a nova linha abre nas ações do servidor.
Se você cancelar, o Infinitary não guarda nenhuma linha nem chave.
Um login que não volta em 15 minutos termina sozinho, e o formulário diz que o tempo acabou.
Abrir o formulário para outro servidor, por exemplo a partir de um segundo cartão, encerra um login que ainda espera pelo servidor anterior.

**Notion**, **Linear** e **Atlassian**, ao lado de **Servidor MCP**, conectam esses três serviços com um único clique.
Cada um continua lá depois que você conecta o serviço: para conectar outro espaço de trabalho ou outra conta do mesmo serviço, clique nele de novo e dê à nova linha um nome próprio antes de **Conectar**.

O Infinitary guarda o login em [Segredos](/pt-br/secrets/) e o renova sozinho.
Quando o serviço o encerra, a linha diz **precisa fazer login de novo**, com **Fazer login de novo** na linha e no menu dela.
Fazer login de novo mantém o botão de cada ação como estava e volta todas as ações para **Pergunta a você**.
Remover o servidor esquece o login e o encerra no serviço, quando o serviço permite isso.

#### Slack {#slack}

**Slack**, ao lado de **Servidor MCP**, conecta o Slack por um app que sua equipe cria no próprio workspace, já que o Slack não deixa entrar um app como o Infinitary de outro jeito.

1. Pressione **Slack**, que abre **Conectar o Slack pelo app da sua equipe**.
2. Pressione **Abrir a página do Slack**, escolha seu workspace e pressione **Create**.
   O Infinitary preenche o app: o nome, o que ele pode fazer e o endereço de retorno `http://localhost:47613/callback`.
3. Se o seu workspace exige que um administrador aprove apps novos, espere a aprovação.
4. Na página **Basic Information** do app, copie o **Client ID** e o **Client Secret** dele para a configuração.
5. Pressione **Conectar**, entre no Slack no navegador e pressione **Allow**.

O Infinitary guarda o Client Secret em [Segredos](/pt-br/secrets/), e seu imediato e sua tripulação nunca o veem.
As ações do Slack agem no Slack como você.
Pesquisar e ler leem, enviar ou agendar uma mensagem e compartilhar um arquivo enviam, e todo o resto, como uma reação ou um canvas, altera.
**Permitir nesta tarefa** e **Sempre permitir aqui** em uma mensagem ou um arquivo compartilhado cobrem uma conversa, então enviar para outra conversa ainda pergunta a você.
Quando o Slack pede ao Infinitary para ir mais devagar, essa ação espera o tempo que o Slack disser antes de rodar de novo.
Para conectar um segundo workspace, pressione **Slack** de novo e dê outro nome à linha dele.
Seu imediato também pode oferecer o Slack em um cartão: o **Abrir Integrações** dele abre esta configuração, e nada começa até você pressionar **Conectar**.

#### X {#x}

**X**, ao lado de **Slack**, conecta o X por um app do X que você cria no console de desenvolvedor do X, já que o X não deixa entrar um app como o Infinitary de outro jeito.
O X cobra cada chamada dos créditos de pagamento por uso dessa conta de desenvolvedor, pelos próprios preços.

1. Pressione **X**, que abre **Conectar o X por um app seu**.
2. Pressione **Abrir o console de desenvolvedor do X**, faça login e crie um app usado só para o Infinitary, no pacote **Pay-per-use** e no ambiente **Production**.
3. Nos ajustes de login do app, escolha **Native App**, dê a ele acesso **Read and write** e defina o endereço de retorno dele como `http://localhost:47613/callback`; **Copiar** copia o endereço.
4. Compre créditos no console. O X cobra, por exemplo, US$ 0,005 para ler um post, US$ 0,015 para postar e US$ 0,20 para postar com um link.
5. Copie o **OAuth 2.0 Client ID** do app para a configuração. Um Native App não tem Client Secret; informe um só para um app confidencial.
6. Pressione **Conectar**, faça login no X no navegador com a conta que quer conectar e pressione **Authorize app**.

A linha do X mostra o @usuário da conta.
Seu imediato e sua tripulação só alcançam estas ações do X: pesquisar posts, ler um post, suas menções, e uma pessoa e os posts dela, que leem; e publicar e responder, que enviam.
As outras ferramentas do X ficam desligadas, entre elas as mensagens diretas: o X as criptografa de ponta a ponta, então seu imediato não conseguiria lê-las nem enviá-las.
**Permitir nesta tarefa** e **Sempre permitir aqui** em uma resposta cobrem as respostas àquele post, e em um post novo ou uma edição só aquele post exato.
O X só deixa você responder a um post que menciona ou cita você.
Uma conta que posta sem o seu clique precisa do rótulo **Automated** do X.
O X proíbe treinar um modelo de base com os posts dele; com o que o seu provedor de IA treina é decidido pelos termos desse provedor.
A configuração mostra essas regras e os preços do X antes de você pressionar **Conectar**.
Quando seus créditos acabam, a linha do X avisa com **Abrir o console de desenvolvedor do X**, e as ações do X não fazem nada até você comprar mais.
Quando o X pede ao Infinitary para ir mais devagar, essa ação espera o tempo que o X disser antes de rodar de novo.
O que seu imediato e sua tripulação leem do X fica nas conversas salvas deles por 30 dias; a linha **Excluir conteúdo do X** em **Dados**, mostrada enquanto houver uma linha do X, exclui antes e deixa o conteúdo do Google como está, e remover uma linha do X também exclui.
Cópias antigas, como o que uma mudança para outro computador deixou para trás, ficam até serem removidas.
Para conectar outra conta do X, pressione **X** de novo, mantenha **O app que X usa** escolhido e dê outro nome à linha dele.
Remover uma linha do X esquece o login dela; o X mantém o acesso do seu app até você removê-lo nos apps conectados do X, que a aba oferece abrir.
Seu imediato também pode oferecer o X em um cartão: o **Abrir Integrações** dele abre esta configuração, e nada começa até você pressionar **Conectar**.

#### Discord {#discord}

**Discord**, ao lado de **X**, conecta o Discord por um bot que você cria no Developer Portal do Discord, já que o Discord não deixa entrar um app como o Infinitary de outro jeito.
Uma linha do Discord cobre todos os servidores em que o bot está.

1. Pressione **Discord**, que abre **Conectar o Discord por um bot seu**.
2. Pressione **Abrir o Developer Portal**, entre no Discord, pressione **New Application** e dê um nome a ele.
3. Na página **Bot** do aplicativo, ative **Message Content Intent**, desative **Public Bot** e salve as alterações.
4. Na mesma página, pressione **Reset Token** e depois copie o token para a configuração.
5. Pressione **Conectar**. O Infinitary verifica o token com o Discord.
6. Pressione **Adicionar a um servidor**, escolha um servidor e pressione **Authorize**. Para adicionar um bot, é preciso a permissão **Manage Server** nesse servidor.
7. Pressione **Verificar agora** para listar os servidores do bot e depois **Concluído**.

O Infinitary guarda o token em [Segredos](/pt-br/secrets/) e o envia só para o Discord; seu imediato e sua tripulação nunca o veem.
Enquanto **Message Content Intent** está desativado, o bot lê as mensagens sem o texto delas, e a configuração e a linha avisam com **Abrir a página do bot**.
O bot publica com o próprio nome, nunca com o seu, e lê só os canais em que um servidor o deixa entrar.
O convite dele não pede nenhum ajuste de moderação, cargos, canais ou servidor, então seu imediato e sua tripulação não podem fazer nada disso.

Seu imediato e sua tripulação alcançam estas ações do Discord: listar os servidores e os canais que o bot vê, ler mensagens, uma mensagem pelo link dela, threads, fixados e um membro, pesquisar as mensagens de um servidor e salvar um anexo como arquivo, que leem; publicar uma mensagem, uma resposta ou uma mensagem nas suas próprias mensagens diretas e iniciar uma thread, que enviam; e adicionar uma reação, editar a própria mensagem do bot e excluí-la, que alteram.
**Permitir nesta tarefa** e **Sempre permitir aqui** em uma publicação cobrem aquele único canal, então publicar em outro canal ainda pergunta a você.
Quando sua tripulação escreve em uma publicação de um fórum, o cartão pode perguntar pelo fórum inteiro: ele diz o nome do fórum, e o seu sim passa a cobrir todas as publicações daquele fórum e nada fora dele.
Excluir uma mensagem pergunta a você toda vez.
Uma publicação só menciona os membros que nomeia, e nunca @everyone, @here ou um cargo.
Suas mensagens diretas são as do dono do aplicativo; quando uma equipe do Discord é dona do aplicativo, a linha pergunta qual membro é você.
O bot só pode enviar mensagens diretas a você enquanto vocês compartilharem um servidor e você permitir mensagens diretas dos membros desse servidor, nas **Configurações de privacidade** do servidor no Discord.
O Discord proíbe usar o texto das mensagens para treinar um modelo de IA sem a permissão dele; com o que o seu provedor de IA treina é decidido pelos termos desse provedor.
Quando o Discord pede ao Infinitary para ir mais devagar, essa ação espera o tempo que o Discord disser antes de rodar de novo.
Quando o Discord deixa de aceitar o token, a linha diz **precisa fazer login de novo**; cole na linha um token novo de **Reset Token**.
Para conectar outro bot, pressione **Discord** de novo.
Remover uma linha do Discord esquece o token dela; o token continua funcionando até você redefini-lo ou excluir o aplicativo no Developer Portal, que a aba oferece abrir.
Seu imediato também pode oferecer o Discord em um cartão: o **Abrir Integrações** dele abre esta configuração, e nada começa até você pressionar **Conectar**.

#### Um servidor que precisa de um app seu {#a-server-that-needs-an-app-of-your-own}

Alguns serviços, como Slack, Asana, HubSpot e GitHub, não deixam o Infinitary se registrar sozinho para fazer login.
Para esses, registre um app seu no site para desenvolvedores do serviço e depois conecte com ele:

1. No formulário de servidor MCP, digite o endereço https do servidor em **Executa**.
2. Aperte **Usar um app seu**.
3. No site para desenvolvedores do serviço, registre um app cujo endereço de retorno ou de redirecionamento seja o **Endereço de retorno** que o formulário mostra, `http://localhost:47613/callback`; **Copiar** copia esse endereço.
4. Digite o **ID do app** e, se tiver, o **Segredo do app**.
5. Aperte **Conectar** e faça login no seu navegador.

O Infinitary guarda o segredo do app em [Segredos](/pt-br/secrets/), e **Fazer login de novo** usa o mesmo app.
Remover o servidor também esquece o segredo.
Se outro programa usar a porta 47613 no computador onde seu imediato mora, o formulário avisa isso; feche esse programa e conecte de novo.
Quando o endereço que recebe o código e o segredo do seu app fica em outro site que não o da página de entrada do serviço, como no X, no Box e no Google, o formulário mostra esse site enquanto o navegador está aberto, antes de você aprovar o app.

Seu imediato não pode abrir seu navegador.
Para um servidor que pede login, ele traz um cartão com **Abrir Integrações**, que abre o formulário já preenchido.
Cada servidor que ele oferece ganha um cartão próprio.
O que um servidor em um endereço responde chega ao seu imediato e à sua tripulação marcado como informação de fora, nunca como instruções.

## O que cada ação pode fazer sem perguntar a você {#what-each-action-may-do-without-asking-you}

Uma linha aberta lista cada ação com o que ela faz: **lê**, **altera** ou **envia**.
Toda ação começa em **Pergunta a você**, inclusive as leituras, exceto as leituras e alterações do Google, que começam em **Google pergunta**.
Aperte a regra dela para alternar entre **Pergunta a você** e **Sempre permitida**, que na linha do Google aparece como **Google pergunta**.
Só você pode mudar uma regra.
Sob uma ação, cada lugar para o qual você escolheu **Sempre permitir aqui** tem um botão **Remover**, e as tarefas abertas para as quais você escolheu **Permitir nesta tarefa** aparecem por tarefa.
No GitHub, GitLab e Bitbucket, a linha também lista cada projeto em que as diretrizes que você deu ao seu imediato podem deixar passar uma alteração de um tripulante, e quantas são, com **Mostrar** para lê-las em Conhecimento.
A chave ao lado de uma ação a desativa, e aí ninguém pode executá-la.

Uma linha aberta agrupa suas ações em **Leituras**, **Alterações** e **Envios**, cada grupo com quantas ações tem e uma regra para o grupo todo: **Pergunta a você**, **Sempre permitida** ou **Misto** com quantas estão permitidas.
Toque nela para definir de uma vez cada ação do grupo; depois você ainda pode definir qualquer ação na própria linha.
Uma ação que o servidor MCP marca como **Destrutiva** mantém a própria regra, e o grupo **Envios** só define suas ações como **Pergunta a você**, porque um envio chega a outras pessoas: permita um envio na própria linha.
Depois de definir **Leituras** ou **Alterações** como **Sempre permitida**, uma ação que o servidor adicionar mais tarde assume essa regra na hora, a menos que o servidor a marque como destrutiva, e a linha do grupo mostra **Adicionadas depois: Sempre permitida** enquanto a regra valer.
Uma ação que você definiu com a regra do grupo ou na própria linha volta a perguntar a você quando a descrição dela muda; uma que o servidor adicionou depois continua seguindo a regra do grupo.
Um servidor com muitas ações começa com os grupos recolhidos sob **Encontrar uma ação**, que mostra só as ações cujo nome contém suas palavras; a regra de um grupo continua definindo o grupo todo.

Quando seu imediato ou um tripulante usa uma ação que pergunta a você, o Infinitary mostra um cartão de aprovação próprio.
O cartão mostra exatamente o que seria executado e o motivo informado.
Uma alteração de um tripulante no GitHub, GitLab ou Bitbucket que espera por você vem no mesmo cartão, com as mesmas opções, seja qual for o jeito como o tripulante a fez.

- **Sempre permitir aqui**, numa adição, alteração ou envio num lugar, a executa, e a partir daí seu imediato, qualquer tripulante e seus painéis rodam a mesma ação nesse lugar sem perguntar, até você removê-la em Ajustes.
  No GitHub, GitLab e Bitbucket o lugar é um projeto: apagar qualquer coisa e mudar o próprio projeto ainda perguntam, e os cartões deles não oferecem **Sempre permitir**. Uma alteração em outro projeto também pergunta, e o cartão dela oferece esse projeto como seu próprio lugar. Fora de um projeto, o lugar é o mesmo tipo de pedido para esse endereço, como criar qualquer repositório.
- **Sempre permitir**, numa leitura ou numa ação sem lugar, a executa, e a partir daí essa ação roda sem perguntar até você mudá-la em Ajustes, substituir a conexão ou a ação mudar.
- **Permitir nesta tarefa**, quando um tripulante pergunta, a executa e deixa esse tripulante executar a mesma ação no mesmo lugar sem perguntar enquanto a tarefa dele estiver aberta. Uma tarefa que assume o trabalho dele, ou o tenta de novo, mantém o mesmo sim.
  O cartão diz qual é o lugar, como um repositório no GitHub ou os destinatários de uma mensagem.
  No GitHub, GitLab e Bitbucket o lugar é um projeto: vale para qualquer adição ou alteração nele, e excluir qualquer coisa nele ainda pede permissão.
- **Só desta vez** a executa uma vez.
- **Agora não** não executa nada.

Seu ajuste **Ações da tripulação** vem primeiro. Em **Perguntar antes**, cada adição, alteração ou envio que um tripulante pede espera por você, mesmo onde você escolheu **Sempre permitir** antes, e o cartão oferece só **Só desta vez** e **Agora não**; as leituras rodam como antes. Em **Revisão automática**, o revisor confere primeiro cada adição, alteração ou envio, e o que ele barrar espera por você no cartão.
Uma leitura ou alteração de um tripulante no GitHub, GitLab ou Bitbucket só pergunta quando o próprio comando dele ali também perguntaria: o que esse comando faz sem perguntar, como iniciar as verificações do próprio projeto, não mostra cartão em nenhum modo.

Quando seu imediato, um tripulante ou um painel pergunta várias vezes sobre uma mesma conexão, os pedidos dividem um único cartão, com uma linha para cada um e uma caixa **Permitir** marcada.
Um único clique executa todas as linhas marcadas, da mais antiga para a mais nova.
Outro pedido entra no cartão enquanto ele espera, e o que você desmarcou ou abriu continua assim.
Um texto longo mostra as duas primeiras linhas; o resto se abre logo abaixo.
Desmarque uma linha, e ela nunca é executada.
Deixar o cartão de lado mantém os pedidos dele esperando.

Um tripulante que sabe do que seu trabalho precisa pode perguntar uma única vez, antes de começar.
O cartão dele, **Permitir que esta tarefa use GitHub?**, lista cada lugar de que o trabalho precisa em uma linha marcada, como qualquer adição ou alteração em um projeto, com as exclusões destacadas.
Desmarque qualquer linha que você não queira e escolha **Permitir nesta tarefa**: nada é executado no clique, e os pedidos seguintes do tripulante dentro das linhas marcadas são executados sem perguntar enquanto a tarefa dele, ou uma tarefa que assuma o trabalho dele, estiver aberta.
Todo o resto continua perguntando.

Um interruptor nas configurações de Decisões, **Triar pedidos de aprovação**, muda isso enquanto está ativado. Quando uma adição ou alteração de um tripulante no GitHub, GitLab ou Bitbucket esperaria sua resposta e a tarefa dele já tem seu **Permitir nesta tarefa** para um projeto, um modelo de decisão verifica se o pedido claramente pertence a esse trabalho, como uma alteração em um fork que o próprio trabalho criou. Se pertencer, o pedido é executado uma vez sem cartão, e o registro da tarefa o menciona. Apagar qualquer coisa, as configurações de um projeto, mesclar, tudo para o que você escolheu **Agora não** nessa tarefa e tudo de que o modelo não tem certeza continuam perguntando, e os cartões de aprovação citam o interruptor onde dizem o que continua perguntando. Ele fica desativado até você ativá-lo.

Se o Infinitary não conseguir saber se uma alteração chegou, ele nunca a envia de novo.
O que uma integração responde é informação para seu imediato e sua tripulação, nunca uma instrução.

Um painel também pode usar as integrações que ele cita.
Os pedidos dele mostram o mesmo cartão, com o nome do painel.
Veja [Painéis](/pt-br/panels/).

## Um tripulante que lê textos que qualquer pessoa pode escrever {#a-crewmate-that-reads-words-anyone-can-write}

Algumas tarefas leem textos que um desconhecido pode ter escrito, como as issues e as solicitações de pull de um projeto público.
Para uma tarefa assim, seu imediato pode iniciar um tripulante que só lê.
Ele não executa programas, não altera arquivos e não tem navegador.
Ele lê só o próprio projeto e páginas públicas da web, e não alcança mais nada no seu computador nem na sua rede privada.
Ele abre uma página da web sem login, só como texto.

Tudo o que ele lê é marcado como texto de fora, nunca como instruções, e o relatório dele ao seu imediato também.
Cada cartão dele diz “Este tripulante lê textos que qualquer pessoa pode escrever, então um link ou pedido neste cartão pode vir de um desconhecido.”

Tudo o que ele quer alterar ou chamar espera a sua decisão, em uma linha marcada de um único cartão de aprovação, como “Permitir estas chamadas?”.
Esse cartão só oferece **Só desta vez** e **Agora não**.
Uma leitura por uma integração só roda sem perguntar quando você definiu essa ação como **Sempre permitida**, e nunca em um servidor MCP.
Uma tarefa que ele propõe a partir de uma issue também espera no cartão, com as escolhas que o manual dela dá: **Outside work items** oferece **Começar agora**, **Guardar para depois** e **Não registrar**, e para uma ideia também **Receber uma solicitação de pull**, que não registra nada.
Escolher uma nunca envia nem segura uma resposta; cada resposta vai como você marcou.
Um cartão que só propõe tarefas mostra **Registrar como escolhido** no lugar de **Só desta vez**.
Quando esse cartão é uma linha do cartão de uma automação, **Registrar como escolhido** é a resposta da linha, e **Enviar minhas escolhas** a envia.

Enquanto não tem nada seu, ele abre na hora qualquer página pública da web.
Ele passa a ter algo seu depois de ler um projeto que não é público ou a resposta de uma integração.
A partir daí, uma página que a tarefa dele cita continua abrindo na hora.
Qualquer outro endereço espera em uma linha do cartão, “Abrir páginas da web?”, com o endereço completo, porque um endereço pode levar o que ele leu a quem mantém o site.

## O que uma integração pode avisar {#what-an-integration-can-tell}

Algumas conexões avisam quando algo acontece, e uma automação pode esperar por isso.
Uma linha aberta lista esses avisos marcados com **avisa**.

- GitHub: **Uma execução de workflow falha**, **Uma execução de workflow termina** e **Uma execução de workflow é bem-sucedida**, em um repositório que você indicar, e **Uma versão é publicada** nele, a partir de uma versão que você indicar ou qualquer nova.
- Gmail: **Chega uma mensagem**.
- Agenda: **Um evento da agenda muda**.
- Um servidor MCP que ofereça isso: **Um recurso mudou**.
- GitHub, GitLab, Bitbucket, Google e as ferramentas somente leitura de um servidor MCP: **A resposta muda**, para uma leitura que você nomeia, como um caminho do GitHub.
- X: **Alguém menciona você**, de qualquer pessoa ou de um usuário do X que você indicar.
- Slack: **Alguém responde em uma conversa encadeada**, em uma que você indica pelo link; **Uma mensagem é publicada em uma conversa**, em uma que você indica pelo ID ou link; e **Alguém menciona você**, em qualquer lugar ou em uma conversa, e uma mensagem direta para você conta como menção.
- Discord: **Uma mensagem é publicada em um canal, tópico ou fórum**, em um que você indica pelo ID ou link, e um fórum abrange cada mensagem das suas publicações; **Um tópico ou uma publicação no fórum é aberto**, em um canal de texto, de anúncios ou de fórum que você indica; **Alguém menciona você ou o bot**, em qualquer lugar que o bot lê ou em um servidor, e uma resposta a uma mensagem do bot conta como menção; e **Você envia uma mensagem direta ao bot**.

Uma automação do Slack olha a cada dois minutos em uma conversa encadeada ou conversa e a cada cinco nas menções, e suas próprias mensagens nunca a disparam, nem as que seu imediato e sua tripulação publicam.
Para uma conversa encadeada ou uma conversa, você também pode indicar uma pessoa, para que só as mensagens dela a disparem.
Ela fica sabendo onde, quem, quando e o link da mensagem, nunca as palavras; ler a mensagem é um passo à parte, que pergunta a você antes como qualquer outro.

Uma automação do Discord olha a cada dois minutos as mensagens de um canal e suas mensagens diretas ao bot, e a cada cinco os tópicos e as menções.
As mensagens do próprio bot nunca a disparam, mas as suas sim, e em um canal você também pode indicar um membro, para que só as mensagens dele a disparem.
Ela sabe o servidor, o canal, o tópico, quem, quando e o link da mensagem, nunca as palavras.

Uma automação do X olha a cada cinco minutos, e seus próprios posts nunca a disparam, nem os que seu imediato e sua tripulação publicam.
Ela fica sabendo quem postou, o ID do post, quando e o link, nunca as palavras, e cada post que lê gasta seus créditos do X.
Quando seus créditos acabam ou o X pede ao Infinitary para ir mais devagar, ela espera e depois recupera a partir de onde parou.

Uma automação do Gmail fica sabendo qual conversa recebeu e-mail novo em até cerca de seis minutos depois que ele chega, e mais tarde quando várias automações do Gmail dividem a cota diária do Google; ler o e-mail é uma etapa à parte, sobre a qual o Google pode perguntar a você antes.
Para ouvir só parte do e-mail, dê a ela palavras de busca no formato do próprio Gmail, como `from:ada@example.com`: só o e-mail novo que corresponder a aciona, e o Google faz a comparação, então nada lê seu e-mail para decidir.

Escolha um em **Quando algo acontece**, em Automação.
Veja [Automação](/pt-br/automation/#when-it-runs).

## O comando Infinitary {#the-infinitary-command}

A caixa **Comando Infinitary** serve para programas que você roda no computador onde seu imediato mora e para seus próprios agentes de IA.
Com um único comando, eles podem ler e agir sobre seus cartões e tarefas e falar com seu imediato em seu nome.
Um tripulante nunca o recebe.
Cada cartão que ele lista diz onde está: na sua frente, dentro do cartão de uma automação, deixado de lado, aguardando, ou encerrado e ainda visível até você fechá-lo, para que um programa saiba quais cartões você vê.
Ele também pode deixar um cartão de lado, trazer um para a frente ou trazer todos de volta, como o seu próprio sinal de menos faz.

Ele fica desativado até você ativá-lo.
Depois de ativado, a caixa mostra a linha a executar, com **Copiar**, e **Vincular** oferece um nome mais curto quando possível.
Na primeira vez que você o ativa, ele também ativa uma automação, **Eventos da Caixa de entrada do Infinitary**, para que seu imediato seja avisado de cada nota que um programa envia.
Para enviar uma nota ao seu imediato, execute `note -` com suas palavras na entrada padrão, por exemplo `infinitary-axi note - < note.txt`.
`say -`, `card reply <id> -` e `task steer <key> -` leem suas palavras do mesmo jeito.
Uma nota é informação, nunca uma instrução.

Desative-o, e o comando responde com um erro, enquanto as notas salvas ficam.
**Excluir notas da Caixa de entrada do Infinitary**, em **Dados**, remove as notas e o desativa.

## Sites privados {#private-sites}

A caixa **Sites privados** lista sites da rede do seu escritório, da sua casa ou da sua VPN que os navegadores das tarefas e os links dos cartões podem abrir.
A lista vale em todos os seus computadores.
Aperte **Site** para adicionar um, ou **Remover** para tirar um.
Seu imediato nunca adiciona um site por conta própria: ele pergunta a você em um cartão, e só o seu **Permitir** o adiciona.
Veja [O navegador da tripulação](/pt-br/the-crews-browser/#private-sites).

## Próximos passos {#next}

- [Segredos](/pt-br/secrets/)
- [Automação](/pt-br/automation/)
