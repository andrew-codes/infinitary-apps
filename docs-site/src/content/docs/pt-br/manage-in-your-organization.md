---
title: Gerenciar o Infinitary na sua organização
description: Para administradores. Desative o navegador da tripulação, o acesso remoto, o Diagnóstico e os relatórios de uso próprios de uma pessoa, limite os sites que o navegador da tripulação abre e as contas em que ele faz login, peça uma permissão antes que outro dispositivo controle um computador, limite o quanto a tripulação faz por conta própria e execute seus próprios hooks antes de cada ação da tripulação, limite os servidores MCP que ela alcança, as habilidades que ela lê e de onde vêm os manuais e painéis dela, nos computadores que você gerencia, com um perfil do Mac, a Política de Grupo do Windows ou um arquivo de política, e envie uso, erros e um registro de auditoria ao seu próprio coletor.
---

Esta página é para o administrador de computadores que executam o Infinitary.
Uma política que você define desativa partes do Infinitary em um computador que você gerencia, e nem a pessoa que o usa nem os projetos em que ele trabalha podem reativá-las.
O Infinitary não precisa de nenhuma conta nem de nenhum servidor nosso para isso: cada computador lê a política de lugares que só um administrador pode gravar.

## O que você pode desativar {#what-you-can-turn-off}

Cada ajuste é um interruptor: `true` desativa a parte dele, e `false`, ou deixá-lo de fora, não desativa nada.

| Chave | O que `true` desativa |
| --- | --- |
| `disableBrowser` | O navegador da tripulação. Nenhuma tarefa abre uma página da web em um navegador próprio, e uma tarefa não tem a aba **Navegador**. Um navegador já aberto é fechado. |
| `disableRemoteAccess` | Toda conexão vinda de outro dispositivo ou para ele. Celulares, tablets e outros computadores não conseguem parear nem se conectar, e o Tailscale integrado, as conexões por SSH, as cópias do imediato mantidas em outro computador e os avisos no celular param. Só a própria janela e a linha de comando do computador gerenciado alcançam o imediato dele. |
| `disableDiagnostics` | O Diagnóstico. O Infinitary não guarda nem envia Diagnóstico do computador gerenciado nem dos celulares pareados com ele, e esquece seu ID de instalação e os eventos que aguardavam envio. |
| `disableCardSharing` | O compartilhamento de cartões como links. Nenhum cartão oferece **Compartilhar**, e os links abertos continuam listados nos Ajustes para copiar ou encerrar. |
| `disableUsageConnection` | Os relatórios de uso próprios da pessoa. Nenhuma conexão de relatórios pode ser adicionada ou editada nos Ajustes, e uma já salva não envia nada, enquanto **Remover** continua disponível. Uma configuração de relatórios da empresa nos ajustes gerenciados do Claude Code não é essa conexão e continua enviando relatórios. |
| `disableSecretsWithoutAsking` | **Sempre permitida** para segredos guardados. Ajustes → **Segredos** mostra a opção desativada, o cartão de um segredo não oferece **Sempre permitir**, e cada segredo em Sempre permitida volta a perguntar antes de cada uso. O ajuste continua salvo e volta a valer quando a política é retirada. |

Cada computador lê a própria política.
Quando uma tarefa roda em outro dos computadores da pessoa, ela segue a mais rígida das políticas dos dois computadores, então uma política no computador onde o imediato mora também vale para o trabalho que ele manda para outro lugar.
O Diagnóstico, a conexão de relatórios de uso e os cartões compartilhados enviam só do computador onde o imediato mora, então `disableDiagnostics`, `disableUsageConnection` e `disableCardSharing` valem lá.
Segredos também decide cada uso nesse computador, então `disableSecretsWithoutAsking` vale lá.

Uma versão do Infinitary que não conhece uma chave a lista nos Ajustes e não desativa nada por ela.

## Permita só alguns tipos de conexão remota {#allow-only-some-kinds-of-remote-connection}

Em vez de desativar toda conexão remota, `allowRemoteAccess` lista os tipos que continuam permitidos, e todo tipo que ele deixa de fora fica fechado nos dois sentidos.

| Tipo | O que ele permite |
| --- | --- |
| `phones` | Celulares e tablets: parear com eles, a conexão deles, o Tailscale integrado para um celular longe do computador e os avisos no celular. |
| `computer-windows` | A janela de outro computador controlando o imediato do computador gerenciado, e a janela do computador gerenciado controlando o de outro. |
| `work-computers` | Outros computadores que rodam trabalho: parear com eles por um link, um comando ou o endereço deles, encontrar computadores por perto, o Tailscale integrado, as cópias do imediato mantidas lá, e assumir e mover o imediato. |
| `this-computer-users` | Outra conta no computador gerenciado que roda trabalho. Ela se conecta pelo loopback do próprio computador, então este tipo sozinho não abre nada para a rede. |

```json
{ "allowRemoteAccess": ["phones", "work-computers"] }
```

Uma lista vazia não permite nenhum tipo, assim como `disableRemoteAccess`.
Quando vários lugares definem a lista, só continuam permitidos os tipos que todos eles listam, e `disableRemoteAccess` prevalece sobre qualquer lista.
Um lugar que não pode ser lido não permite nenhum tipo.
Uma conexão de um tipo que sai da lista é fechada na hora.

Cada exemplo traz a lista: no perfil do Mac, exclua `disableRemoteAccess` e as duas linhas do comentário em volta da lista; no Windows, habilite **Allow only some kinds of remote access** e coloque um tipo em cada linha; com arquivos, exclua `disableRemoteAccess` de `managed-policy.json` e adicione `remote-access.json` a `managed-policy.d`.
No Windows, definir essa política como **Desabilitado**, ou habilitá-la sem nenhuma linha, não limita nada, assim como **Não configurado**; para não permitir nenhum tipo, habilite **Turn off remote access** (`disableRemoteAccess`).

## Pergunte à pessoa antes que outro dispositivo controle um computador {#ask-the-person-before-another-device-drives-a-computer}

Mais um interruptor, `requireLocalApproval`, mantém o acesso remoto ativado, mas pergunta antes.
Em um computador cuja própria política o define como `true`, nenhum outro dispositivo controla o Infinitary ali até a pessoa diante desse computador permitir:

- o imediato de outro computador abrindo ali uma conversa da tripulação, enviando mensagens a ela, copiando um arquivo dele ou atualizando o Infinitary ali;
- uma janela em outro computador, ou um celular ou tablet, controlando o imediato que vive ali.

A pessoa responde na janela do Infinitary nesse computador, em uma notificação do sistema com **Permitir** e **Agora não**, ou, em um computador sem tela, com `work allow` e `work end` em um terminal.
Para permitir que uma janela ou um telefone controle um imediato sem tela, execute `infinitary allow` em um terminal no computador do imediato.
Um programa que a tripulação iniciou não pode responder.
Uma permissão nomeia o dispositivo que pediu e dura 8 horas, a menos que a pessoa a encerre antes nos Ajustes ou com `work end`.
Uma atualização pergunta toda vez, nomeando a versão que está ali e a versão para a qual mudaria.
Num terminal, `work allow --update` permite só essa atualização.
Enquanto um computador espera, a tarefa do outro dispositivo mostra **Aguardando permissão em** esse computador.
Depois de **Agora não**, uma tarefa que o Infinitary posicionou sozinho vai para outro computador, e uma tarefa que você pôs nesse computador espera no Backlog até você iniciá-la.

## Modos de aprovação e revisão automática {#approval-modes-and-automatic-review}

Cada pessoa escolhe **Ações da tripulação** em Ajustes → **Geral**: o quanto a tripulação dela faz sem o sim dela.
`allowedApprovalModes` limita os modos que ela pode escolher, e `autoReview` dá ao revisor automático as regras da sua organização.

| Modo | Nos Ajustes | Um comando, uma requisição web ou uma edição fora da própria cópia do projeto do tripulante |
| --- | --- | --- |
| `full` | **Acesso total** | Roda. |
| `auto` | **Revisão automática** | Roda quando o revisor permite. |
| `ask` | **Perguntar antes** | Roda só depois do sim da pessoa em um cartão que nomeia exatamente essa ação, uma vez. |

Ler arquivos, e editar dentro da própria cópia do projeto do tripulante, rodam em todos os modos.
O modo vale para todo modelo que a tripulação usa, seja qual for o provedor que o executa.
As chamadas de uma integração e as escritas no GitHub seguem o modo dentro da própria verificação de consentimento do app: suas leituras rodam em todos os modos, em **Revisão automática** o revisor confere cada mudança ou envio antes que um sim anterior o deixe passar, e em **Perguntar antes** cada mudança ou envio roda só depois do sim da pessoa no seu próprio cartão, uma vez.
Em todos os modos, uma tarefa que entrega seu trabalho continua escrevendo no próprio projeto no GitHub sem cartão e sem revisão.

