---
title: Settings
description: What each section of Settings holds, with General and Appearance explained here and a link for the rest.
---

Open Settings with ⌘, (Ctrl+, on Linux and Windows), the **Settings** button at the top of the window, or **Open Settings** in command search.
The sections are listed down the left.
The up and down arrows move between them, and Escape or **Back** leaves Settings.

You can also ask your first mate to change a setting for you, such as "switch to the light theme" or "turn on ambient music".

When a card asks you to change a setting, its button names where that setting lives, such as **Settings › Integrations › Infinitary command**, when you rest on it or reach it with Tab.
Pressing it opens that section with the setting in view and its control ready, and changing it stays your own choice.

To find a setting by its words, type in **Find a setting** at the top of the section list, or press ⌘K (Ctrl+K on Linux and Windows) and type there.
Words such as inbox, theme or spending find the setting even where its name lacks them; choose one with the arrows and press Enter to open it as a card's button does.

<img class="picture-dark" src="/pictures/command-search-settings-dark.webp" alt="Command search after typing inbox: a Settings group lists Infinitary command, with Integrations, its section, on the line below. A window command whose words hold inbox is listed above it." width="600" height="300" />
<img class="picture-light" src="/pictures/command-search-settings-light.webp" alt="Command search after typing inbox: a Settings group lists Infinitary command, with Integrations, its section, on the line below. A window command whose words hold inbox is listed above it." width="600" height="300" />

<img class="picture-dark" src="/pictures/settings-dark.webp" alt="Settings open on General: the sections down the left in three groups, from General to Observe, with a Find a setting field above them, and General's settings in short lines beside them." width="1280" height="920" />
<img class="picture-light" src="/pictures/settings-light.webp" alt="Settings open on General: the sections down the left in three groups, from General to Observe, with a Find a setting field above them, and General's settings in short lines beside them." width="1280" height="920" />

## The sections

