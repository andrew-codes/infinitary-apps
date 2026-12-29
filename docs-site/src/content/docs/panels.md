---
title: Panels
description: Panels sit on the left and right sides of the window and show your tasks, your crew's activity and anything else you ask your first mate to build.
---

A panel is a box on the side of the Infinitary window.
Panels sit on two rails, one on the left and one on the right, around your conversation with your first mate.
A rail with nothing to show takes no room.

Every panel has a header with its title.
Click the header's arrow to collapse a panel or expand it again.
A collapsed panel can still say, in a few words, what it holds, such as how many tasks wait for you.

## The app's own panels

Infinitary comes with these panels.

- **Activity**, at the bottom of the left rail.
  It shows what your first mate and your crew are doing, one line at a time.
- **Tasks**, at the bottom of the right rail.
  It lists your tasks and shows which ones are waiting for you.
  Its **Search tasks** button finds a task, and **Open task board** opens the whole board.
- **Knowledge**, under Tasks.
  It shows the standing directions your first mate keeps, and **Open Knowledge** opens the rest of what your crew has learned.
  It appears once there is some knowledge to show.
  See [Knowledge](/knowledge/).
- **Automation**, under Knowledge.
  It lists your automations and when each runs next.
  It appears once an automation is saved.
  See [Automation](/automation/).

## Arrange your panels

You can move any panel to another place on either rail.

- **On the rails.**
  Press a panel's header and drag it.
  A line shows where it will land.
  Let go there to move it, or let go anywhere else to put it back.
- **In Settings.**
  Open **Settings**, then **Panels**.
  The list shows each rail's top and bottom groups in order.
  Drag a row to move its panel, or use its switch to hide or show it.
  **Reset to defaults** puts every panel back where it started.
- **By asking.**
  Tell your first mate where you want a panel, such as "move Tasks to the left rail".

A panel you hide stays in the list in **Settings**, so you can show it again.
When a rail runs out of room, the panels nearest its middle fold first.
If even their headers do not fit, a row such as **2 more** lists the rest.
Pick one there to bring it back to the rail.

## Show a panel only in some projects

The project filter at the top of the window focuses it on one project.
You can choose the projects each panel belongs to, so the filter keeps the other panels out of the way.

1. Open **Settings**, then **Panels**.
2. Open the **⋯** menu at the end of a panel's row and pick **Projects**, or press P on the row.
3. Choose **Selected projects** and tick the panel's projects.
   Search by a project's name or key, or use **Select all shown**.
4. Click **Save**.

The row then says how many projects the panel shows in; rest on it to see which.
While the window is focused on another project, the panel leaves its rail and its row reads **Off in** that project.
Pick one of its projects or **All projects** to bring the panel back to the same place.
Every panel starts on **All projects**, which shows it under every filter.
You can also ask your first mate, such as "show Tasks only in my website project".
A new panel you ask for about some of your projects starts in just those, and its note says how to change that.

## Remove a panel

You can remove a panel you asked for, or one you added.

- **On the rails.**
  Drag the panel's header onto the **Drop here to remove** box that appears above the message box, and let go.
- **In Settings.**
  Open **Settings**, then **Panels**, and pick **Remove** in the **⋯** menu at the end of the panel's row.
- **With the keyboard.**
  Press ⌫ on the arrow in the panel's header, or on its row in **Settings**, **Panels**.

Infinitary asks first: **Remove** takes the panel away with its saved data, and **Cancel** keeps it.
While a crewmate is building the panel, it stays; remove it once that task's turn ends.
The app's own panels cannot be removed, only hidden, and a panel that came with a runbook goes when you turn the runbook off.

## Use the keyboard

- Press F6 to move to the next part of the window, a panel included.
  Shift+F6 moves back.
- Press ⌘, (Ctrl+, on Linux and Windows) to open **Settings**.

Some panels add commands of their own, such as **Find a task** and **Open Knowledge**.
You find them in command search and can give them a key in **Settings**, **Keyboard**.
See [Keyboard](/keyboard/).

## Panels your first mate builds for you

You can ask for a panel of your own.
Tell your first mate what it should show, such as "Make me a panel that shows the weather in Tokyo".
A crewmate builds it from the app's own parts, so it looks like the rest of Infinitary.

Someone may have made it already: look through the panels people share in Settings → **Community**, or ask your first mate to look for you.
The card for one of those names its author's GitHub account and what the panel reads, and nothing is added until you press **Add it**.

After your crew has finished three tasks, an empty **Create your own panel** box appears at the top of the left rail.
Click it to start the ask in the message box.
Click its **Hide** to put it away for good.