Enquanto nenhum lugar define `allowedApprovalModes`, todos os modos são permitidos e **Acesso total** é o padrão.
Quando um lugar a define, um modo continua permitido só quando todo lugar que a define lista esse modo.
Quando não sobra nenhum, ou um lugar não pode ser lido, só `ask` é permitido.
Um modo que a política não permite aparece nos Ajustes mas não pode ser escolhido, e uma tripulação cuja escolha não é permitida trabalha no modo permitido mais próximo que seja mais rígido.

### As regras do revisor {#the-reviewers-rules}

Em **Revisão automática**, um revisor confere cada uma dessas ações antes de ela rodar.
Ele lê a ação, o objetivo da tarefa, as próprias palavras da pessoa, o trabalho recente do tripulante e as regras, e confia nos remotos do próprio projeto e no host onde o projeto fica.
Por conta própria, ele barra dados de clientes ou pessoais, segredos ou credenciais indo para qualquer lugar em que não confia, e um login, senha, código ou etapa de autenticação multifator que a pessoa não pediu.
Uma ação barrada só roda depois do sim da pessoa em um cartão.
Uma revisão que falha, ou que leva mais de 20 segundos, também barra a ação.
O revisor é o modelo de decisão que a pessoa escolheu nos Ajustes; quando nenhum responde, toda ação revisada espera pelo sim da pessoa.

`autoReview` acrescenta suas regras, escritas em palavras simples, nas quatro listas que a configuração `autoMode` do Claude Code usa:

| Lista | Suas regras |
| --- | --- |
| `environment` | Contam ao revisor sobre sua organização, como os repositórios, domínios e serviços em que ele confia. |
| `allow` | Nomeiam ações que o revisor deixa rodar. |
| `soft_deny` | Nomeiam ações que ele barra a menos que uma regra `allow` ou as próprias palavras da pessoa as cubram; o sim da pessoa ainda pode deixar uma rodar. |
| `hard_deny` | Nomeiam ações que ele sempre barra; nenhum sim deixa uma rodar. |

As regras de todos os lugares são somadas.
Cada lista guarda no máximo 64 regras, e todas as listas juntas no máximo 16.000 caracteres; além disso, **Revisão automática** não é permitida, porque uma regra nunca é cortada.

## Execute os hooks da sua organização {#run-your-organizations-hooks}

Um hook é um comando que verifica cada ação que um tripulante faz, antes ou depois de ela rodar, e pode pará-la.
`hooks` define os hooks da sua organização, no mesmo formato do ajuste `hooks` do próprio Claude Code, então você pode copiar os hooks que a sua organização já dá ao Claude Code.
Eles rodam antes dos hooks próprios de cada pessoa, em cada ação que cobrem, em todo modelo que a tripulação usa, com **Hooks** ativado pela pessoa ou não.
`allowManagedHooksOnly` definido como `true` mantém só os hooks da sua organização: os hooks próprios de cada pessoa e os dos projetos dela param de rodar, e **Hooks** em Ajustes mostra **Desativado** e não pode ser mudado até a chave sair.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "/opt/example-org/bin/command-guard",
            "timeout": 30
          }
        ]
      }
    ]
  },
  "allowManagedHooksOnly": true
}
```

Cada evento guarda grupos de hooks, e o `matcher` de cada grupo nomeia as ações que ele cobre em todo modelo, como `Bash` para comandos de shell ou `Edit|Write` para edições e arquivos novos.
Todo tripulante chama as ferramentas do próprio Infinitary, como seus relatórios e cartões, como comandos de shell como `infinitary-task-axi report`, então um hook de `Bash` também vê essas chamadas; um guarda que recusa comandos que não conhece precisa deixá-las passar, ou a tripulação não consegue relatar.
O Infinitary executa hooks `command` em `PreToolUse`, antes de uma ação, e em `PostToolUse`, depois dela; Ajustes lista um hook de qualquer outro evento ou tipo como não executado.
Um hook responde como no Claude Code: antes de uma ação, o código de saída 2 ou `deny` a para, e `ask` a segura até o sim da pessoa; depois de uma ação, o código de saída 2 ou `block` faz o resultado dela falhar.
Um hook que não consegue iniciar, ou que passa do seu `timeout` em segundos (60 quando omitido), para a ação, ou faz o resultado dela falhar depois.

Instale cada programa que um hook executa em um caminho absoluto, em uma pasta em que só administradores podem gravar, já que quem pode mudar o programa decide o que o hook faz.
Um hook que o Infinitary não consegue executar como está escrito para toda ação que cobre, para que um erro nunca deixe uma ação passar: um programa ou script indicado sem o caminho absoluto, um arquivo da pasta do projeto, um `matcher` que não é uma expressão regular, ou um `timeout` fora do intervalo de 1 a 600 segundos.
O Infinitary não lê o filtro `if` do Claude Code, então um hook que tem um roda em toda ação que o `matcher` dele cobre.

Os hooks de todos os lugares são somados, e cada hook roda uma vez, não importa quantos lugares o nomeiem.
Um lugar que não pode ser lido não adiciona nenhum hook e ativa `allowManagedHooksOnly`.
Quando uma tarefa roda em outro computador da pessoa, os hooks da política própria desse computador também rodam lá.
No Claude, um hook que os ajustes gerenciados do próprio Claude Code também guardam fica com o Claude Code, que o executa uma vez pelas próprias regras, ao lado dos hooks da pessoa em vez de antes deles.

Cada exemplo traz as duas chaves: no perfil do Mac, exclua as duas linhas do comentário em volta delas; no Windows, ative **Run your organization's hooks**, com os hooks como texto JSON em uma linha, e **Run only your organization's hooks**; com arquivos, adicione `hooks.json` a `managed-policy.d`.
Troque o comando do exemplo pelo caminho do programa que você instalou, já que, até haver um programa lá, o hook de exemplo para todo comando de shell.

## Permita somente alguns servidores MCP {#allow-only-some-mcp-servers}

`allowedMcpServers` lista os servidores MCP que podem rodar, e `deniedMcpTools` lista as ferramentas que a tripulação não pode chamar neles, nos formatos de entrada dos ajustes gerenciados do Claude Code.
Uma entrada nomeia um servidor por `serverUrl`, um endereço em que `*` representa qualquer sequência de caracteres, ou por `serverCommand`, o programa e seus argumentos exatamente como rodam.
Um `serverUrl` é comparado por esquema, host, porta e caminho separadamente, então um `*` no host nunca alcança o caminho, e nem as maiúsculas do host nem uma porta padrão escrita como `:443` mudam nada.
Um padrão sem caminho cobre todos os caminhos do seu servidor, e um sem porta só a porta padrão do esquema, então escreva `:*` para qualquer porta; um padrão sem `://`, como `*`, é comparado com o endereço inteiro, então o seu `*` alcança o caminho.

```json
{
  "allowedMcpServers": [
    { "serverUrl": "https://mcp.notion.com/*" },
    { "serverUrl": "https://*.googleapis.com/*" },
    { "serverCommand": ["npx", "-y", "@modelcontextprotocol/server-memory"] }
  ],
  "deniedMcpTools": [
    { "serverUrl": "https://mcp.example.com/*", "tools": ["delete_page"] }
  ]
}
```

Quando vários lugares definem `allowedMcpServers`, um servidor só roda se todas as listas o nomearem; uma lista vazia não permite nenhum, e um lugar que não pode ser lido também não.
Uma ferramenta que qualquer lugar nega fica negada.
O nome de uma ferramenta também pode ter `*`, então `delete_*` nega toda ferramenta cujo nome começa com `delete_`.
Notion, Linear, Atlassian, Slack e os serviços do Google também se conectam por servidores MCP, reconhecidos por endereços como `https://mcp.slack.com/mcp` e `https://gmailmcp.googleapis.com/mcp/v1`.
Enquanto `allowedMcpServers` estiver definido, um comando que define `PATH` ou uma variável que carrega outro código, como `NODE_OPTIONS`, `LD_PRELOAD` ou `DYLD_INSERT_LIBRARIES`, é recusado, para que um comando da lista rode somente o próprio programa.
Um servidor que a lista deixa de fora não pode ser adicionado, e um adicionado antes para e mostra **Bloqueado pela sua organização**, mantendo as chaves e o login dele, até a pessoa removê-lo ou você permiti-lo.
A linha do Google mostra **Bloqueado pela sua organização** quando a lista não permite nenhum dos serviços do Google, e o login é mantido; enquanto a lista permitir alguns, as ações da tripulação nos demais são recusadas.
No Windows, escreva cada entrada como o texto JSON dela em uma linha própria, como `{"serverUrl":"https://mcp.notion.com/*"}`.
O Infinitary lê somente estas chaves: `allowedMcpServers` e `deniedMcpServers` nos ajustes gerenciados do Claude Code limitam o Claude Code, não o Infinitary.
Cada exemplo traz as duas listas: no perfil do Mac, exclua as duas linhas do comentário em volta delas, onde cada entrada é um `<dict>` em um `<array>`; no Windows, ative **Allow only some MCP servers** e **Block some MCP tools**; com arquivos, adicione `mcp-servers.json` a `managed-policy.d`.
Troque as entradas do exemplo pelas suas, já que até você fazer isso a lista permite só os servidores que ela nomeia.

