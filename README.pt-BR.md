<h1 align="center">Infinitary</h1>

<p align="center">
  <a href="https://github.com/infinitary-labs/infinitary-apps/releases/latest"
    ><img
      alt="Versão"
      src="https://img.shields.io/github/v/release/infinitary-labs/infinitary-apps?style=flat-square&label=release"
  /></a>
  <a href="https://getinfinitary.com/downloads/"
    ><img
      alt="Plataforma"
      src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue?style=flat-square"
  /></a>
  <a href="https://x.com/getinfinitary"
    ><img
      alt="X"
      src="https://img.shields.io/badge/X-@getinfinitary-black?style=flat-square"
  /></a>
  <a href="https://discord.gg/Wsy2NpnZDu"
    ><img
      alt="Discord"
      src="https://img.shields.io/discord/1439901831038763092?style=flat-square&label=discord"
  /></a>
</p>

<h3 align="center">Seu próprio estúdio de IA.</h3>

[English](README.md) · [العربية](README.ar.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md) · [Tiếng Việt](README.vi.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-Hant.md)

Execute agentes em altíssima velocidade. O ambiente definitivo para quem tem grandes ambições.

<table>
  <tr>
    <td>
      <a href="https://youtu.be/qAfbI1Y8hzk">Assista à sessão de programação no YouTube</a><br />
Duas horas de trabalho real com o Infinitary.
    </td>
    <td>
      <a href="https://youtu.be/qAfbI1Y8hzk"><img src="https://i.ytimg.com/vi/qAfbI1Y8hzk/maxresdefault.jpg" alt="Assista à sessão de programação no YouTube" width="240" /></a>
    </td>
  </tr>
</table>

O Infinitary é um aplicativo de desktop gratuito e de código aberto para macOS, Linux e Windows. Diga a um único imediato o que você quer, digitando ou mantendo uma tecla pressionada enquanto fala. Ele planeja o trabalho e passa cada tarefa a um tripulante, um agente de IA que faz só aquela tarefa na própria cópia de trabalho. O trabalho volta em cartões: uma decisão a tomar ou um resultado para ver.

Funciona com a IA que você já paga: Claude, Codex (ChatGPT), Grok, Copilot, Kimi Code, OpenRouter, Amazon Bedrock ou uma API personalizada.