| Section | What it holds | More |
| --- | --- | --- |
| **General** | Start at login, notifications, dictation, your panels, how long a closed task's working files stay, Sharing, and the version you run | [Below](#general) |
| **Appearance** | Size, cards, theme, fonts, language and ambient music | [Below](#appearance) |
| **Panels** | Where each panel sits on the sides of the window, which ones show, and removing your own | [Panels](/panels/#arrange-your-panels) |
| **Keyboard** | Your set of keys, keys for each command, and **Show key hint when input is out of focus** | [Keyboard](/keyboard/) |
| **Projects** | Your projects, and for each one its rigor, how it merges and where it runs | [Projects](/projects/) |
| **Intelligence** | Your AI subscriptions, your first mate's model, the models your crew uses and a spending limit | [Subscriptions and allowance](/subscriptions-and-quota/) |
| **Runbooks** | Guidance your first mate follows for kinds of work, including your own | [Runbooks](/runbooks/) |
| **Usage** | How much your first mate and your crew have used | [Usage](/subscriptions-and-quota/#usage) |
| **Automation** | Prompts that run on a schedule or when something happens, and jobs kept running | [Automation](/automation/) |
| **Integrations** | Your GitHub, GitLab and Bitbucket sign-ins, services you connect such as Google, and what each may do without asking you | [Integrations](/integrations/) |
| **Secrets** | Values your crew uses but never sees, and the sites you signed in to in a task's browser | [Secrets](/secrets/) |
| **Devices** | Your other computers and phones, and how they find the computer where your first mate lives | [Your other computers](/your-other-computers/), [iPhone and iPad](/iphone-and-ipad/) |
| **Community** | Runbooks and panels people share, and the project on GitHub, Discord and X | [Below](#community) |

On a computer that controls your first mate from elsewhere, Appearance, Keyboard and Panels belong to that computer, and the other sections to the computer where your first mate lives.
See [Your other computers](/your-other-computers/).

## General

- **Start at login** starts your first mate when you sign in to the computer where it lives.
- **Show in dock**, on a Mac, hides the dock icon when it is off, while the window stays.
- **Notify me when my first mate needs me** sends a quiet notification for decisions and reports while the window is in the background.
  It covers only your computers: phones and tablets follow their own notification settings.
  Infinitary's own notes, such as What's new after an update, never notify on any device when they arrive; an answer to your reply under one still does.
- **Show personal details** is off from the start, so emails, network addresses and keys show as gray bars, and you can share, record or stream your screen without showing them.
  Point at a bar to see what it hides, and click it, or press Return on it, to show it; Esc hides it again.
  Passwords and other secrets in a task's **Crewmate** tab and its saved reports are bars too.
  Each waits for its own click, even with the switch on.
  ⌥⌘S (Ctrl+Alt+S on Linux and Windows) turns the switch on or off.
  Pictures stay as drawn, and nothing your first mate and crew read changes.
  Notifications, and the Touch ID, password or Windows Hello prompts, say [hidden email address] and the like in their place.
- **Hooks** runs your own Claude Code hooks before and after each crewmate call, on Claude, Pi and Antigravity models alike.
  It is off at first; turned on, it lists each hook from your Claude Code user settings, your projects' `.claude` settings and the ones you add there, with its exact command and the files it runs.
  None runs until you press its **Turn on**, and a hook can stop a call or fail its result.
  If a hook's command or files change later, it shows **Changed**, and the version you turned on keeps running until you press **Turn on again**.
  Each file a command runs has a **Read** button that shows its text, and the row says hooks run on the computer that runs the crewmate, in its working copy.
  On a computer your organization manages, its hooks list first under **Set by your organization**, with where each was set; they run before yours on every model, whether or not Hooks is on, and you cannot change them.
  On a Claude crewmate, a hook that Claude Code's own managed settings also hold is left to Claude Code, which answers it by its own rules and runs it beside yours.
  If your organization runs only its own hooks, Hooks shows **Off** with where that was set, and yours stay off.
- **Dictation** lets you press or hold a key to talk instead of typing, turned into words on your computer.
  Off leaves the key and the microphone to other apps.
  See [The first mate](/the-first-mate/#talk-instead-of-typing).
- **Your panels** takes down every panel your first mate built for you, and the ones you added, until you turn it back on.
  While it is off, use the list under the switch to remove an own or added panel without turning panels back on.
- **Keep a closed task's working files** sets how long a crewmate's evidence, temporary folder and scratch stay after its task closes: **A week**, **30 days**, **90 days**, **A year** or **Until I remove them**.
  A longer time moves them into a Kept working files folder, apart from the task's record, and deletes them when the time ends.
  **Open folder** shows them, and **Remove** deletes them all after one question; a shorter time says how many tasks' files it deletes and asks first.
  On a computer that runs work, they move into a Kept working files folder on that computer, and the row shows how much each computer keeps.
  A computer that runs an older version still deletes a task's temporary folder at its close, and keeps its other files in place until the time ends.
  Some files go by their own rule whatever you choose: files from Google after 30 days, a task's working copy at its close, and files Infinitary builds for itself.
  Others are beyond Infinitary's reach: the AI programs' own files, scratch they leave in your computer's temporary folder, what AI providers keep, logs on your project's host, and your backups.
- **Old copies from a move** appears when a computer holds what a move of your first mate set aside.
  When your first mate moves to another computer or takes over the work on one, what was there before is set aside, not deleted, and can take a lot of space.
  Each line names the computer, the date and the most space you get back; the real amount can be lower, since copies on a Mac can share space.
  Press **Remove**, then **Delete for good**: anything only that copy holds, such as a branch you never pushed, goes too.
  Working files you chose to keep stay, and so do the files of a background job you asked to keep running.
  A copy the move still needs has no **Remove** yet, and a computer that is out of reach or runs an older version is not listed.
- **Purge task data** removes every task, with its working copy, its notes, its cards and its kept working files, and the knowledge your crew recorded.
  Your projects, sign-ins and settings stay.
  Press **Purge**, then **Confirm purge**.
- **Reset Infinitary** takes Infinitary on the computer you are using back to how it was just installed, and on a computer that controls your first mate, the computer where your first mate lives too.
  It deletes everything Infinitary keeps there, including tasks, sign-ins, Secrets, settings and paired devices, while projects in your own folders keep every file and commit.
  Press **Reset**, then **Reset Infinitary**, and confirm it is you the way your computer asks.
  See [Reset Infinitary](/update-and-remove/#reset-infinitary).
- **Sharing** holds the **Diagnostics** switch, a line on what the update check tells us whatever that switch says, and **What would leave this computer**.
  **Privacy policy** opens our privacy policy, which is in English, in your browser; the phone's Settings → **This phone** → **About** has it too.
  See [What leaves your computer](/what-leaves-your-computer/#diagnostics-the-one-switch-that-sends-to-us).
- **Card links** lists every card you shared as a link, with **Copy link** and **End link**; **Reset Infinitary** ends them all first.
  See [Share a card as a link](/share-a-card/).
- **Version** names the version you run, and opens each release note you were shown again.
  Under it, Infinitary says whether you are up to date, with a button such as **Check for updates**.
  On a computer that controls your first mate, the update area opens with the computer where your first mate lives instead, then each computer that follows its version.
  See [Update and remove Infinitary](/update-and-remove/).

On a computer your organization manages, General also shows **Set by your organization**: what its policy turns off, and where each setting comes from.
Nothing there can be changed in the app; see [Manage Infinitary in your organization](/manage-in-your-organization/).

## Appearance

- **Size** makes text and everything around it larger or smaller, at 80, 90, 100, 110, 125 or 150%.
- **Default card size** chooses how cards open: **Usual**, **Wide**, **Full** or **Maximized**.
  You can still resize each card.
- **Keep cards maximized** keeps every card maximized after you maximize one, until you restore one.
- **Show views side by side on wide windows** is on by default and shows the card list, the card and the conversation as columns on a wide window.
- **Crew labels** chooses what each crewmate's label in the crew animation shows: **Model**, **Task key**, **Short title**, the default, which names its task in a few words, or **Off**.
  Labels show while one orbit holds 12 crew or fewer, and pointing at a crewmate still opens its summary.
- **Group crew animation** seats the crew in the crew animation **By computer**, the default, **By project**, each project's crew together whichever computer runs them, or with **No grouping**, every crewmate around your first mate.
  It is set on this computer only, so your other computers and phones keep their own choice.
  It shows once you have two projects or more or a second computer that runs work, and command search and your first mate can change it too.
- **Window wash**, on a Mac, sets how much of the theme color covers the blurred background.
  40% is the default, which keeps words readable over a bright desktop.
- **Theme** is **Dark**, **Light**, or one of thirteen themes under their makers' names, such as **Dracula**, **Catppuccin Mocha** or **Rosé Pine Dawn**.
  The row shows a few of them; press **Show all 15 themes** for the rest.
  A pick recolors the window, its cards and its panels at once, and the arrow keys move between the choices.
  To make a theme of your own, describe it to your first mate, such as "an old green terminal": it saves the theme under **Yours** and puts it on at once, and Infinitary keeps every color easy to read.
  A theme of yours can also change how Infinitary looks: ask for square corners, stronger lines, no glow, whiter card text or a wider scroll bar.
  **Describe your own** starts that message, and **Remove** takes away the theme of yours you have on.
  Your themes are on every computer, so **Remove** takes one off all of them, and a computer that had it on goes back to **Dark** or **Light**.

### Fonts

Infinitary has three fonts you can choose:

- **App font**: the words of the window, its panels, buttons and Settings.
- **Reading font**: what the crew writes on cards.
  It stays **Same as the app font** until you choose another.
- **Code font**: code, keys and task keys.

Each offers Infinitary's own font, **This computer's font**, or one of your **Installed fonts**.

### Language

**Language** sets the words Infinitary shows, and the language your first mate and crew write to you in.
English is the default.
The others are Simplified Chinese, Traditional Chinese, Japanese, Korean, Spanish, French, German, Portuguese as written in Brazil, Vietnamese, Arabic, Russian, Polish, and Czech, each named in its own language.
Some parts of Infinitary still show English.

### Sound

**Ambient music** plays calm music made on your computer as it plays, so it never loops.
It follows the crew, and chimes when something waits for you.
It is off until you turn it on.

- **Style** chooses the music, from ten styles in four kinds: **Space**, **Pirate**, **Nautical** and **Island**.
  It starts on **Infinitary**.
- **Your own music** has **Describe your own**, which starts a message to your first mate.
  Describe the music you want, and your first mate writes it as a style, listed under **Yours** in **Style**.
  **Remove** shows while one of your own styles is chosen, and takes it off the list.
  Your styles are on every computer too, so **Remove** takes one off all of them, and a computer playing it plays **Infinitary**.
- **Volume** sets how loud the music plays.
- **Pause when you're away**, on a Mac or a Windows PC, pauses the music while your screen is off or locked, so it does not keep your computer awake.
  It plays again when you are back, and it is on until you turn it off.

A sound button sits just before **Settings** at the top of the window, whether the music is on or off.
Press it to turn the music on or off; the **Ambient music** switch turns with it.
Rest the pointer on it and it names the music that is playing; rest on the name, or press it, to pick another style from the list below it.
Command search has **Play or stop ambient music** and **Choose ambient music** too.

## Runbooks

A runbook is written guidance your first mate and crew follow for a kind of work.

- **Built in** lists the ones that come with Infinitary.
  **View** reads one, and its switch turns it on or off.
- **Yours** lists the runbooks you added or made with your first mate.
- **Make your own** has **Your runbooks folder**, where they live, with **Open folder**.
  To make one, ask your first mate in your own words.

[What you can ask for](/what-you-can-ask-for/) shows some of the work built-in runbooks guide, such as lessons and small projects for fun.
See [Runbooks](/runbooks/).

## Community

Community has four tabs, and opens on the one you used last until you close the window.

- **Find** lists the runbooks and panels people share.
  It opens on the newest of each, and **Show all** opens the whole list of runbooks or of panels.
  Type in **Find a runbook or panel** to search both lists, best match first.
  Press one to open its page, which says what is in it, read from its own files: when a runbook is used and by whom, its skills and every file, or what a panel reads, uses and changes.
  The page also has its versions, license and repository, **Report**, and more by the same person; its back button or Esc returns you to where you were in the list.
  **Add** opens the same card as asking your first mate, and nothing is added until you press **Add it** there.
- **Added** lists every runbook and panel you added from elsewhere, with **Remove**, and **Update** when a newer version is listed.
- **Mine** lists every runbook and panel you made, and whether each is shared.
  **Share**, **Share new version** and **Take back** each start a crewmate, and nothing is public or taken back before you press the button on its card.
- **GitHub, Discord and X** has the places where people who use Infinitary meet.

Each button on that last tab opens a page in your browser.

- **Infinitary on GitHub** opens the project's page, where you can star it yourself.
  Infinitary never stars anything for you.
  If you signed in to GitHub in Infinitary, it asks GitHub, at most once a day, whether you starred the project, and says so here once you have.
- **Discord** opens an invite to the project's Discord, for questions and what people build.
- **X** opens the project's account on X, for news and new releases.