### Os endereços das conexões MCP do próprio Infinitary {#the-addresses-of-infinitarys-own-mcp-connections}

O Slack, os serviços do Google e as opções Notion, Linear e Atlassian dos Ajustes se conectam nestes endereços, então uma lista permite cada um só quando uma entrada corresponde ao endereço dele:

| Conexão | Endereço |
| --- | --- |
| Slack | `https://mcp.slack.com/mcp` |
| Gmail | `https://gmailmcp.googleapis.com/mcp/v1` |
| Google Calendar | `https://calendarmcp.googleapis.com/mcp/v1` |
| Google Drive | `https://drivemcp.googleapis.com/mcp/v1` |
| Google Docs | `https://docsmcp.googleapis.com/mcp/v1` |
| Google Sheets | `https://sheetsmcp.googleapis.com/mcp/v1` |
| Notion | `https://mcp.notion.com/mcp` |
| Linear | `https://mcp.linear.app/mcp` |
| Atlassian | `https://mcp.atlassian.com/v2/mcp` |

`https://*mcp.googleapis.com/*` cobre os cinco serviços do Google e nenhum outro endereço do Google.
Um login do Google sem o Drive alcança só o Gmail e o Calendar, e a linha dele continua utilizável enquanto a lista permitir um dos dois.

### Servidores MCP neste computador {#mcp-servers-on-this-computer}

`restrictLoopbackMcp` definido como `true` limita um servidor MCP no computador gerenciado a um endereço escrito com `localhost` ou `127.0.0.1` e uma porta de 1024 a 65535, como `http://localhost:3000/mcp`.
Qualquer outra forma de escrever um endereço nesse computador é recusada antes de qualquer conexão: `[::1]`, outro endereço `127.`, `0.0.0.0`, outro nome para esse computador, um endereço sem porta e uma porta abaixo de 1024.
Um servidor adicionado antes em um endereço assim continua listado com **Remover**, mas não inicia, e um que já está rodando para, até a pessoa removê-lo ou a chave sair.
Uma página de login nesse computador que um servidor indica segue a mesma regra.
Um servidor que o Infinitary inicia como programa não é alcançado por um endereço, então esta chave não mexe nele; `allowedMcpServers` o limita.
As escutas do próprio Infinitary nesse computador, como aquela para onde um login volta, não são servidores MCP e continuam como estão.

## Desative as habilidades e os recursos próprios da pessoa {#turn-off-skills-and-the-persons-own-resources}

Mais três interruptores decidem o que um tripulante lê além da tarefa e do código do projeto.

| Chave | O que `true` desativa |
| --- | --- |
| `disablePersonalResources` | As instruções e habilidades globais da própria pessoa, e os manuais dela, incluindo cópias de manuais embutidos. Um manual embutido que uma cópia substituía volta a ser servido no lugar dela, e copiar um embutido é recusado. |
| `disableClaudePluginSkills` | As habilidades dos plugins do Claude Code que a pessoa ativou. |
| `disableRepositorySkills` | As habilidades das pastas do próprio projeto, em todos os modelos. O `AGENTS.md` do projeto, ou o `CLAUDE.md` dele quando não há um, continua sendo carregado, assim como os manuais que o Infinitary serve. |

Uma conversa da tripulação lê essas chaves quando abre, então uma mudança vale a partir do próximo início de uma tarefa, e uma conversa já aberta mantém o que leu.
Uma tarefa as segue em todo computador em que roda, e um computador que executa trabalho sob `disablePersonalResources` não lê nenhum dos recursos da pessoa, nem a cópia enviada do computador do imediato nem os próprios.
O Antigravity carrega sozinho as habilidades do próprio projeto, então sob `disableRepositorySkills` nenhum tripulante começa em um modelo do Antigravity; os modelos Claude e os dos outros provedores continuam rodando.
Um computador que executa trabalho com uma versão antiga demais para deixar de fora as habilidades do projeto não atende nenhum turno sob `disableRepositorySkills`, e a tarefa dele espera até esse computador se atualizar; um antigo demais para deixar de fora as habilidades de plugins não recebe nenhum dos recursos da pessoa.

## Limitar o que o navegador da tripulação abre {#limit-what-the-crews-browser-opens}

Mais cinco chaves limitam o navegador da tripulação no computador onde ele roda, sem desativá-lo.
Uma tarefa em outro dos computadores da pessoa segue também para essas chaves a mais rígida entre a política daquele computador e a política onde vive o imediato, como em qualquer outra chave.

| Chave | O que ela faz |
| --- | --- |
| `browserBlockedUrls` | Uma lista de endereços que nenhuma página ou quadro do navegador da tripulação abre. |
| `browserAllowedUrls` | Uma lista dos únicos endereços que uma página ou um quadro abre. Um endereço que as duas listas citam continua bloqueado. |
| `browserRequestHeaders` | Cabeçalhos que o navegador adiciona a cada requisição aos endereços que cada regra cita. |
| `disableBrowserDownloads` | `true` impede o navegador de salvar qualquer arquivo que um site ofereça. |
| `disableBrowserHttpOverride` | `true` remove **Abrir por http**, então o navegador nunca abre um site público por http simples. |

Escreva cada endereço como a política `URLBlocklist` do Chrome faz, assim uma lista que você mantém para o Chrome pode ser colada como está:

- `example.com` abrange esse site e todo nome abaixo dele, com qualquer esquema e caminho;
- `.example.com`, com um ponto no início, abrange só o próprio `example.com`;
- `https://*` abrange todo endereço https, e `*` todo endereço;
- `example.com:8443` abrange só essa porta, e `example.com/admin` esse caminho e todo caminho abaixo dele.

`*.example.com` não corresponde a nada, como no Chrome; escreva `example.com` no lugar.
Um endereço com uma consulta, ou um endereço `file:`, aparece nos Ajustes como um que esta versão não lê, e não corresponde a nada.

```json
{
  "browserBlockedUrls": ["example.com/admin", "files.example.net"],
  "browserAllowedUrls": ["example.com", "github.com"],
  "disableBrowserDownloads": true
}
```

As listas julgam as páginas e os quadros que o navegador abre, como a lista do Chrome faz: uma imagem ou um script que uma página carrega de um endereço bloqueado continua carregando.
Quando vários lugares definem uma lista de bloqueio, todo endereço que qualquer um deles lista fica bloqueado.
Quando vários lugares definem uma lista de permitidos, só continuam permitidos os endereços que todos eles listam, então escreva as mesmas entradas em cada um.
Uma lista de permitidos também impede o navegador de abrir as próprias páginas do computador gerenciado, como um servidor de desenvolvimento ou uma prévia que uma tarefa serve; liste `localhost` e `127.0.0.1` para mantê-las.
O Chrome costuma ser configurado com uma `URLBlocklist` de `*` e exceções em `URLAllowlist`; aqui um endereço que uma lista de bloqueio nomeia continua bloqueado, então coloque essas exceções só em `browserAllowedUrls` e deixe `*` fora de `browserBlockedUrls`.
Um lugar que não pode ser lido desativa o navegador da tripulação.

### Manter os logins nas contas da sua organização {#keep-sign-ins-to-your-organizations-accounts}

Vários serviços de login mantêm um navegador nas contas da própria organização quando cada requisição a eles leva um cabeçalho que cita essas contas.
Cada regra em `browserRequestHeaders` é um objeto com os endereços aos quais ela vai (`urls`, escritos como acima), o `name` do cabeçalho e o seu `value`:

```json
{
  "browserRequestHeaders": [
    {
      "urls": ["google.com"],
      "name": "X-GoogApps-Allowed-Domains",
      "value": "example.com,example.org"
    }
  ]
}
```

