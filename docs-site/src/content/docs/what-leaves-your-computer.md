---
title: What leaves your computer
description: What Infinitary sends, where it goes, and the one switch that sends anything to us.
---

Infinitary runs on your computer, through the subscriptions you already have.
It needs no account with us, and your work does not pass through us.
This page lists what the app sends, and where.

## Your work goes to the provider you chose

Your first mate and your crew think through the AI subscriptions you signed in to.
Your messages, and what a crewmate reads of your project to do its task, go to that provider through your subscription.
With Claude, Infinitary uses the Claude Code you installed, signed in to your own account.
With a custom provider, it goes to the address you entered.
With Amazon Bedrock sent through your organization's address, it goes to that address instead of AWS.

Your sign-ins stay on your computer.

## Web searches your crew makes

When a crewmate searches the web, the words it searches for leave, to a source you allow under **Web search** in Settings → **Intelligence**, and with them your API key when that source is a service you added.
A search with Codex or Claude goes to OpenAI or Anthropic through your plan.
A search with **Exa Free** goes to Exa, with no account and nothing of yours but the words; Exa may keep them.
A search with a service you added, **Brave Search** or **Exa**, goes to that service with the API key you gave it, and is billed to that key.
Turn a source off and no search goes to it.
See [Web search](/subscriptions-and-quota/#web-search).

## Pictures your crew makes

When a crewmate makes a picture, its prompt and the reference pictures it names leave, to OpenAI through your Codex plan or to xAI through your Grok subscription, and the picture comes back.
Nothing else from your project goes with them.
Turn **Image generation** off in Settings → **Intelligence** and nothing goes.
See [Image generation](/subscriptions-and-quota/#image-generation).

## Videos your crew makes

When a crewmate makes a video, its prompt and the starting picture it names, if any, leave to xAI through your Grok subscription, and the video comes back.
Nothing else from your project goes with them.
Turn **Video generation** off in Settings → **Intelligence** and nothing goes.
See [Video generation](/subscriptions-and-quota/#video-generation).

## Your projects go where they live

A crewmate works in a working copy of your project on your computer.
When a task is offered as a pull request, its branch is pushed to where your project lives, such as GitHub, GitLab or Bitbucket, and the pull request is opened there.
A project kept only on the computer where your first mate lives stays there.

When a crewmate prepares a working copy or does its task, it may fetch what your project needs, the way you would by hand.

## Your other computers and your phone

The computers and phones you add talk to the computer where your first mate lives.
Settings → **Devices** says how they find it.
**Over the internet** reads "Never. Infinitary does not open this computer to the internet."

When you turn on notifications in a browser you paired, your computer sends each new card's title and first words to that browser's own push service, run by Google, Mozilla, Microsoft or Apple.
They are end-to-end encrypted, so only that browser can read them: the service can tell one arrived, but never what it says.

A sign-in you type for another computer goes to that computer once.
The computer where your first mate lives keeps no copy.
See [Your other computers](/your-other-computers/).

## A card you share as a link

When you press **Create link** or **Update link** in a card's Share panel, that card leaves for our share service, sealed on your computer with a key that is part of the link, so we cannot read it.
It carries only what the panel showed you: what you hid stays hidden, and the thread, the task and attached files stay on your computer.
Votes and notes on the page are sealed the same way, and your computer reads them back to show them on the card.
The picture and title the panel shows under **Preview in posts and chats** are the exception: anyone who sees the link sees them, and our share service can read them while it answers a request for the link.
**End link** deletes it all.
See [Share a card as a link](/share-a-card/).

A card's **⋯** menu can also ask our share service whether it takes card links, carrying nothing of the card.
It never asks while an administrator's `disableCardSharing` policy is on; see [Manage Infinitary in your organization](/manage-in-your-organization/).

## Integrations you connect

An integration you connect in Settings → **Integrations**, such as Google, is reached with its own sign-in, which stays on the computer you signed in on.
Your first mate and your crew read it only once you connect it.
See [Integrations](/integrations/).

## Decision models you turn on

Settings → **Intelligence** → **Decisions** can let a model you turn on yourself answer Infinitary's decision questions, such as Jev from TypeSafe or Gemini Decision 1 from Google.
Each is off until you paste your own key and accept its approval screen.
A question can include task details, your replies, nearby conversation and code.
It goes from your computer to the maker's service with your key: Jev to TypeSafe, and Gemini Decision 1 to Google's Gemini API at `generativelanguage.googleapis.com`.
The key stays on your computer in [Secrets](/secrets/), and neither your first mate nor your crew gets it.
Infinitary sends it only to that model's service, with each question, without asking you: turning the model on with your key was your consent.
On a Google AI Studio free-tier key, Google may use what is sent to improve its products, and people may read it.
Google's terms for a billed key differ.
If the model cannot answer, your own models answer instead.
Turn it off, or remove it, in the same place.

## Your company's usage reporting

If your Claude Code settings file or your shell sets up usage reporting for your company, as Claude Code's guide describes, Infinitary sends the usage of all work done here to the same place.
Claude's work goes as the records Claude Code itself would send there.
Every other model's work goes under the same names, with its model, provider, reasoning level, tokens, estimated cost, whether your first mate or a crewmate did it, the kind of work, the `session.id` and `prompt.id` that group a turn's requests and your Claude Code sign-in's email, never your words, task titles or project names.
A custom API's model goes under the **Provider name** in its **Name and price**, or else `anthropic` or `openai`, from the API protocol it speaks.
Settings → **Usage** names where it goes.
If that place keeps turning your crew's usage away, or cannot be reached, that line says so instead.
A setup your company's administrator manages for the whole computer reaches Claude Code directly, as it always did, and Infinitary sends every other model's work there too, the same way.
This holds whichever way the setup sends its usage: over HTTP, as JSON or protobuf, or over gRPC.
Infinitary also sends that setup each failed step of your first mate's and your crew's work, each task that ends failed and each time part of the app stops unexpectedly, with the task, the model, the kind of failure, and the computer's name and account.
The error's own words go only when that setup sends tool details, with keys hidden.
It also sends that setup each page your crew's browser opens or is refused, each file it downloads with its size and SHA-256 hash, and each integration call with what allowed it, never while you hold the browser yourself.
A page's whole address, a downloaded file's name and a call's details go only when that setup sends tool details, with keys hidden; otherwise only the site and names go.
It also sends each shell command your first mate or crew asks for, with how it ended, as Claude Code sends its own; the whole command and the folder it ran in go only when that setup sends tool details, with keys hidden, and otherwise only the program's name.
Every few minutes it also sends that the app is running, with the computer's name and account, its version and what your organization's policy turns off.
If that place cannot be reached, Infinitary keeps what it would send on the computer for up to 7 days, and Settings → **Usage** says so.
Settings → **General** names that place under **Set by your organization**, and each of your other computers sends its own errors to the setup managed there.

## Your own usage reporting

A reporting connection you add in Settings → **Intelligence** sends your crew's usage to the monitoring or tracing tool you name, such as Grafana, Datadog or Langfuse, once you save it.
It sends the same records: timing, models, tokens and estimated cost, whether your first mate or a crewmate did the work and the kind of work, never task titles or project names.
When **Which tool reads it** is **A tool that reads Claude Code’s own reports**, each request also carries its reasoning level and the `session.id` and `prompt.id` that group a turn's requests.
Each record also carries your Claude Code sign-in email, when the computer where your first mate lives has one, so the tool can count your work per person.
Your words go too only if you turn on **Send prompts and replies too**: the prompts your crew gets, its replies and what it gives its tools, with keys and passwords Infinitary recognizes hidden first.
A company's reporting setup never gets your words.
It sends every ten minutes, and once more when you quit.
It sends over OTLP/HTTP, or over OTLP/gRPC when you choose it under **Protocol**.
Headers the tool asks for, such as a token, are kept in Secrets and sent only to that address.
Settings → **Usage** names where it goes, and Remove stops it.
On a computer your organization manages, its administrator can turn this off: the row then reads **Off** with where the policy comes from, a saved connection sends nothing, and only **Remove** is offered.

## Your organization's policy address

On a computer your organization manages, its administrator can serve the policy from an address of their own.
Infinitary then asks that address for the policy when it starts and again as often as the administrator set, every hour unless they chose otherwise.
The request carries the app's version and nothing about you, the computer or your work.
Infinitary applies only a policy signed with a key the administrator set on that computer, and keeps the last one it applied so it still holds while the address cannot be reached.
Settings → **General** names the address under **Set by your organization**, with when it last answered.
Administrators set it up as [Manage Infinitary in your organization](/manage-in-your-organization/#serve-the-policy-from-your-own-address) describes.

## Update checks

Infinitary checks for a newer version every few hours, from the place its releases are published.
That check sends no content of yours and no ID.
The first check each day, and the first each month, also says that it is the first, so Infinitary Labs can count how many computers use Infinitary.
This happens whatever the **Diagnostics** switch says, and a copy installed with Homebrew does not send it.
It downloads a new version only when you choose to update.
If that download is slow or breaks off, Infinitary may get the same file from GitHub, which then sees the internet address the request comes from, as any website does.
You can also press **Check for updates** yourself.
See [Update and remove Infinitary](/update-and-remove/).

## Shared panels and runbooks

Infinitary reads the public list of panels and runbooks people share, one file on GitHub, once a day, and again when you open **Community** in Settings or ask to add one.
The request names the version of the list it already has, so an unchanged list is not sent again.
It carries no account, no ID and no count, and nothing about you, your work or what you search for.
GitHub sees the internet address it comes from, as any website does.
When you open one in the list or ask to add it, its files come from its author's public repository on GitHub.

## Dictation

Dictation turns your voice into words on your computer.
The first time you use it, it asks before a one-time download of its speech model.
Even when your first mate runs on another computer, the computer you speak into keeps the audio to itself.
Each computer has its own dictation key, switch and speech model.

## A card that uses your camera or microphone

What a card sees or hears through a camera or microphone you allowed stays on that computer until you press something in the card.
A press can send a little of it as part of your answer, such as a score, a movement or a moment of sound.
It goes to your first mate or the crewmate who wrote the card, and so to the provider they think through.
See [A card that uses your camera or microphone](/cards-and-decisions/#a-card-that-uses-your-camera-or-microphone).

## Calls with your first mate

A call sends your voice out as you speak.
While a call you started is on, what you say, the title, words and choices of the card in front of you, the title, task title and task key of each of your open cards, and your first mate's spoken replies go to the live voice model you picked, with your own sign-in or key: to xAI for Grok Voice, Google for Gemini, OpenAI for GPT-Live and GPT-Realtime, Amazon for Nova Sonic, or OpenRouter, which passes them on to xAI.
GPT-Live, which only talks, gets no list of your open cards.
Picking a model also holds one short test call, which sends fixed words, not your voice.
**Hear it** in the voice's settings also sends fixed words, not your voice, and only the first time for each voice and pace.
Nothing goes until you accept that provider's approval screen in Settings → **Intelligence** → **Live voice**.
A call from your phone or tablet sends your voice to your computer over the same connection as the rest of its work ([Your other computers and your phone](#your-other-computers-and-your-phone)), and your computer sends it on.
Infinitary keeps the words heard and said as text on your computer, and never keeps the sound.
On alpha builds, for a week it also keeps a note of each call's first 20 seconds, to find why a call opens cut off: how loud each tenth of a second was and when each side spoke, with how many words but never the words or the sound.
A Gemini key stays on your computer in [Secrets](/secrets/), and Infinitary sends it only to Google, to list its live models and to open each call.

## Diagnostics, the one switch that sends to us

Settings → **General** → **Sharing** has the **Diagnostics** switch.
It is the only switch that sends anything to us; without it, only the update check's first-of-the-day and first-of-the-month note above, which **Sharing** also describes, a card menu's question whether card links are open and a card you share as a link (above), and a report you send from your phone (below) reach us.
It is on unless you turn it off, and nothing in the app depends on it.

On your first launch, a notice under the message box says what it sends, with **Turn off** and **OK**.
Nothing is sent until you answer.

Diagnostics sends anonymous usage events:

- the app opening,
- your first mate finishing or failing a turn, with only the kind of failure,
- how far first-time setup has come,
- a card you share with **Create link**, with nothing of the card or the link,
- and, from an iPhone, iPad or Android phone you added, the app opening, being set up, a message sent and a card answered.

An Android phone also sends the quality level its crew scene settled at: full, light or lean.
Each event carries the app version and a random install ID.
The ID is tied to nothing about you or your computer, and is replaced whenever Diagnostics is turned off and back on.
No text you wrote, no names and no paths are sent: never a conversation, code or a card.
Your phone sends nothing itself; your computer sends its events under the same switch.

To see exactly what would go, open **What would leave this computer** under **Sharing**.
It shows the install ID, what waits to be sent, what was sent, and every event Diagnostics can send.
Turn **Diagnostics** off, and nothing more is recorded or sent.
On a computer your organization manages, its administrator can turn Diagnostics off: the row then reads **Off** with where the policy comes from in place of the switch, and nothing is recorded or sent.

## Feedback you send

Feedback is not one of the **Sharing** switches: you write it, read it and send it yourself.
When you type `/feedback`, a crewmate drafts an issue for Infinitary's public project on GitHub.
Your click on **Submit feedback** publishes it, publicly, under your own GitHub account.

- The issue holds the crewmate's words and a few facts about the app and your computers, such as versions, systems and kinds of provider.
- It leaves out your names, folders, projects and sign-ins.
  Infinitary refuses a draft that holds one it knows, an email address or a key.
- Before your click, one thing goes to GitHub: a search for similar issues, whose words pass the same check.

See [Get help](/get-help/#send-feedback-from-the-app).

## A panel or runbook you share

You start a share yourself: press **Share** on a panel or runbook you made, or ask your first mate.
One card shows every file, the listing and the GitHub account, and your click on **Share it publicly** publishes them for anyone to read.

- The files go to a public GitHub repository of yours, and a pull request lists them in Infinitary's public project.
- Your GitHub account also gets a copy of that project, which GitHub needs for the pull request.
- Infinitary stops a share that holds a key, a path to your home folder or a personal detail it knows, unless you say that detail is meant to be public.
- Before your click, Infinitary only reads from GitHub: your account, your repository of that name and the listings already there.

## A report you send from your phone

On an iPhone, iPad or Android phone, **Report** tells Infinitary Labs that a model wrote something offensive or harmful.
It sits in a card's top bar, and in the menu a long press on your first mate's reply opens.
Before you press **Send report**, the sheet lists exactly what goes:

- the reason you pick: offensive or hateful, sexual, violent or dangerous, or something else,
- whether it was a card or a reply, and whether your first mate or a crewmate wrote it,
- the kind of model that wrote it, such as Claude, or only that it was a custom connection,
- your phone's kind and the app's version.

The words themselves, your work, your names and the install ID never go.
Your computer sends the report once, privately, under a random ID made for that report alone, whatever the **Diagnostics** switch says, since you chose to send it.
On a computer your organization manages with Diagnostics turned off, nothing is sent, and the sheet says so.
A sent report shows under what was sent in **What would leave this computer**.
To tell us more, type `/feedback`.

## Secrets

Values you keep in Settings → **Secrets** stay on the computer where your first mate lives.
A value you type in **Secrets** on another of your computers goes to that computer once, encrypted on your own connection to it, and the computer you typed it on keeps no copy.
Each value goes straight into Secrets: Infinitary never shows it again, and neither the first mate nor the crew gets it.
See [Secrets](/secrets/).
