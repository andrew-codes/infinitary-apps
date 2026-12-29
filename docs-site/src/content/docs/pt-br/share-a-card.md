---
title: Compartilhar um cartão como link
description: Envie um cartão a qualquer pessoa como uma página web que ela pode ler, votar e comentar com notas, veja no Infinitary o que disseram e encerre o link quando terminar.
---

Você pode compartilhar um cartão como link.
Quem tem o link vê o cartão numa página web, desenhado como o Infinitary o desenha, num computador ou num celular.
As pessoas podem votar nas opções e nos botões dele e deixar notas nas palavras e imagens, ao vivo com todos os outros que têm o link, e você vê o que disseram no cartão, no Infinitary.
Não há contas nem permissões: o link é o acesso.

## Compartilhar um cartão {#share-a-card}

Abra o menu **⋯** do cartão, no canto superior dele, e escolha **Compartilhar…**, logo depois de **Buscar neste cartão**.
Ou pressione ⇧⌘S (Ctrl+Shift+S no Linux e no Windows) para compartilhar o cartão que você vê.
Num iPhone, iPad ou celular Android, **Compartilhar…** fica no menu **⋯** do cartão, na barra superior dele.
O painel de compartilhamento se abre.
Nada sai do seu computador até você pressionar **Criar link**.

O painel mostra a página que as pessoas vão ver, e o que você pode mudar antes que ela saia:

- **Palavras a ocultar**: selecione palavras na página e pressione **Ocultar palavras selecionadas**, ou digite-as. Elas ficam ocultas em todo lugar onde aparecem.
- **Dados privados encontrados**: caminhos de arquivo, os nomes dos seus computadores, endereços de e-mail e endereços de rede ficam ocultos até você mostrá-los. O mesmo vale para um valor depois de um nome como `API_KEY=`, `token:` ou `--password`, listado como **Possível senha ou chave**, já que pode ser texto comum. Chaves e tokens em um formato que o Infinitary conhece nunca são mostrados.
- **Imagens**: o texto dentro de uma imagem não é encontrado, então deixe de fora uma imagem que mostre algo privado. As imagens perdem os metadados ocultos, como o lugar onde foram tiradas.
- **Seu nome na página**: opcional. Ninguém o verifica.
- **Duração do link**: por quantos dias o link fica aberto.

Algumas coisas nunca saem: a conversa do cartão, as versões anteriores dele, a tarefa, o projeto e o modelo, e a sua resposta.
Os arquivos anexados ficam no seu computador, e a página só cita os nomes deles; uma gravação ou um som aparece como a sua imagem parada.
Um cartão que roda scripts próprios mostra só uma página de aviso na web, e o painel avisa isso antes de você criar o link.

Cartões que fazem login, pagam, abrem um segredo ou pedem o seu consentimento não podem ser compartilhados, nem os cartões que o próprio Infinitary levanta.

## Prévia em posts e chats {#preview-in-posts-and-chats}

Quando você publica um link, os apps mostram com ele uma imagem e um título.
O painel de compartilhamento mostra exatamente o que eles vão mostrar: o seu nome, se o cartão pede opinião ou é para ler, quantas opções ele tem e até quando está aberto, nunca uma palavra do cartão.
Quem vê o link vê os dois, os apps podem guardá-los depois que o link terminar, e o nosso serviço de compartilhamento pode lê-los enquanto responde a um pedido do link.

Desative **Prévia em posts e chats** para mostrar a mesma imagem que qualquer outro link; o próximo link começa com a sua última escolha.
Um cartão que executa scripts sempre mostra essa imagem.
Para adicionar uma prévia a um link que você já criou, pressione **Atualizar link** e copie o link de novo, porque o endereço dele mudou.
O painel só oferece isso enquanto o nosso serviço de compartilhamento aceita prévias.

## Depois de compartilhar {#after-you-share}

Pressione **Copiar link** e envie o link como quiser.
Num celular, **Criar link** abre o menu de compartilhamento do próprio celular.

- **Atualizar link** envia a versão atual do cartão, quando ele mudou depois que você o compartilhou. A página diz que foi atualizada.
- **Encerrar link** apaga da web o cartão, os votos e as notas dele.
- **Mostrar o que eu decidir**: quando você responde ao cartão, a votação se encerra e a página diz só que você decidiu. Ative isto para mostrar também o que você escolheu. Depois de mostrado, continua mostrado.

Ajustes → **Geral** lista cada link aberto em **Links de cartões**, abaixo de **Compartilhamento**, onde você pode copiar ou encerrar cada um.
**Redefinir o Infinitary** encerra antes todos os links abertos, e **Excluir dados das tarefas** encerra os links dos cartões que remove.

## O que quem tem o link pode fazer {#what-people-with-the-link-can-do}

Uma pessoa vê como se dividiram os votos de uma pergunta depois de votar nela; antes disso, só quantos votaram.
Os botões do cartão viram **O que você faria?** abaixo do cartão, onde cada um é um voto, nunca uma ação.
Uma nota aponta para palavras selecionadas, uma parte do cartão ou um ponto de uma imagem, e outras pessoas podem respondê-la.
Antes do primeiro voto ou da primeira nota de um navegador, uma verificação confirma que há uma pessoa ali.
O nome é opcional, e a página sempre o mostra como não verificado.

Qualquer pessoa com o link pode denunciá-lo, e denúncias vindas de três redes pausam a página.

## O que chegou pelo link {#what-came-in-from-the-link}

Um cartão compartilhado mostra quantos votos e notas o link dele tem, logo antes do menu **⋯** dele.
Pressione para abrir **Pelo link**: cada voto com os nomes de quem votou, e cada nota com o lugar dela no cartão e as respostas.
**Usar na minha resposta** cita uma nota na sua resposta, e **Remover** apaga uma nota e as respostas dela da página e do Infinitary.
Votos e notas novos mudam as contagens e não enviam nenhuma notificação.
O que as pessoas escrevem chega só às suas janelas e celulares, nunca ao seu imediato nem à tripulação.

## Links gratuitos {#free-links}

Compartilhar é gratuito por enquanto, dentro de limites: até 10 links abertos, cada um durando até 30 dias.
Na sua primeira semana compartilhando, o limite é de 3 links de até 7 dias; o painel de compartilhamento avisa quando ele aumenta.

## Lacrado para que não possamos lê-lo {#sealed-so-we-cannot-read-it}

O cartão é lacrado no seu computador com uma chave que faz parte do link, depois do `#`.
Os navegadores nunca enviam essa parte, então o serviço de compartilhamento guarda só o que não consegue abrir.
Na primeira vez que um navegador abre um link, a página avisa, e o serviço de compartilhamento conta um leitor, sem endereço e sem nada que identifique o link ou o navegador.
A imagem e o título em **Prévia em posts e chats** são a única parte que ele consegue ler, e só enquanto responde a um pedido do link.
Veja [O que sai do seu computador](/pt-br/what-leaves-your-computer/#a-card-you-share-as-a-link).

Uma organização pode desligar o compartilhamento com `disableCardSharing`; veja [Gerenciar o Infinitary na sua organização](/pt-br/manage-in-your-organization/).