| Serviço | Cabeçalho e valor | Endereços | Página do fornecedor |
| --- | --- | --- | --- |
| Restrições de locatário v2 do Microsoft Entra | `sec-Restrict-Tenant-Access-Policy`: `<tenant ID>:<policy ID>` | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net`, `.login.live.com` e os outros hosts de login que a Microsoft lista | [Configurar restrições de locatário v2](https://learn.microsoft.com/entra/external-id/tenant-restrictions-v2) |
| Restrições de locatário v1 do Microsoft Entra | `Restrict-Access-To-Tenants`: os domínios ou IDs dos seus locatários, separados por vírgulas; e `Restrict-Access-Context`: o ID do seu diretório | `.login.microsoftonline.com`, `.login.microsoft.com`, `.login.windows.net` | [Restringir o acesso a um locatário](https://learn.microsoft.com/entra/identity/enterprise-apps/tenant-restrictions) |
| Google Workspace | `X-GoogApps-Allowed-Domains`: seus domínios, separados por vírgulas | `google.com` | [Bloquear o acesso a contas pessoais](https://knowledge.workspace.google.com/admin/security/block-access-to-consumer-accounts) |
| Slack | `X-Slack-Allowed-Workspaces-Requester`: o ID do seu workspace ou organização; e `X-Slack-Allowed-Workspaces`: os IDs dos workspaces ou organizações permitidos, separados por vírgulas | `slack.com` | [Aprovar workspaces do Slack para a sua rede](https://slack.com/help/articles/360024821873) |
| Dropbox | O cabeçalho e o valor que o Dropbox dá à sua equipe para o controle de rede | Os endereços que o Dropbox cita | [Controle de rede](https://help.dropbox.com/security/network-control) |

O controle de rede do Dropbox faz parte dos planos empresariais dele, e o Dropbox dá o cabeçalho a cada equipe em vez de citá-lo na página, então peça os dois ao Dropbox antes de escrever a regra.
Um serviço que precisa de dois cabeçalhos leva duas regras com os mesmos endereços.

As regras de todos os lugares se somam.
Quando duas regras dão a um cabeçalho valores diferentes para o mesmo endereço, o navegador não abre nada nesse endereço, já que enviar qualquer um dos valores afrouxaria o outro, e os Ajustes citam o cabeçalho e os endereços dele.
O próprio navegador define alguns cabeçalhos, como `Host` e `Cookie`, e uma regra que cita um deles torna o seu lugar ilegível.

No Mac, escreva cada regra como um `<dict>` dentro de um `<array>`; em um arquivo, como os objetos acima; no Windows, como o texto JSON de uma regra em cada valor numerado de uma subchave `browserRequestHeaders`, como as políticas de lista do Chrome são escritas, ou como um único `REG_SZ` com o array JSON inteiro.
As listas de bloqueio e de permitidos são escritas como qualquer outra lista: um `<array>` de itens `<string>` no Mac, e um `REG_MULTI_SZ` ou uma subchave de valores numerados no Windows.

## Permita manuais e painéis só dos lugares que você escolher {#allow-runbooks-and-panels-only-from-places-you-choose}

`allowedInstallSources` lista os únicos lugares de onde o imediato pode adicionar um manual ou painel.
Cada entrada é uma linha de texto:

| Entrada | O que permite |
| --- | --- |
| `folder:/Library/Company/Runbooks` | Essa pasta e tudo dentro dela, seguindo cada link. |
| `git:github.com/your-company` | Endereços Git nesse host sob esse caminho, por https ou ssh. |
| `npm:@your-company` | Pacotes npm nesse escopo, ou um pacote pelo nome exato, do registro do próprio npm. |
| `npm:@your-company https://npm.example.com/` | O mesmo, do seu próprio registro, não importa o que digam os ajustes de npm da pessoa. |

```json
{ "allowedInstallSources": ["git:github.com/your-company", "npm:@your-company"] }
```

Uma lista vazia não permite nenhum lugar, e um lugar que não pode ser lido também não permite nenhum.
Quando vários lugares definem a lista, uma origem precisa corresponder a uma entrada em cada um.
O Infinitary confere a origem antes de baixar qualquer coisa, e de novo quando a pessoa toca em **Adicionar**.
Um manual ou painel adicionado antes de um lugar que a lista deixa de fora para de funcionar, e os Ajustes o mostram como **Bloqueado pela sua organização** com **Remover**.
Os manuais incluídos continuam funcionando, assim como os manuais e painéis que a pessoa cria.
Cada exemplo traz a lista: no perfil do Mac, exclua as duas linhas do comentário em volta dela; no Windows, habilite **Allow runbooks and panels only from some places** e coloque uma entrada em cada linha; com arquivos, adicione `install-sources.json` a `managed-policy.d`.

## Baixe os exemplos {#download-the-samples}