A panel you asked for lands at the top of the left rail unless you say where.
You move it like any other panel.
To change it, tell your first mate what you want different.
To take it away, remove it as [Remove a panel](#remove-a-panel) says, or ask your first mate.

A field in a panel you asked for sends from the keyboard.
In a one-line field, press Enter.
In a box of several lines, Enter adds a line, and ⌘Enter (Ctrl+Enter on Linux and Windows) sends.
If a panel built earlier does not send this way, ask your first mate to update it.

## Let your crew use a panel

A panel you asked for can offer some of its actions to your first mate, your crew and your automations, such as adding a meal to a week's plan.
Ask in your own words, such as "Let the crew add meals to my Meals panel".
They can use only the actions the panel offers.
The panel makes each change itself, so it shows the new state at once.

Each action asks you on a card before it runs, until you choose **Always allow** for it.
To see or change what each one may do, open **Settings**, then **Integrations**, and open the panel's row.

While the panel is turned off, paused, stopped or being changed, nothing runs, and your first mate hears why.
A panel you added from somewhere else cannot offer actions.

## Add a panel from your own folder

You can add a panel whose files are in a folder on the computer where your first mate works, such as one you wrote yourself.
The folder holds the panel's `manifest.json` and `panel.tsx`.

1. Ask your first mate to add the panel from that folder, and give the folder's full path, such as `D:\panels\my-clock`.
2. Read the card.
   It names the whole folder and what the panel can read.
3. Click **Add it**.

If the `manifest.json` has no `name`, the panel looks like the ones you asked for: nothing follows its title.
If it names its maker, the maker's name follows the title.
To make a panel you added this way look like your own, delete the `name` line, add the folder again and say yes on the card that asks.

Infinitary keeps its own copy, so add the folder again after you change its files.
The new version goes in without a card, unless what it asks to read or do changed or it no longer names its maker.

## Update or remove what you added

A panel you added shows under **Added** in **Settings**, **Panels**, and a runbook you added has its own row in **Settings**, **Runbooks**.
Each row names the author, where it came from and its version, with **Remove**.
A row leaves out an author or version that a panel from your own folder does not name.

Infinitary checks once a day for newer versions of what you added from the public list.
When there is one, Activity says so once, and the row shows **Update**.
Nothing updates until you press it or ask your first mate.

- A runbook's update shows a card with each changed file before and after, and **Update it** takes the new version.
- A panel's update goes in at once when what it can read and do stays the same, and otherwise asks on a card first.

If something you added is withdrawn as harmful, your copy stops, and a card says why.
It does nothing until you choose: **Remove** deletes it with its saved data, and **Turn back on** uses your copy again, unchanged.
If its author withdraws it, or it is gone from its author's repository, the row says so and your copy keeps working.

## Files a panel shows

A panel you asked for can show you a PDF, a video, a picture or a sound, such as a report it fetched for you.
Press the panel's button for it, such as **Show**, and the file opens in Infinitary's own viewer over the window.
Page and zoom a PDF with the arrow keys and + or -, play a video with Space, and press Esc to go back to the panel.
**Save** copies the file into your Downloads folder.
The panel keeps its own copy of each file, up to 2 GB, and lets the oldest go first.
Its copies go when you remove the panel.
If the panel has read your Google or X content, each copy also goes 30 days after the panel last kept it, or as soon as you delete that content in Settings → **Integrations**.
On your iPhone or iPad, the file opens in your phone's own viewer instead, as [a card's files](/iphone-and-ipad/#open-a-cards-files) do.

## What a panel can read

A panel reads only what its card named when you added it, such as your tasks or the tokens each task used.
A panel can also read your cards and what you chose on them, your answers on cards, the threads under your cards and your messages to the first mate.
Its card names each of these before you choose **Add it**, and a newer version that wants one asks again.
A panel never reads a card's full text or your settings.

## Panels from your projects

A repository can bring panels of its own, in its `.infinitary/panels` folder (see [Project files](/project-files/#panels)).
Such a panel arrives off.
Open **Settings**, then **Panels**, and find it under **From your projects**, by its project.
Turn its switch on and choose **Add it** on the card that names what it reads and does.
It then shows only in its own project, with the project's name in its header.

When a newer version asks to read or do more, the version you added keeps showing and a small dot appears beside its name.
Press the dot, then **Allow**, to see the new card; **Add it** shows the newer version.
Removing the repository from Infinitary takes its panels away with their saved data.

## Turn your panels off

**Settings**, **General**, **Your panels** turns off every panel your first mate built for you at once, panels from your projects included.
While it is off, the list under **Your panels** lets you remove one of your own or added panels without running it.
Confirm **Remove** to take away that panel and its saved data.
If another panel shares that data, it stays with the remaining panel.
The app's own panels stay.
Turn the switch back on to bring your panels back.

If Infinitary closes twice just after starting, it turns your panels off by itself, in case one of them was the cause.
The switch then says so.
Turn them back on when you are ready.

If one of your panels stops working, the panel says so, and the rest of the window carries on.

When one of your panels needs a look, a small dot appears beside its name.
The dot shows when the panel's work in the background stopped or is paused, when it waits for your OK to reach a service, when its background reads keep failing, or when a newer version from your project asks for more.
Rest on the dot, or reach it with Tab, to see one line about it.
Press the dot, or press Enter, to open its details, then use the button there: **Retry**, **Update panel**, **Allow**, **Ask again** or **Ask the first mate**.
Press Esc to close the details.
The Infinitary app on your iPhone or iPad shows the same dot; tap it to read the details.
