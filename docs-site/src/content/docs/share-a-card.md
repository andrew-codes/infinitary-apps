---
title: Share a card as a link
description: Send a card to anyone as a web page they can read, vote on and leave notes on, see what they said in Infinitary, and end the link when you are done.
---

You can share a card as a link.
Whoever has the link sees the card on a web page, drawn as Infinitary draws it, on a computer or a phone.
They can vote on its options and buttons and leave notes on its words and pictures, live with everyone else who has the link, and you see what they said on the card in Infinitary.
There are no accounts and no permissions: the link is the access.

## Share a card

Open the card's **⋯** menu, in its top corner, and choose **Share…**, just after **Find in this card**.
Or press ⇧⌘S (Ctrl+Shift+S on Linux and Windows) to share the card you see.
On an iPhone, iPad or Android phone, **Share…** is in the card's **⋯** menu in its top bar.
The Share panel opens.
Nothing leaves your computer until you press **Create link**.

The panel shows the page people will see, and what you can change before it leaves:

- **Words to hide**: select words in the page and press **Hide selected words**, or type them. They are hidden everywhere they appear.
- **Private details found**: file paths, your computers' names, email addresses and network addresses are hidden until you show them. So is a value after a name such as `API_KEY=`, `token:` or `--password`, listed as **Possible password or key**, since it may be ordinary text. Keys and tokens in a format Infinitary knows are never shown.
- **Pictures**: text inside a picture is not found, so leave out a picture that shows something private. Pictures lose their hidden metadata, such as where they were taken.
- **Your name on the page**: optional. Nobody checks it.
- **Link lasts**: how many days the link stays open.

Some things never leave: the card's thread, its earlier versions, the task, project and model, and your answer.
Attached files stay on your computer, and the page names them only; a recording or sound shows as its still picture.
A card that runs scripts of its own shows only a warning page on the web, and the panel says so before you create the link.

Cards that sign in, pay, open a secret or ask for your consent cannot be shared, and neither can cards Infinitary raises itself.

## Preview in posts and chats

When you post a link, apps show a picture and a title with it.
The Share panel shows exactly what they will show: your name, whether the card wants input or is one to read, how many choices it holds, and until when it is open, never a word of the card.
Anyone who sees the link sees them, apps may keep them after the link ends, and our share service can read them while it answers a request for the link.

Turn **Preview in posts and chats** off to show the same picture as every other link; the next link starts with your last choice.
A card that runs scripts always shows that picture.
To add a preview to a link you already made, press **Update link**, then copy the link again, since its address changed.
The panel offers this only while our share service takes previews.

## After you share

Press **Copy link** and send the link however you like.
On a phone, **Create link** opens the phone's own share sheet.

- **Update link** sends the card's present version, when it changed after you shared it. The page says it was updated.
- **End link** deletes the card, its votes and its notes from the web.
- **Show what I decide**: when you answer the card, voting closes and the page says only that you decided. Turn this on to show what you chose too. Once shown, it stays shown.

Settings → **General** lists every open link under **Card links**, below **Sharing**, where you can copy or end each one.
**Reset Infinitary** ends every open link first, and **Purge task data** ends the links of the cards it removes.

## What people with the link can do

A person sees how a question's votes split once they voted on it; before that, only how many voted.
The card's buttons become **What would you do?** under the card, where each is a vote, never an action.
A note points at selected words, a part of the card or a place on a picture, and others can reply to it.
Before a browser's first vote or note, a check confirms a person is there.
A name is optional, and the page always shows it as not checked.

Anyone with the link can report it, and reports from three networks pause the page.

## What came in from the link

A shared card shows how many votes and notes its link has, just before its **⋯** menu.
Press it to open **From the link**: every vote with the names of its voters, and every note with its place on the card and its replies.
**Use in my reply** quotes a note into your reply, and **Remove** deletes a note and its replies from the page and from Infinitary.
New votes and notes change the counts and send you no notification.
What people write reaches only your windows and phones, never your first mate or crew.

## Free links

Sharing is free for now, within limits: up to 10 open links, each lasting up to 30 days.
In your first week of sharing, the limit is 3 links of up to 7 days; the Share panel says when it grows.

## Sealed so we cannot read it

The card is sealed on your computer with a key that is part of the link, after the `#`.
Browsers never send that part, so the share service keeps only what it cannot open.
The first time a browser opens a link, its page says so, and the share service counts one viewer, with no address and nothing that names the link or the browser.
The picture and title in **Preview in posts and chats** are the one part it can read, only while it answers a request for the link.
See [What leaves your computer](/what-leaves-your-computer/#a-card-you-share-as-a-link).

An organization can turn sharing off with `disableCardSharing`; see [Manage Infinitary in your organization](/manage-in-your-organization/).