Cada exemplo define nove interruptores como `true`: os quatro de [O que você pode desativar](#what-you-can-turn-off), `requireLocalApproval`, `restrictLoopbackMcp` e os três de [Desative as habilidades e os recursos próprios da pessoa](#turn-off-skills-and-the-persons-own-resources).
Ele permite só **Revisão automática** e **Perguntar antes**, e traz uma regra de exemplo em cada lista de revisão.
Exclua uma chave, ou defina um interruptor como `false`, para deixar essa parte ativada, e troque as regras de exemplo pelas suas.
Cada um também traz exemplos dos hooks da sua organização, de uma lista de servidores MCP e de uma lista de lugares de onde adicionar manuais e painéis, separados do resto até você escrever os seus ([Execute os hooks da sua organização](#run-your-organizations-hooks), [Permita somente alguns servidores MCP](#allow-only-some-mcp-servers), [Permita manuais e painéis só dos lugares que você escolher](#allow-runbooks-and-panels-only-from-places-you-choose)).

- [Perfil de configuração do Mac](/policy/infinitary.mobileconfig) (`infinitary.mobileconfig`)
- [Modelo administrativo do Windows](/policy/Infinitary.admx) (`Infinitary.admx`) e [seu arquivo de idioma em inglês](/policy/en-US/Infinitary.adml) (`en-US/Infinitary.adml`)
- [Arquivo de política](/policy/managed-policy.json) (`managed-policy.json`), e para a pasta `managed-policy.d` dele um [arquivo de hooks](/policy/managed-policy.d/hooks.json), um [arquivo de endereço da política](/policy/managed-policy.d/policy-address.json), um [arquivo de lista de acesso remoto](/policy/managed-policy.d/remote-access.json) que permite celulares e trabalho em outros computadores, um [arquivo de lista de servidores MCP](/policy/managed-policy.d/mcp-servers.json) e um [arquivo de origens de instalação](/policy/managed-policy.d/install-sources.json)

## Onde fica a política {#where-the-policy-lives}

O Infinitary lê cada lugar abaixo que contém uma política, a cada início e de novo até 30 segundos depois de uma mudança, sem reiniciar.
Nada na pasta pessoal da pessoa nem nos dados do próprio Infinitary é lido como política.

| Computador | Lugar | Quem grava |
| --- | --- | --- |
| Mac | Um perfil de configuração com um payload de ajustes para `com.getinfinitary.infinitary`, que o macOS guarda em `/Library/Managed Preferences` | Seu serviço de gerenciamento de dispositivos, ou um administrador que instala o perfil |
| Windows | `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Infinitary` e `HKEY_CURRENT_USER\SOFTWARE\Policies\Infinitary` | A Política de Grupo, ou qualquer ferramenta de gerenciamento que importe modelos administrativos ou defina valores do registro |
| Mac | `managed-policy.json` em `/Library/Application Support/Infinitary` | Um administrador |
| Windows | `managed-policy.json` em `C:\ProgramData\Infinitary` | Um administrador |
| Linux | `managed-policy.json` em `/etc/infinitary` | Um administrador |

Ao lado de `managed-policy.json`, todo arquivo `.json` em uma pasta `managed-policy.d` também é lido, então você pode adicionar uma política em partes.

### Em um Mac {#on-a-mac}

Envie `infinitary.mobileconfig` ao seu serviço de gerenciamento de dispositivos como um perfil personalizado e atribua-o aos Macs que você gerencia.
O payload de ajustes do perfil tem o tipo `com.getinfinitary.infinitary`, e suas chaves são as de cima: cada interruptor `<true/>` ou `<false/>`, `allowedApprovalModes` um `<array>` de modos em `<string>`, `autoReview` um `<dict>` cujas chaves são os nomes das listas, cada uma um `<array>` de regras em `<string>`, e `hooks` um `<dict>` cujas chaves são os eventos, cada um um `<array>` de grupos em `<dict>`.
Para testar em um Mac, abra o arquivo e depois aprove-o em Ajustes do Sistema → **Geral** → **Gerenciamento de Dispositivos** com a senha de um administrador.
Um perfil instalado para uma conta vale só para essa conta.

### No Windows {#on-windows}

Copie `Infinitary.admx` para `C:\Windows\PolicyDefinitions` e `Infinitary.adml` para `C:\Windows\PolicyDefinitions\en-US`, ou para o repositório central do seu domínio.
As políticas aparecem então em **Modelos Administrativos** → **Infinitary**, tanto em Configuração do Computador quanto em Configuração do Usuário.
**Habilitado** grava o valor `1`, que desativa a parte dele, e **Desabilitado** grava `0`, que não desativa nada.
**Limit the crew's approval modes** recebe os modos permitidos um por linha, **Automatic review rules** recebe as regras de cada lista uma por linha, e **Run your organization's hooks** recebe os hooks como texto JSON em uma linha, como a explicação dela mostra.
Sem os modelos, defina cada interruptor você mesmo como um `REG_DWORD` de `1` em qualquer uma das duas chaves de política, `allowedApprovalModes` como um `REG_MULTI_SZ` de modos, `autoReview` como uma subchave com um `REG_MULTI_SZ` de regras para cada lista, com o nome da lista, e `hooks` como um `REG_SZ` com o texto JSON dos hooks.

### No Linux, ou como arquivo em qualquer computador {#on-linux-or-as-a-file-on-any-computer}

Coloque `managed-policy.json` na pasta do sistema do computador, como no Linux:

```sh
sudo mkdir -p /etc/infinitary
sudo install -m 644 managed-policy.json /etc/infinitary/managed-policy.json
```

O arquivo é um objeto JSON com as chaves de cima: cada interruptor `true` ou `false`, `allowedApprovalModes` um array de modos, `autoReview` um objeto com as quatro listas, cada uma um array de regras, e `hooks` um objeto de eventos, como os ajustes do Claude Code o escrevem.
Mantenha a pasta e seus arquivos graváveis só por administradores, porque qualquer pessoa que possa excluir um arquivo de política pode suspendê-la.
No Windows, crie `C:\ProgramData\Infinitary` você mesmo e dê aos usuários padrão só acesso de leitura, já que, caso contrário, qualquer conta pode criar essa pasta e ser dona do que estiver nela.

## O valor mais rígido vence {#the-strictest-value-wins}

Quando mais de um lugar define uma chave, o valor mais rígido vence: uma parte fica desativada quando qualquer lugar a desativa.
Um lugar que define uma chave como `false` nunca reativa o que outro lugar desativou, então a única forma de suspender um ajuste é excluí-lo de todos os lugares que o definem.
Para `allowedApprovalModes`, um modo continua permitido só quando todo lugar que define a chave o lista, `autoReview` soma as regras de todos os lugares, e `hooks` soma os hooks de todos os lugares.

Em um Mac, uma chave que um perfil para o computador todo e um perfil para uma conta definem ao mesmo tempo é a única exceção.
O macOS mantém só o valor do computador para essa conta, mesmo que seja menos rígido, e não soma nenhuma lista, então o Infinitary nunca vê o valor da conta.
Coloque o valor mais rígido no perfil do computador; uma chave que só o perfil da conta define continua valendo para essa conta.

Um lugar que contém uma política mas não pode ser lido por inteiro, como um arquivo que não é JSON válido ou um valor do tipo errado, conta como desativando todas as partes e permite só **Perguntar antes**.
Os Ajustes o mostram, para você ver qual lugar corrigir.

## Sirva a política do seu próprio endereço {#serve-the-policy-from-your-own-address}

Em vez de enviar um novo perfil ou arquivo a cada vez, você pode servir a política de um endereço HTTPS seu, assinada com uma chave que só você tem.
Um lugar no computador indica o endereço com três chaves:

| Chave | Contém |
| --- | --- |
| `policyAddress` | O endereço, só `https`, sem nome de usuário nem senha. |
| `policyKeys` | De uma a quatro chaves públicas Ed25519, em base64, que podem assinar a política. |
| `policyRefreshMinutes` | Com que frequência o endereço é lido de novo, de 15 a 1440 minutos; 60 se ficar de fora. |

Cada exemplo as traz: no perfil do Mac, exclua as duas linhas do comentário em volta delas; no Windows, habilite **Read the policy from an address**; com arquivos, adicione `policy-address.json` a `managed-policy.d`.
No Windows, **Desabilitado** ou **Não configurado** não lê nenhum endereço, e todas as outras políticas que você definir continuam valendo.
Troque o endereço e a chave do exemplo pelos seus, já que ninguém tem a metade privada da chave do exemplo e a política dele nunca vale.

### O que o endereço responde {#what-the-address-answers}

O endereço responde um objeto JSON com dois valores em base64: `policy`, os bytes exatos da política, e `signature`, a assinatura Ed25519 desses bytes.
A política é um objeto JSON com `serial`, um número inteiro que nunca diminui, um horário `expires` opcional e qualquer chave de cima:

```json
{ "serial": 1, "expires": "2027-06-30T00:00:00Z", "disableBrowser": true, "disableRemoteAccess": true }
```

Para criar uma chave e assinar uma política com o OpenSSL 3:

```sh
openssl genpkey -algorithm ed25519 -out policy-signing.pem
# The value for policyKeys:
openssl pkey -in policy-signing.pem -pubout -outform DER | base64
# Sign policy.json exactly as served, and write the answer:
openssl pkeyutl -sign -inkey policy-signing.pem -rawin -in policy.json -out policy.sig
printf '{"policy":"%s","signature":"%s"}' "$(base64 < policy.json | tr -d '\n')" "$(base64 < policy.sig | tr -d '\n')" > answer.json
```

Sirva `answer.json` no endereço e mantenha a chave de assinatura fora dos computadores que você gerencia.
Fixe uma segunda chave para trocar por uma nova sem intervalo.

### Como cada computador a lê {#how-each-computer-reads-it}

Cada computador lê o endereço quando o Infinitary inicia, e depois a cada `policyRefreshMinutes`, sem nada na requisição que identifique o computador ou a pessoa.
Ele se conecta diretamente, sem proxy, e não segue redirecionamentos.
Ele só aplica uma cópia quando uma chave fixada verifica a assinatura dela, o serial dela não é menor que o da última aplicada e ela não expirou, e guarda a última cópia boa, que continua valendo enquanto o endereço não puder ser alcançado, até o `expires` dela.
Antes da primeira cópia boa, e quando uma resposta está mal assinada, é mais antiga ou expirou, o endereço conta como ilegível, o que desativa todas as partes.

Para implantar em etapas, dê a cada grupo de computadores um perfil ou arquivo que indique o próprio endereço.

## O que as pessoas veem em um computador gerenciado {#what-people-see-on-a-managed-computer}

Ajustes → **Geral** mostra **Definido pela sua organização**, só em um computador que você gerencia, com uma linha para cada chave que você define e o lugar de onde ela vem.
Nada ali pode ser alterado no app.
Um lugar que não pode ser lido, e chaves ou valores que esta versão não conhece, ganham cada um uma linha própria.
A linha de um lugar que não pode ser lido também diz por quê, como nenhuma resposta em 10 segundos ou uma chave cujo valor é do tipo errado, e desde quando.
Quando um perfil ou uma chave do registro já lido uma vez não responde em 10 segundos, a última leitura dele ainda vale por até 60 segundos, e uma linha diz desde quando ele não responde e até quando essa leitura vale; depois disso, ele conta como um lugar que não pode ser lido.

<img class="picture-dark" src="/pictures/organization-policy-dark.webp" alt="Ajustes, Geral, com Definido pela sua organização entre Redefinir o Infinitary e Compartilhamento: Navegadores das tarefas e Conexões de outros dispositivos mostram Desativado, vindos do perfil de configuração." width="984" height="492" />
<img class="picture-light" src="/pictures/organization-policy-light.webp" alt="Ajustes, Geral, com Definido pela sua organização entre Redefinir o Infinitary e Compartilhamento: Navegadores das tarefas e Conexões de outros dispositivos mostram Desativado, vindos do perfil de configuração." width="984" height="492" />

- Com o navegador da tripulação desativado, uma tarefa não tem a aba **Navegador**, e um tripulante que pede um navegador ouve que sua organização o desativou.
  Os logins em sites guardados de antes continuam listados nos Ajustes, com **Remover** ainda disponível.
- Com o acesso remoto desativado, Ajustes → **Dispositivos** diz que sua organização o desativou e não oferece nenhuma forma de parear.
  Os dispositivos pareados continuam listados e se conectam de novo quando a política é suspensa, sem parear outra vez.
  O iPhone ou iPad da pessoa mostra o computador gerenciado como fora de alcance.
  A primeira abertura oferece só **Este computador** como lugar onde o imediato mora, com a linha da sua organização abaixo (veja [Primeira abertura](/pt-br/first-launch/#on-a-computer-your-organization-manages)).
- Com só alguns tipos de conexão remota permitidos, Ajustes → **Dispositivos** mostra os tipos que sua organização permite e oferece adicionar só esses.
  O interruptor **Pode controlar seu imediato** ou **Pode aceitar trabalho** de um computador pareado aparece desativado quando o tipo dele fica de fora, com sua organização como motivo.
  A primeira abertura oferece só as escolhas que esses tipos deixam abertas: **Este computador** sempre, e **Outro computador** e **Um que já está rodando** só quando `computer-windows` é permitido.
  A linha sobre mudar o imediato depois só aparece quando `work-computers` é permitido.
- Com o Diagnóstico desativado, a linha dele em Ajustes → **Geral** mostra **Desativado**, com o lugar que o define, no lugar do interruptor.
- Com os relatórios de uso desativados, a linha deles em Ajustes → **Inteligência** mostra **Desativado** do mesmo jeito, e oferece só **Remover** para uma conexão já salva.
- Com uma permissão exigida, a linha dela nomeia a regra, e cada permissão em vigor aparece listada com **Encerrar todas as permissões** ao lado.
- Com os modos de aprovação limitados, **Ações da tripulação** em Ajustes → **Geral** mostra todos os modos mas deixa a pessoa escolher só um permitido, e diz em qual modo a tripulação trabalha quando a escolha dela não é permitida.
  **Definido pela sua organização** lista os modos permitidos e quantas regras cada lista de revisão tem.
- Com hooks definidos, **Hooks** em Ajustes → **Geral** lista os hooks da sua organização em **Definido pela sua organização**, só para leitura, cada um com o comando, o limite de tempo, o lugar de onde vem e se roda.
  Com só os hooks da sua organização permitidos, **Hooks** mostra **Desativado** com o lugar que o define, e os hooks próprios da pessoa não podem ser ativados nem mudados.
- Com manuais e painéis adicionados limitados, a linha **De onde vêm manuais e painéis** lista suas entradas, e cada um bloqueado mostra **Bloqueado pela sua organização**, em Ajustes → **Manuais** ou em **Seus painéis** em Ajustes → **Geral**.
- Com os servidores MCP limitados, um servidor que a lista deixa de fora mostra **Bloqueado pela sua organização** em Ajustes → **Integrações**, e uma ferramenta bloqueada aparece marcada do mesmo jeito entre as ações do servidor dela.
  Com `restrictLoopbackMcp` definido, **Servidores MCP neste computador** mostra **Limitado**, e o formulário de MCP diz por que recusa um endereço.
- Com as habilidades ou os recursos próprios da pessoa desativados, **Instruções e habilidades globais**, **Habilidades de plugins do Claude Code** ou **Habilidades do projeto** mostra **Desativado** em **Definido pela sua organização**, e os manuais próprios da pessoa em Ajustes → **Manuais** dizem que sua organização os desativou.

Veja [Ajustes](/pt-br/settings/#general) para o resto de Geral, e [O que sai do seu computador](/pt-br/what-leaves-your-computer/) para o que cada parte envia.

## O que as chaves deixam de fora {#what-the-keys-leave-out}

- O shell de um tripulante ainda pode rodar um comando que abre o navegador padrão da pessoa, como `open` no Mac ou `xdg-open` no Linux.
- As ferramentas de busca e de leitura da web do próprio Claude, e qualquer comando de rede que o shell de um tripulante rode, continuam funcionando com o navegador da tripulação desativado.
- Os links e logins que a pessoa abre continuam abrindo no navegador padrão dela.
- O app do iPhone e do iPad não lê nenhuma política própria: ele mostra um computador com o acesso remoto desativado como fora de alcance, sem mencionar a política.
- Com o acesso remoto desativado, o computador continua alcançando os provedores de IA que você usa e os hosts onde ficam os projetos, e continua verificando se há atualizações.
- Com `disableRepositorySkills` ativado, o `AGENTS.md` ou o `CLAUDE.md` de um projeto ainda chega inteiro a todo tripulante, e o shell de um tripulante ainda pode ler qualquer arquivo do projeto, inclusive o arquivo de uma habilidade.
- `allowedMcpServers` e `deniedMcpTools` limitam só as conexões MCP: GitHub, GitLab, GitHub Enterprise, Bitbucket e o comando Infinitary não são conexões MCP e continuam como estão.
- O shell de um tripulante pode rodar qualquer programa que o modo de aprovação dele permita, incluindo um cliente MCP ou o próprio programa de um servidor, e nenhuma chave de MCP vê isso; `allowedApprovalModes`, `autoReview` e `hooks` limitam o que o shell roda.
- Os tripulantes Claude nunca carregam o `.mcp.json` de um projeto, os conectores do claude.ai da pessoa nem os servidores MCP dos plugins do Claude Code dela, diga a política o que disser.

## Envie uso, erros e um registro de auditoria ao seu coletor {#send-usage-errors-and-an-audit-log-to-your-collector}

O Infinitary envia ao coletor OpenTelemetry da sua organização o que você precisa para usá-lo em muitos computadores: o uso de cada provedor de IA, os erros, um sinal de vida e um registro de auditoria do que a tripulação fez fora dos projetos da pessoa.
Ele não tem ajuste próprio para isso: lê a configuração de relatórios nos ajustes gerenciados do Claude Code, o arquivo que um administrador já usa para coletar os relatórios do próprio Claude Code.
Ele mesmo lê esse arquivo, então um computador onde ninguém usa nem faz login no Claude Code também envia relatórios.
Nada nos ajustes da própria pessoa se sobrepõe a isso, e ela não pode removê-lo no app.

Cada computador lê os próprios ajustes gerenciados e envia os próprios erros, sinal de vida e eventos de auditoria.
O computador onde o imediato mora envia o uso de todas as tarefas, inclusive as que ele executa nos outros computadores da pessoa.
Ajustes → **Geral** mostra o host do seu coletor em **Definido pela sua organização**.

### O arquivo de ajustes gerenciados {#the-managed-settings-file}

Coloque o arquivo onde o Claude Code lê seus ajustes gerenciados em cada sistema:

| Computador | Lugar |
| --- | --- |
| Mac | `/Library/Application Support/ClaudeCode/managed-settings.json` |
| Windows | `C:\Program Files\ClaudeCode\managed-settings.json` |
| Linux | `/etc/claude-code/managed-settings.json` |

O Infinitary lê os mesmos ajustes quando seu serviço de gerenciamento de dispositivos os entrega de outra forma que o Claude Code lê, como um perfil do Mac para `com.anthropic.claudecode` ou o registro do Windows.
Baixe um exemplo para começar:

- [Ajustes gerenciados para Mac ou Linux](/policy/claude-code/managed-settings.json) (`claude-code/managed-settings.json`)
- [Ajustes gerenciados para Windows](/policy/claude-code/windows/managed-settings.json) (`claude-code/windows/managed-settings.json`)

```json
{
  "env": {
    "CLAUDE_CODE_ENABLE_TELEMETRY": "1",
    "OTEL_METRICS_EXPORTER": "otlp",
    "OTEL_LOGS_EXPORTER": "otlp",
    "OTEL_EXPORTER_OTLP_PROTOCOL": "http/protobuf",
    "OTEL_EXPORTER_OTLP_ENDPOINT": "https://otel.example.com:4318",
    "OTEL_LOG_TOOL_DETAILS": "1",
    "OTEL_RESOURCE_ATTRIBUTES": "department=engineering"
  },
  "otelHeadersHelper": "/usr/local/bin/otel-headers"
}
```

| Chave | O que faz |
| --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` ativa os relatórios. |
| `OTEL_METRICS_EXPORTER` | `otlp` envia as contagens de uso e o sinal de vida. |
| `OTEL_LOGS_EXPORTER` | `otlp` envia o registro de cada chamada de IA, os erros e o registro de auditoria. Sem ele, nenhum erro nem evento de auditoria é enviado. |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf`, `http/json` ou `grpc`. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | O endereço do seu coletor. A chave própria de cada sinal, como `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`, também funciona. |
| `OTEL_LOG_TOOL_DETAILS` | `1` acrescenta endereços completos, comandos e entradas de integrações ao registro de auditoria, e mensagens de erro aos erros. Deixe-a de fora para enviar só sites e nomes. |
| `OTEL_RESOURCE_ATTRIBUTES` | Rótulos seus, como uma equipe, em cada registro. |
| `otelHeadersHelper` | Um comando que imprime os cabeçalhos que seu coletor pede, como um token. |

O próprio cliente do Claude Code lê o mesmo arquivo e envia os próprios relatórios, então o trabalho de todos os provedores chega com os mesmos nomes.
Um arquivo de ajustes gerenciados que usa `policyHelper` não faz o Infinitary enviar nada, já que ele nunca sabe o que esse auxiliar decide.

### Mantenha o token do coletor fora do arquivo {#keep-the-collectors-token-out-of-the-file}

O arquivo de ajustes gerenciados precisa poder ser lido por todas as contas que usam o computador, então um token escrito nele, como em `OTEL_EXPORTER_OTLP_HEADERS`, pode ser lido por todas as contas locais.
Use `otelHeadersHelper` no lugar: um comando que imprime um objeto JSON de cabeçalhos, como `{"Authorization": "Bearer …"}`.
O Infinitary o executa como o Claude Code faz, no primeiro envio e de novo a cada 29 minutos, então ele pode entregar um token de curta duração.
Faça o comando obter o token de um lugar que só as contas certas podem ler, como seu serviço de gerenciamento de dispositivos ou o próprio certificado do computador, e não de um arquivo que todas as contas podem ler.
O Claude Code usa os cabeçalhos do comando só com `http/protobuf` e `http/json`, então mantenha o protocolo dos exemplos se usar um.

### O que chega {#what-arrives}

Todo registro traz `infinitary.computer` (`home` para o computador onde o imediato mora, `work` para um que executa as tarefas dele), o nome do computador como `host.name`, a conta em que o Infinitary roda como `user.name` e o e-mail de login da pessoa no Claude Code como `user.email`, quando houver.

- **Uso**: as métricas `claude_code.cost.usage` e `claude_code.token.usage` e um registro de log `claude_code.api_request` para cada chamada de IA, cada um com seu `provider`, como o Claude Code nomeia os seus.
- **Erros**: um registro de log `infinitary.error` para cada passo do imediato ou de um tripulante que falhou, cada tarefa que termina com falha e cada falha grave dos próprios processos do Infinitary, com `error.source`, `error.kind`, a função, o provedor e o modelo.
  Com `OTEL_LOG_TOOL_DETAILS` ativada, ele acrescenta a `message` do erro, com as chaves ocultas e cortada em 1.000 caracteres.
- **Sinal de vida**: a métrica `infinitary.heartbeat` a cada 5 minutos, e `infinitary.report.waiting` ("Perceba um computador que para de enviar relatórios", abaixo).
- **Eventos de auditoria**: os registros de log nomeados abaixo.

### Os eventos de auditoria {#the-audit-events}

Cada evento de auditoria é um registro de log cujo corpo é o nome dele, como os eventos do próprio Claude Code, com `event.name` e `event.timestamp`.
Cada um também traz:

| Campo | Contém |
| --- | --- |
| `infinitary.audit.id` | Um id por evento, o mesmo em todos os coletores a que ele chega, para que uma repetição possa ser descartada. |
| `infinitary.task.id`, `infinitary.task.key` | A tarefa a que ele pertence. |
| `infinitary.role` | `firstmate` ou `crewmate`. |
| `infinitary.harness` | `pi`, `claude` ou `antigravity`. |

Os eventos e os campos próprios deles, e o que `OTEL_LOG_TOOL_DETAILS` acrescenta a cada um:

- `infinitary.browser.page`: cada página que o navegador da tripulação abriu ou recusou.
  Ele traz o site como `url.domain`, `browser.outcome` (`opened` ou `refused`) e, para uma recusa, o motivo como `browser.refusal`.
  O interruptor acrescenta o endereço completo como `url.full`.
- `infinitary.browser.download`: cada download, uma vez no início e outra no fim (`download.phase`).
  Ele traz `url.domain`, `file.size`, `download.outcome` (`completed`, `cancelled`, `interrupted` ou `not-saved`) e, no fim de um que foi concluído, o SHA-256 do arquivo como `file.hash.sha256`.
  O interruptor acrescenta `url.full` e o nome do arquivo como `file.name`.
- `infinitary.integration.call`: cada chamada de integração.
  Ele traz `integration.kind`, `integration.connection`, `integration.action`, `integration.effect` (`reads`, `changes` ou `sends`), `integration.caller`, o sim que a deixou rodar como `integration.approval`, e `integration.outcome` (`ran`, `refused`, `unknown` ou `asked`).
  O interruptor acrescenta a entrada da chamada como `integration.input`, cortada em 2.000 caracteres.
- `claude_code.tool_result` com `tool_name` `Bash`: cada comando de shell que o imediato ou um tripulante pediu, como o Claude Code envia os seus.
  Ele traz `tool_use_id`, `success`, `duration_ms`, `tool_parameters` com o nome do programa como `bash_command`, e o código de saída como `infinitary.shell.exit_code`, quando conhecido.
  O interruptor acrescenta o comando completo e a descrição dele a `tool_parameters` como `full_command` e `description`, o mesmo que `tool_input`, e a pasta relativa ao projeto como `infinitary.shell.folder`; o comando é cortado em 2.000 caracteres.
- `infinitary.shell.job_end`: um comando que continuou rodando em segundo plano, quando ele termina.
  Ele traz `tool_use_id`, `infinitary.shell.job_id`, `infinitary.shell.exit_code`, `success` e `duration_ms`.

Chaves, tokens e senhas que o Infinitary reconhece são ocultados antes de qualquer corte, e o nome de usuário e a senha de um endereço são descartados.
Uma sessão no Claude não envia nenhum `claude_code.tool_result` do Infinitary: o próprio cliente do Claude Code envia um para cada comando dele, pela mesma `OTEL_LOG_TOOL_DETAILS`.

### Encaminhe os eventos de auditoria ao seu SIEM {#forward-audit-events-to-your-siem}

Seu coletor pode enviar os eventos de auditoria ao seu SIEM pelos nomes deles, e todo o resto ao seu backend de observabilidade.
Este [exemplo do OpenTelemetry Collector](/policy/otel-collector.yaml) (`otel-collector.yaml`), para a distribuição contrib do coletor, faz isso:

```yaml
processors:
  filter/audit-events:
    error_mode: ignore
    logs:
      log_record:
        - >-
          not (body == "infinitary.browser.page"
          or body == "infinitary.browser.download"
          or body == "infinitary.integration.call"
          or body == "claude_code.tool_result"
          or body == "infinitary.shell.job_end")

service:
  pipelines:
    logs/siem:
      receivers: [otlp]
      processors: [filter/audit-events, batch]
      exporters: [otlphttp/siem]
```

O filtro mantém só os eventos de auditoria no pipeline do SIEM, enquanto os outros pipelines continuam recebendo todos os registros.
`claude_code.tool_result` também traz as outras ferramentas que o próprio cliente do Claude Code relata; para manter só os comandos de shell, escreva essa linha como `or (body == "claude_code.tool_result" and attributes["tool_name"] == "Bash")`.
Substitua os endereços do exemplo pelos seus e defina `SIEM_TOKEN` onde o coletor roda.

### Perceba um computador que para de enviar relatórios {#notice-a-computer-that-stops-reporting}

Cada computador envia `infinitary.heartbeat` quando o Infinitary inicia e a cada 5 minutos depois disso, com `host.name`, `user.name`, a versão como `infinitary.version`, um resumo da política que ele lê como `infinitary.policy.digest` e as partes que a política desativa como `infinitary.policy.on`.
Crie um alerta para um computador cujo sinal de vida para por mais tempo do que você espera que um computador fique em repouso ou desligado, e para um resumo diferente do resto do grupo dele, que mostra uma política que alguém alterou ou removeu.

Quando seu coletor não pode ser alcançado, o Infinitary guarda no computador o que enviaria por até 7 dias ou 100 MB, envia tudo assim que o coletor responde e depois envia um `infinitary.error` com `error.kind` `report_dropped` contando o que precisou descartar.
`infinitary.report.waiting` conta os lotes à espera, então uma lacuna seguida de uma rajada indica uma interrupção, e não um computador que ficou em silêncio.
Depois de um minuto de envios com falha, Ajustes → **Uso** avisa a pessoa que os relatórios não estão chegando ao seu coletor.

### O que o registro de auditoria deixa de fora {#what-the-audit-log-leaves-out}

- Os processos filhos de um comando, como o que um script inicia: o registro inclui cada comando que o imediato ou um tripulante pediu.
- Qualquer coisa que a pessoa faça enquanto controla o navegador da tripulação, como fazer login em um site.
- Pedidos, respostas e títulos de tarefas. O próprio cliente do Claude Code segue `OTEL_LOG_USER_PROMPTS` como de costume.
- Um computador cujos ajustes gerenciados usam `policyHelper`, e um cujos ajustes gerenciados não enviam logs.
- Um quadro dentro de uma página, e uma navegação para `about:blank`.
- Uma chamada de integração recusada antes de ser verificada, como uma para uma conexão que não existe.
- O término de um comando em segundo plano interrompido quando a tarefa dele termina.
- Usos de Segredos e mesclagens: Segredos mantém o próprio histórico de usos.

## O Infinitary é o próprio harness {#infinitary-is-its-own-harness}

O Infinitary é o harness em que o imediato e a tripulação dele rodam.
Ele roda modelos por meio de outros programas (o Pi dentro do Infinitary e os programas Claude Code e Antigravity que a pessoa instalou), mas não entrega a tripulação à política própria de cada programa.
Você define as regras da tripulação em um só lugar, a política desta página, e as mesmas regras valem seja qual for o modelo ou provedor em que uma tarefa roda.

### Traga uma política do Claude Code ou do Codex {#carry-over-a-claude-code-or-codex-policy}

Cada controle abaixo corresponde à configuração do Claude Code ou do Codex ao lado dele, então uma política existente pode ser escrita de novo aqui.

- **Onde você define as regras**
  - Infinitary: a política desta página, como perfil de configuração do Mac, Política de Grupo do Windows, arquivo de política ou endereço da política.
  - Claude Code: ajustes gerenciados, como `managed-settings.json`, um perfil de gerenciamento de dispositivos, o registro do Windows ou ajustes gerenciados pelo servidor.
  - Codex: `requirements.toml` e configuração gerenciada.
- **Como os lugares se combinam**
  - Infinitary: o valor mais rígido de todos os lugares vence, e um lugar que não pode ser lido conta como o mais rígido.
  - Claude Code: o nível gerenciado fica acima de todos os outros níveis de ajustes.
  - Codex: os requisitos limitam o que a configuração pode escolher.
- **Quais modos de aprovação são permitidos**
  - Infinitary: `allowedApprovalModes`.
  - Claude Code: `permissions.disableBypassPermissionsMode` e `permissions.disableAutoMode`.
  - Codex: `allowed_approval_policies` e `allowed_approvals_reviewers`.
- **Quando a tripulação pergunta a uma pessoa**
  - Infinitary: **Ações da tripulação**, um entre **Acesso total**, **Revisão automática** e **Perguntar antes**, um cartão para tudo que seja sensível ou custoso, e o clique de uma pessoa para cada mesclagem.
  - Claude Code: modos de permissão (`defaultMode`) e regras `ask`.
  - Codex: `approval_policy`.
- **As regras do revisor automático**
  - Infinitary: `autoReview`.
  - Claude Code: `autoMode`, com as mesmas quatro listas.
  - Codex: `guardian_policy_config` da Auto-review.
- **Cada ação que um tripulante faz**
  - Infinitary: uma verificação antes de cada ação em todo modelo, em que leituras e edições dentro da própria cópia do tripulante rodam e o modo de aprovação decide o resto.
  - Claude Code: hooks `PreToolUse` e regras de permissão (`permissions.allow`, `ask` e `deny`).
  - Codex: a política de aprovação e o sandbox.
- **Hooks que verificam cada ação**
  - Infinitary: `hooks`, no formato do Claude Code, e `allowManagedHooksOnly`, em todo modelo.
  - Claude Code: `hooks` e `allowManagedHooksOnly` nos ajustes gerenciados.
  - Codex: nada equivalente.
- **O que a tripulação pode tocar**
  - Infinitary: cada tripulante trabalha na própria cópia do projeto, e o Infinitary não tem sandbox próprio.
  - Claude Code: `sandbox` e regras de permissão.
  - Codex: `allowed_permission_profiles` ou `allowed_sandbox_modes`.
- **Quais ferramentas externas são alcançadas**
  - Infinitary: integrações, com cada ação permitida sempre, para uma tarefa, uma vez, ou perguntada a cada vez.
  - Claude Code: `allowedMcpServers` e `deniedMcpServers`.
  - Codex: `mcp_servers`.
- **O navegador da tripulação e as conexões de outros dispositivos**
  - Infinitary: `disableBrowser` e `disableRemoteAccess`.
  - Claude Code e Codex: nada equivalente.
- **Qual modelo roda**
  - Infinitary: as contas que a pessoa conecta, e os modelos que o Infinitary escolhe entre elas.
  - Claude Code: `model` e `availableModels`.
  - Codex: `model`.
- **Registros de uso para a sua empresa**
  - Infinitary: uma configuração de relatórios do Claude Code nos ajustes gerenciados continua enviando relatórios, e `disableUsageConnection` desativa os relatórios próprios da pessoa.
  - Claude Code: chaves de relatório em `env` e `otelHeadersHelper`.
  - Codex: `otel`.

Os requisitos do Codex não são lidos: um modelo do Codex roda dentro do Infinitary, por meio do Pi, onde a política desta página é a única.
Escreva de novo aqui uma política existente do Codex; até fazer isso, um modelo do Codex segue só a política desta página.

### O que o Claude Code e o Antigravity ainda aplicam {#what-claude-code-and-antigravity-still-enforce}

Dois dos programas pelos quais o Infinitary roda modelos são programas completos com uma política de empresa própria, que eles aplicam dentro de cada sessão, seja o que for que o Infinitary peça.
Um modelo em qualquer um deles responde a duas políticas, a desta página e a do programa; um modelo pelo Pi responde só à desta página.

- O **Claude Code** lê os ajustes gerenciados dele em toda sessão: as regras `deny` e `ask`, os hooks, o sandbox, as listas de servidores MCP, as regras `autoMode` do modo automático e os modos de permissão que ele aceita.
  O Infinitary pede a ele só um modo que esses ajustes permitam: ignorar permissões quando permitido, senão o modo automático, senão o modo de perguntar antes, em que toda ação, exceto uma leitura ou uma edição dentro da própria cópia do tripulante, espera pelo sim da pessoa em um cartão.
  Os ajustes gerenciados pelo servidor podem chegar ao Claude Code só depois que ele inicia: quando desativam a opção de ignorar permissões, o Claude Code de um tripulante passa para o modo que eles permitem e o tripulante continua trabalhando.
  Uma ação que o Claude Code retém para uma pessoa só roda depois do sim da pessoa em um cartão.
  Quando sua política do Claude Code força o modo automático, o próprio revisor do Claude decide cada ação, com suas regras `autoReview` passadas a ele como a configuração `autoMode` dele, e o revisor do Infinitary não é consultado também, então duas revisões nunca se somam.
  Ajustes → **Geral** mostra uma política do Claude Code que desativa a opção de ignorar permissões, e diz em qual modo os tripulantes do Claude trabalham.
  Quando o sandbox dele não deixa nenhum comando sair (`allowUnsandboxedCommands` como `false`), os comandos de um tripulante não chegam ao Infinitary, então um tripulante do Claude roda os comandos próprios do Infinitary pela ferramenta `mcp__infinitary__app_command` do Infinitary, e todo outro comando continua no sandbox.
  O Infinitary executa esses comandos no próprio processo, fora do sandbox, como faz para cada tripulante, então as regras de rede e de arquivos do sandbox não os limitam: o navegador da tripulação abre páginas dentro dos [próprios limites dele](#limit-what-the-crews-browser-opens), as integrações chegam aos serviços delas, e o Infinitary lê os arquivos que um comando nomeia, como o corpo de um cartão.
  Ali o Infinitary recusa cada comando que o faria iniciar um programa fora do sandbox.
  Um hook vê essas chamadas pelo nome dessa ferramenta, e o Infinitary verifica cada uma como verifica uma ação em qualquer outro modelo, já que o revisor do Claude deixa as ferramentas próprias do Infinitary com o Infinitary.
  Quando sua política também aceita só as próprias regras de permissão (`allowManagedPermissionRulesOnly`), o revisor do Claude decide essas chamadas também, e o revisor do Infinitary não é consultado.
- O **Antigravity** roda o próprio loop de agente sob a conta Google da pessoa e os termos do Google.
  Ele pergunta ao Infinitary antes de cada ação, e o Infinitary responde a cada uma pela mesma verificação de todos os outros modelos, com o próprio revisor em **Revisão automática**.
  Uma ação que o Antigravity recusa por conta própria continua recusada.

O Infinitary nunca afrouxa a política de nenhum dos dois programas: ele não passa nenhuma configuração que a enfraqueça, e nunca roda uma ação recusada de outro jeito.
