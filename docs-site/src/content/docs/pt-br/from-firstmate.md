---
title: Migrar do kunchenguid/firstmate
description: Traga seus projetos, tarefas na fila, preferências permanentes e arquivos de segredos de uma pasta do kunchenguid/firstmate para o Infinitary sem alterar essa pasta.
---

Se você vem gerenciando projetos com [kunchenguid/firstmate](https://github.com/kunchenguid/firstmate) no terminal, o Infinitary pode migrar sua configuração em duas escolhas.
Sua pasta do `kunchenguid/firstmate` nunca é alterada, então continua funcionando durante a migração e depois que você termina.

## Como funciona uma migração {#how-a-move-works}

1. Pressione **Trazer meus projetos** abaixo dos pontos de partida da primeira abertura, pressione **Migrar uma configuração do kunchenguid/firstmate** em Configurações → **Projetos** (ou execute o comando de mesmo nome), ou peça diretamente ao seu imediato informando o caminho da sua pasta do `kunchenguid/firstmate`.
   No computador do seu imediato, os botões e o comando abrem o seletor de pastas e preparam o pedido com o caminho dessa pasta na caixa de mensagem sem enviar.
2. Um tripulante lê essa pasta e quaisquer ambientes locais de segundos imediatos sem alterar nenhum arquivo, e relata os projetos encontrados.
3. Seu imediato propõe esses projetos no cartão de configuração de projetos do Infinitary.
   Escolha o que adicionar e ajuste as configurações de cada projeto antes de confirmar.
4. Depois que os projetos forem adicionados, o tripulante mostra um único cartão para o restante: tarefas na fila por projeto, preferências permanentes reescritas como diretrizes, arquivos de segredos pelo caminho e qualquer trabalho em andamento.
5. Escolha **Bring these over** para registrar as tarefas mantidas, salvar as diretrizes mantidas e iniciar uma tarefa de transferência de segredos para cada arquivo mantido.

Se você não informar uma pasta, seu imediato pede o caminho em uma linha e nunca vasculha seu disco.

## O que vem junto {#what-comes-over}

- **Projetos**: cada projeto registrado com um clone local vira um projeto em Configurações → **Projetos**, com sugestões de entrega, mesclagem e rigor baseadas na postura dele no `kunchenguid/firstmate`.
  Um clone limpo com remoto chega como um clone novo na sua pasta de projetos; um projeto sem remoto ou com alterações somente locais é vinculado onde está, com uma nota informando isso.
- **Tarefas na fila**: itens na fila viram tarefas planejadas mantendo dependências e notas, e itens retidos aguardando sua decisão viram tarefas de plano que perguntam a você em um cartão.
- **Preferências permanentes**: preferências de `data/captain.md` e escopos de segundos imediatos são oferecidos um a um para você escolher o que vira diretriz permanente.
  Uma preferência que permita aos agentes agir sem perguntar nunca vem pré-selecionada.
- **Arquivos de segredos**: arquivos `.env` são oferecidos apenas pelo caminho e nunca são abertos durante a migração.
  Cada arquivo marcado inicia uma tarefa própria por [Segredos](/pt-br/secrets/), onde você escolhe quais chaves manter sem que nenhum agente veja um valor.

## O que fica para trás {#what-stays-behind}

- **Trabalho em andamento**: tarefas ativas no `kunchenguid/firstmate` ficam lá por padrão para que dois sistemas nunca trabalhem na mesma branch ou pull request ao mesmo tempo.
  Quando uma branch já está enviada sem nada faltando, você também pode parar esse agente por conta própria e deixar o Infinitary assumir.
- **Histórico e relatórios**: tarefas concluídas, arquivos antigos e relatórios passados permanecem na sua pasta do `kunchenguid/firstmate`.
- **Estrutura sem equivalente**: observadores, backends de sessão, pools de worktrees e modos ausente são substituídos pela supervisão própria, cópias de trabalho e aplicativo complementar do Infinitary.
- **Ambientes em outros computadores**: ambientes remotos acessados por SSH são citados sem serem lidos; adicione esse computador em [Seus outros computadores](/pt-br/your-other-computers/) para migrá-lo também.

Encerrar o `kunchenguid/firstmate` ou apagar a pasta dele é sempre um passo seu depois que o trabalho em andamento terminar.

## Desativar o guia {#turning-the-runbook-off}

O guia **Migrar do kunchenguid/firstmate** começa ativado em Configurações → **Guias**.
Desative-o lá se você não pretende migrar do `kunchenguid/firstmate`; veja [Guias](/pt-br/runbooks/).