**[Baixar para macOS](https://getinfinitary.com/downloads/#macos)** · **[Linux](https://getinfinitary.com/downloads/#linux)** · **[Windows (experimental)](https://getinfinitary.com/downloads/#windows)** · **[iPhone e iPad](https://apps.apple.com/app/infinitary/id6838484382)**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="resources/readme/studio-dark.webp" />
    <img src="resources/readme/studio-light.webp" alt="A janela inteira do Infinitary mostra um cartão de mesclagem com uma comparação de antes e depois e duas outras tarefas em andamento" width="800" />
  </picture>
</p>

## Sem sessões para vigiar.

**Um único imediato coordena todo o seu trabalho.** Do criador do [firstmate](https://github.com/kunchenguid/firstmate), o Infinitary deixa você conversar só com um imediato. Ele planeja o pedido, distribui as tarefas para uma equipe de tripulantes e acompanha o trabalho. Vários tripulantes trabalham ao mesmo tempo, cada um na própria tarefa.

## Sem paredes de texto.

**As decisões voltam em um conjunto de cartões.** Nada para vigiar. Quando volta, você encontra o trabalho pronto ou um cartão que mostra exatamente o que precisa decidir. O cartão reúne o que mudou e as evidências: imagens, gravações e resultados de testes.

## Sem diffs para revisar.

**A tripulação apresenta riscos, evidências e arquitetura.** O Infinitary orienta seus modelos de linguagem a escrever bom código desde o início, com um ambiente de engenharia rigoroso. Um tripulante executa os testes e as verificações do seu projeto. A mudança pode passar por uma revisão independente, e o funcionamento é demonstrado antes de chegar a você. Por padrão, a tripulação pede sua aprovação antes de mesclar. Você decide quanta autonomia ela tem.

## Sem dependência de fornecedor.

**Seus computadores. Suas assinaturas de IA.** Os modelos de IA rodam no provedor, com as assinaturas, chaves ou endpoints personalizados que você já tem. Seu trabalho sai do seu computador direto para lá. Entre com Claude, Codex (ChatGPT), Grok, Copilot, Kimi Code, OpenRouter, Amazon Bedrock ou uma API personalizada. Adicione seus outros Macs, computadores Linux e PCs com Windows uma vez; eles se conectam pela sua própria rede privada.

## E mais

- **Seleção inteligente de modelos.** Aproveite todo o potencial dos seus modelos de IA. O Infinitary escolhe o modelo certo para cada tarefa.
- **Pensamento subconsciente.** Modelos do Sistema 1, como o Jev, tomam as decisões rápidas enquanto seus modelos maiores resolvem os problemas difíceis.
- **Automatize trabalhos repetitivos.** Passe as tarefas de rotina ao seu imediato e veja o trabalho acontecer. Ele segue os horários que você define, responde a perguntas de pesquisa em um cartão e opera uma página da web enquanto você observa.
- **Deixe do seu jeito.** Peça ao seu imediato [widgets personalizados](https://docs.getinfinitary.com/panels/) para que o Infinitary faça exatamente o que você precisa. Diga como prefere trabalhar e ele vai se lembrar disso em todas as tarefas seguintes.

Veja cada recurso em ação em [getinfinitary.com](https://getinfinitary.com).

## Instalação

Baixe o Infinitary na página de downloads:

- **[Baixar para macOS](https://getinfinitary.com/downloads/#macos)**
- **[Baixar para Linux](https://getinfinitary.com/downloads/#linux)**
- **[Baixar para Windows (experimental)](https://getinfinitary.com/downloads/#windows)**

O instalador do Windows ainda não está assinado com um certificado que a Microsoft verifica. Por isso, o Windows mostra dois avisos antes da instalação. A página de downloads diz o que escolher em cada aviso.

Se preferir não fazer o download direto no Mac, o Homebrew é uma alternativa. Uma cópia instalada pelo Homebrew é atualizada pelo próprio Homebrew, não dentro do aplicativo.

```sh
brew install --cask infinitary-labs/tap/infinitary
```

Do que você precisa:

- Um Mac com chip da Apple ou Intel, um computador Linux com chip x64 ou ARM64, ou um PC com Windows 11 e chip x64 (experimental).
- Pelo menos uma assinatura de IA ou chave de API. Para usar o Claude, instale primeiro o Claude Code; o Infinitary usa a sua cópia.
- De preferência, um computador que fique ligado. O imediato trabalha enquanto esse computador está ativo, e seus outros dispositivos o acessam por ele.

O Infinitary para iPhone e iPad está na [App Store](https://apps.apple.com/app/infinitary/id6838484382).

## O que sai do seu computador

Seu trabalho vai para o provedor de modelos que você escolheu e, se o projeto estiver lá, para o GitHub ou GitLab. Nada do que você escreve chega até nós. Uma versão instalada envia eventos de uso anônimos, como a abertura do aplicativo ou o avanço da configuração inicial, com um ID aleatório de instalação. Ela avisa na primeira execução. Para desativar o envio, vá a Ajustes → Geral → Compartilhamento. Independentemente dessa opção, a primeira verificação de atualização de cada dia e de cada mês de uma versão instalada também informa que é a primeira, sem ID, para podermos contar os computadores que usam o Infinitary. Uma versão que você compilar a partir deste código não envia nada. A [política de privacidade](https://getinfinitary.com/privacy/) e a página [O que sai do seu computador](https://docs.getinfinitary.com/what-leaves-your-computer/) trazem mais detalhes.

## Documentação e comunidade

- [Documentação](https://docs.getinfinitary.com/): como funciona uma tarefa, cartões, projetos, automação e painéis.
- [Discord](https://discord.gg/Wsy2NpnZDu): perguntas e o que a comunidade cria.
- [X](https://x.com/getinfinitary): notícias e novas versões.
- [Versões](https://github.com/infinitary-labs/infinitary-apps/releases): o que mudou em cada versão.
- [Registro de painéis e manuais](https://github.com/infinitary-labs/infinitary-apps/tree/registry): painéis e manuais compartilhados e como listar os seus.

## Compilar do código-fonte

```sh
git clone https://github.com/infinitary-labs/infinitary-apps.git
cd infinitary-apps
pnpm install
pnpm dev
```

Executar a partir do código-fonte abre [seus dados salvos](docs/saved-data-compatibility.md#a-run-from-source), como o aplicativo instalado. Feche primeiro o aplicativo instalado. Para usar dados descartáveis, aponte `INFINITARY_USER_DATA_DIR` para uma pasta vazia. As páginas em [`docs/`](docs/README.md) explicam as [atualizações a partir do código-fonte](docs/alpha.md#updates-from-source) e a [assinatura local de código](docs/local-code-signing.md).

## Como contribuir

Pull requests são bem-vindos. [CONTRIBUTING.md](CONTRIBUTING.md) explica o contrato de licença de contribuidores, como as alterações são verificadas e como relatar problemas de segurança.

## Licença

A Infinitary Labs, Inc. licencia seu próprio código e documentação sob a [licença MIT](LICENSE). [NOTICE](NOTICE) identifica os componentes com licenças separadas e dá os créditos.

## Histórico de estrelas

<a href="https://www.star-history.com/?repos=infinitary-labs%2Finfinitary-apps&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=infinitary-labs/infinitary-apps&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=infinitary-labs/infinitary-apps&type=date&legend=top-left" />
   <img alt="Gráfico do histórico de estrelas" src="https://api.star-history.com/chart?repos=infinitary-labs/infinitary-apps&type=date&legend=top-left" />
 </picture>
</a>
