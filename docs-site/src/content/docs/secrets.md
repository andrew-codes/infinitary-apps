---
title: Secrets
description: Keep the passwords and keys your crew needs, allow each use on a card, and see what used them.
---

Secrets keeps the passwords and keys your crew needs for its work, such as the key that publishes your website.
A crewmate uses a secret by its name, and only once you allow that use.
Each value goes straight into Secrets on your computer: neither the first mate nor the crew gets it, and it stays hidden unless you copy it yourself.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Settings, Secrets section: three protected secrets, Newsletter mail key for Production, Shop database password for Staging and Weather service key for Personal, none used yet, the Shop database password row open on Crew use, with Asks you chosen beside Always allowed, and on Copy value, Replace and Forget, with Search secrets, Add secret, Move from another tool and Access, history &amp; recovery, and an empty Signed-in sites list below." width="1186" height="667" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Settings, Secrets section: three protected secrets, Newsletter mail key for Production, Shop database password for Staging and Weather service key for Personal, none used yet, the Shop database password row open on Crew use, with Asks you chosen beside Always allowed, and on Copy value, Replace and Forget, with Search secrets, Add secret, Move from another tool and Access, history &amp; recovery, and an empty Signed-in sites list below." width="1186" height="667" />

## Where your secrets live

Open **Settings**, then **Secrets**, or search for **Open Secrets** in command search.

**Protected secrets** lists each secret by its name and place, and says which task last used it, and when.
**Search secrets** finds one by its name, its place or the task that last used it.

When your first mate lives on a Mac, the line under the list there reads "Kept on this computer. Your crew uses them but never sees them, unless you copy one."
On a computer that controls it, the line names that Mac instead, such as "Kept on Mac mini, where your first mate lives. Your crew uses them but never sees them."
On Linux and Windows, it says your crew uses them only with your approval, but any program you run can reach them while your system's secret store is unlocked.

On Linux without a screen, or after a locked start, Infinitary uses the computer’s TPM if it can, once you unlock the keyring.
Without a secret store, a computer that uses the TPM keeps no keyring copy.
The TPM opens Secrets at startup.
Programs running as you can read them from then on.
Encrypt the disk to protect them if someone takes the computer.
systemd 250–255: Other members of the tss group can also open them.

On Ubuntu 24.04, for example, the restart card can offer `sudo usermod -aG tss` followed by your account name.
This gives your account access to the entire TPM.
Choose **Run over SSH** from a computer that controls your first mate, or choose **Copy line**, run the command yourself and choose **I ran it myself**.
Once it succeeds, restart the Linux computer and unlock the keyring once so the TPM can open Secrets on later restarts.
If the card names missing packages instead, install them first.

Secrets stay on the computer where your first mate lives.
On a computer that controls your first mate from elsewhere, **Settings**, then **Secrets** shows the same secrets.
There you can add, replace and forget a secret, end access, review or cancel a waiting request, and export or delete **Use history**.
KWallet and KeePassXC still need you to unlock them on their own screen.
Where your first mate's secret store is GNOME Keyring on Linux, you can also unlock it or set it up from there ([When Secrets cannot open](#when-secrets-cannot-open)).
You can [set up your first approving device](#when-your-computer-cannot-confirm-you) from any computer that controls your first mate, including Linux.
An approving Mac or Windows PC also offers **Copy value**, **Backup and restore** and **Start over**.
A linked Mac or Windows PC window already set up to approve can remove a saved decision or stop a device’s approvals with that computer’s Touch ID, password or Windows Hello.
Changes to secrets, access and use history from another computer show in **Activity**, naming that computer.

## Keep a secret

1. Choose **Add secret**.
2. Give it a **Name**, such as "Website deployment".
3. Paste the value into **Secret value**.
4. If you keep two secrets with the same name, tell them apart with **Place (optional)**, such as staging or production.
5. Leave **Crew use** at **Asks you**, or choose **Always allowed** so the crew can use it with no card ([Always allowed](#always-allowed)).
6. Choose **Save secret**.

The value stays hidden after saving.
Only a use you allow receives it, unless you copy it yourself.
Open a secret's row to [copy its value](#copy-a-value), **Replace** it or **Forget** it.
Forget removes it from the computer where your first mate lives, but it does not turn the key off where it was made.

### When a crewmate needs one you have not kept

A crewmate that needs a secret you have not kept asks for it by name, never for its value.
Infinitary then puts up its own card, such as "Add Website deployment secret to Secrets?", with the crewmate's reason in its own words.
When you have to make or find the secret yourself, the card also shows **How to get it**: the steps, names or places the crewmate laid out for this case, and a line saying who wrote them.
Check each address it shows before you sign in there.

Type or paste each value into the hidden field Infinitary draws on the card, then choose **Save secret**.
**Don't save** saves nothing.
The crewmate gets the secret's name, never its value, and each use still asks you.

Type a secret only into a field Infinitary draws, never into a card's reply field or your message box.

## Copy a value

When you need a value yourself, such as to paste a key into a website, open the secret's row and choose **Copy value**.
At the first mate’s computer, macOS accepts Touch ID or your password, Linux asks for your password, and Windows accepts Windows Hello or your Windows password.
On a linked computer set up to approve, use Touch ID on a Mac or Windows Hello on a PC. A password alone cannot approve that copy.

The value goes only onto the clipboard of the computer where you confirmed the copy.
On a Mac and on Windows, it does not travel to your other devices.
On Linux, a clipboard history tool may still keep it, and the row says so.

The row then says "Copied. It leaves the clipboard at" a time, 90 seconds after the copy.
Infinitary clears it then, or when you choose **Clear now**, or when you quit Infinitary.
If you have copied something else since, it leaves your clipboard alone.

At the first mate’s computer, the secret's row and [Use history](#use-history-and-backups) say **Copied by you**. For a linked Mac or Windows PC, the row records when you authorized the copy, and Use history names the computer that authorized it, not whether the value reached its clipboard.
Where your computer cannot confirm it is you, the button is off and the row says why.

Your first mate never copies a value.
Ask it for one, and it brings you a card, such as "Open Website deployment in Secrets", whose **Open Secrets** button opens that secret's row for you.

## Allow a use

When a crewmate wants to use a secret, Infinitary puts up a card, such as "Give the App Store Connect key to python3?", with the task that asked above the title.
The card says exactly what would receive it:

- **Secret**: each secret, and the name the program gets it under.
- **Runs**: the exact command.
- **Runs inside**: the task's own container, when its commands [run in one](/projects/#working-copies).
  The program starts there, and other programs in that container are not kept from the secret while it runs.
- **Crewmate's reason**: the crewmate's reason, in its own words.

**Everything that was checked** lists what Infinitary checked about the program, and what it could not check.
Then choose:

- **Only this time** gives the secret to this run only.
- **Allow for this task** gives it to this run, and lets any program in that task use the same secrets again until the task closes, with any arguments or script.
  It lasts through restarts of Infinitary, until the task closes, you replace the secret, or you press **End access** on the secret's row in Settings → Secrets.
  It is offered only for a crewmate's task, and never for a secret set to ask every time.
  You can also choose it on a phone, Mac or Windows PC that approves secret uses, so a task's series of runs asks you once.
  When the program runs on another computer that runs work, it covers that task's runs on that computer only, and the line beside the button names the computer.
- **Always allow** gives it to this run and sets every secret on the card to [Always allowed](#always-allowed): any program, any task, any of your computers, until you switch it off in Settings.
  It is offered only in Infinitary on the computer where your first mate lives.
- **Not now** refuses, and the next run asks again.

A line above the buttons says how far each one reaches.

Each allow asks you to confirm first: on a Mac with Touch ID or your password, on Linux with your password, and on Windows with Windows Hello or your Windows password.
Where Windows Hello is set up, Windows asks for your face, fingerprint or PIN in place of your password.
What receives a secret can keep it.
When the crewmate's reason names a test, such as trying a voice call, allowing also gives that task your yes for the test until the task ends, so the crewmate asks you only on this card.
Allowing never approves anything else, such as deploying or sending something.
The crewmate hears when its program starts, so it carries on, and whether the run finished, never what it printed.
A request waits for you as long as its task is open, so you can answer it hours later.
If anything it would use changed meanwhile, such as the program or the secret, Infinitary runs nothing and the crewmate asks again.
A crewmate that asks again for the same program and the same secrets updates its waiting run instead of adding one.
If Infinitary closes while a request waits or its program runs, the crewmate hears how it ended when Infinitary opens again.

While a request waits, Settings → Secrets shows it at the top, with **Review request** to open its card.

### When several runs wait

When crewmates ask for several runs at the same time, from one task or from many, one card lists each run as a row, with the task that asked.
Every row comes ticked, and the count above the buttons says how many you are allowing; untick a run you do not want.
One confirmation allows every ticked run, each exactly as its row shows it, and an unticked run is refused, which its crewmate hears.
**Allow for each task** and **Always allow** appear only when every run on the card could have them.
**Always allow** sets every secret the ticked runs name to Always allowed.
A run that asks while the card is up joins it, and a press on the card as it was before does nothing, so read it again and choose.
A request Infinitary makes for itself, not for a crewmate, keeps a card of its own.
A phone, Mac or Windows PC that approves for the computer where your first mate lives allows every ticked run with one press and one confirmation there, such as Face ID, Touch ID or Windows Hello, for this time or for each task.
One whose Infinitary is older allows one ticked run per press.

### When a connection needs one

An MCP server that runs a program may need a key you already keep in Secrets.
Ask your first mate to give it: Infinitary puts up a card naming the secret, the connection, its program and the variable the key arrives as.
**Allow** asks you to confirm once, and the connection then gets the key at every start with no further question.
What you had set to Always allow there stays, and you can add a new server with the same press.
If the program does not start with the key, nothing changes.
The connection keeps its own copy: **Replace** updates it there too, while **Forget** leaves it there until you remove the connection.

### When another service needs one

Your first mate can also give a kept secret to anything else in Settings that takes a key, so you never paste it there:

- a **Web search** service, Gemini under **Live voice**, a decision model and **Usage reporting**
- the Discord bot, your own Google client and your own app for an MCP server
- a code host, such as GitLab, and a custom API

The card names the secret, what gets it and each address the key is sent to.
**Allow** asks you to confirm once; Infinitary then tries the key there and keeps a copy only if it works.
The copy is used with no further question until you remove it in Settings.
Google and an MCP server still ask you to sign in in your browser afterward.
**Replace** updates the copy there too, while **Forget** leaves it there and names where.
You can still type a key in Settings yourself.

## Saved decisions

Open **Access, history & recovery** under the list of secrets, then **Saved decisions**.
Each decision you saved with **Always allow** in an earlier version of Infinitary is listed as one sentence, and still covers only that exact run.
**Always allow** no longer saves new ones: it sets the secrets to [Always allowed](#always-allowed).
Here you can **Remove** one: your computer asks you to confirm, and the crew asks you again before its next use.

## Always allowed

Each secret is at **Asks you**, as it starts, or **Always allowed**.
A secret at **Always allowed** is used with no card by any program your crew runs, in any task, on any of your computers.
It suits a key whose provider caps what it can spend, such as an API key with a usage limit, where approving each use only slows you down.
What receives it can keep or send it, so choose this only for a key with a spending cap at its provider.

Open the secret's row in Settings → **Secrets** and press **Always allowed** beside **Crew use**: the row says what that gives away, and once you choose **Always allow** your computer asks you to confirm.
Its row then reads "Always allowed" before its last use, and keeps that warning under the choice.
Press **Asks you** to switch it back: the row asks "Ask before it is used?", then your computer asks you to confirm.
You can also turn it on or off, remove a saved decision or stop approvals from a linked Mac or Windows PC set up to approve secret uses.

A use with several secrets runs with no card only when every one is Always allowed.
A secret's Always allowed is your yes to the crew using it and what that spends; anything else the run does, such as sending, deploying or publishing, still asks.
**Use history** marks each such use "Allowed by your setting".
**Copy value** still asks you to confirm each time.
**Replace** keeps the setting, and **Forget** drops it.
Your organization can turn Always allowed off; then every secret asks again, and the setting comes back when the policy is lifted ([Manage Infinitary in your organization](/manage-in-your-organization/)).

## Approve from your phone

You can allow a use from your iPhone or iPad while you are away from your computer.

1. In Settings → **Devices**, turn on **Approves secret uses** on your phone's row.
2. Open Infinitary on the phone, which then shows its code.
3. Choose **Compare codes**, and check that the code on your computer's card matches the one in the phone's Settings → **This phone** → **Secrets approvals**.
4. Choose **Confirm and allow** on your computer, which asks you to confirm.

From then on, a request's card on the phone offers **Only this time** and **Not now**, and **Allow for this task** when the card offers it.
Each Allow asks for Face ID, Touch ID or the phone's passcode.
On an approving Mac or Windows PC, choose **Always allow** or **Allow for 10 minutes** and confirm there, even if the computer where your first mate lives has no screen.
A Mac that controls your first mate from elsewhere can approve uses too, set up the same way from its row.
So can a Windows PC, with Windows Hello for each Allow.
If Windows Hello is not set up on that PC, its row says to set it up there first; your Windows password never approves in its place.

To stop, turn the switch off, or choose **Stop approvals** under **Approving devices** in **Access, history & recovery**.

## Move secrets from another tool

If you keep secrets in another tool, such as Automic Vault, a .env file or your Mac's Keychain, a crewmate can bring them into Secrets without seeing a value.

1. Choose **Move from another tool** in Settings → Secrets, or **Move secrets from another tool** in command search.
2. Your message box starts the request to your first mate; name the tool and send it.
3. The crewmate puts up a card, such as "Bring 3 secrets from Automic Vault?", naming the command it runs or the file it reads, and why.
4. Tick each secret to keep, then choose **Bring into Secrets**, or **Don't bring**.

Infinitary runs the command or reads the file itself, and keeps only what you tick.
For a file such as a .env file, **Read it** first lists the names it holds.
The crewmate gets names, never a value, and the copy in the other tool stays as it is.
You can pick them in Infinitary's window on the computer where your first mate lives, or on the card on your iPhone or iPad.
When the command needs a key Secrets keeps, such as your vault's unlock key, **Bring into Secrets** asks you to confirm where you choose it, as an Allow does: a phone, Mac or Windows PC needs **Approves secret uses** turned on first.

When the tool is on another of your computers that runs work, name that computer in your request, and a crewmate working there brings from it.
The card still appears on the computer where your first mate lives, with an **On computer** line naming the computer the command runs on.
When you choose **Bring into Secrets**, that computer runs the command and sends only the secrets you ticked, once, over the connection between your computers.
**Read it** sends every value the file holds once, so the card can list their names, and Secrets still keeps only what you tick.
When that command needs a key Secrets keeps, you confirm it the same way, and Infinitary sends the key to that computer for that one run only.

## Move a key from a website

When you make a new key on a site in a task's browser, the crewmate sees that the page shows a key, never the key itself.
It can put up a card that moves the key into Secrets, so you copy nothing.

1. Read the card: it names the site, the page, the words beside the key, the name to keep and why.
2. Choose **Bring into Secrets**, or **Don't bring**.

When you choose, Infinitary reads the key from the page again, and keeps nothing if the page changed.
The crewmate gets the key's name, never the key.
Text typed into a page, such as a card number, a code or a password, never moves this way.
When a site gives its key only through its own Copy button or inside a text box, the crewmate asks you on a card to paste it into Secrets.

## Keys for your integrations

When you sign in to Google, GitHub, GitLab, Bitbucket or an MCP server, or add an MCP server with keys, in Settings → **Integrations**, Infinitary keeps those keys in Secrets.
It keeps the secret of the Google client you set up there too.
Secrets lists them with **Manage in Integrations** in place of Replace and Forget.
A server's key also offers **Copy value**; a sign-in's entry does not.
Infinitary uses them without asking, because signing in, or adding the server with its keys, was your consent.
Your crew cannot see them or ask to use them.
Sign out, or remove the server, in Integrations to forget them.
See [Integrations](/integrations/).

## Use history and backups

**Use history** lists each use: which secrets, the reason, the program, how it was allowed and how it ended, never a value.
When a crewmate's run fails for a reason Infinitary can tell, such as a file it needs that its copy left out, the row says that reason too, never the run's output.
Uses the app makes on its own with a key or sign-in you gave it, such as **Web search** or a decision model, list their newest ten one by one and count older ones on one line a day, with how they ended.
It stays until you delete it, with **Export history** and **Delete history**.

**Backup and restore** has **Save encrypted backup**, which saves an encrypted copy and a separate recovery key.
Keep them apart: anyone with both can read the saved values, and there is no key reset.
On an approving Mac or Windows PC, choose both files and confirm on that computer. The backup stays where you save it.
**Restore from backup** replaces your stored values and clears saved decisions, Always allowed, device approvals and temporary access.

## When your computer cannot confirm you

Some computers have no way to confirm it is you, such as a Linux computer running the AppImage, or a Windows PC without Windows Hello whose account has no password.
There, Secrets still keeps the sign-ins in **Integrations**, but no new use by your crew can be allowed.
A notice at the top of the Secrets section says so, and how to change it, such as installing the .deb, .rpm or Arch package.
On a Linux computer with the .deb, .rpm or Arch package that has no desktop at its own screen, or that you reach through a remote desktop or SSH, the notice names setting up an approving device instead, as described below.
On such a Windows PC, the notice names setting a password in Windows Settings, under Accounts → Sign-in options, where you can set up Windows Hello too.
After each start of Infinitary, it appears once you press OK in Windows Security without typing a password.
**Add secret** and **Move from another tool** are off, and so are **Approves secret uses** in Settings → **Devices** on that computer, **Remove** in **Saved decisions** and **Stop approvals**.
A use a saved decision covers, or whose secrets are all Always allowed, still runs.
If a phone, Mac or Windows PC already approves secret uses, the section names it, and so does each waiting use: allow each use from there, once or for its task, and **Add secret** and **Move from another tool** stay on.
On an approving Mac or Windows PC, you can also choose **Always allow** or **Allow for 10 minutes** when offered, or turn **Always allowed** on or off for a key.
If a linked Mac or Windows PC window is already set up to approve, **Remove** and **Stop approvals** are available again in the first mate’s **Secrets** settings.
After answering the question there, open **Secrets** on the named computer and confirm with its own Touch ID, password or Windows Hello.

For your first approving device, use any computer that controls your first mate and can confirm it’s you. For another device, use a controlling Mac or Windows PC already set up to approve. If none is set up and your first mate’s computer cannot confirm it’s you, any controlling Mac or Windows PC can confirm instead.

1. In Settings → **Devices** on that computer, turn on **Approves secret uses** on the row of the phone, Mac or Windows PC that should approve.
2. When the card appears, check that its code matches the one that device shows.
3. Choose **Confirm and allow** on the card on the computer you are using, which asks for its own Touch ID, Windows Hello or password.

**Activity** then names the computer that confirmed it.

## When Secrets cannot open

If Secrets is still locked when your first mate starts on Linux, a card appears in every window.
Until you unlock it, the crew can’t use saved secrets, sign-ins from Integrations, or Google and MCP keys.
With GNOME Keyring, enter the keyring password on the card, even from another computer.
With KWallet or KeePassXC, unlock the store on the Linux computer itself.
The card disappears from every window as soon as Secrets opens.

If the TPM changes or is cleared, choose **Recover Secrets** on the card or in Settings → Secrets and enter your GNOME Keyring password.
Infinitary locks the keyring to check your password.
A wrong password leaves it locked.
Recovery keeps your values but resets saved permissions, Always allowed and approving devices.
If you forget the password, use KWallet or KeePassXC, or have no usable copy, restore a backup or choose **Start over** in Settings → Secrets. The computer must confirm it’s you. Starting over clears your values. If your computer uses a keyring, Infinitary saves a new recovery copy there. If it’s locked, Infinitary saves the copy the next time it reads Secrets with the keyring open.

If the TPM still opens Secrets but the keyring blocks a replacement, choose **Unlock**, then try again. After a TPM failure on a computer that runs work, sign in to your code host again there.

If your computer's secret store is locked, Secrets shows **Storage locked**, with **Unlock or check again**.
Requests keep waiting until it opens.

If Secrets could not confirm whether a save was kept, it stops until you restart Infinitary: Settings says to restart and offers no **Unlock or check again**, since unlocking cannot bring it back.
After the restart, Secrets keeps the save only if your secret store took it.

On Linux, a secret store with no keyring yet shows **No keyring**, with **Set up keyring**: your system asks, on the Linux computer itself, for the new keyring's password; choose your login password so the keyring opens each time you log in.
If neither a secret store nor the TPM is available, Secrets shows **No secret store**: install GNOME Keyring, or turn on the secret store in KWallet or KeePassXC, then press **Check again**.
A card asking you to add a secret shows the same step in place of **Save secret**.

If your first mate lives on a Linux computer with no screen, the secret store's own prompt has nowhere to show.
Where that store is GNOME Keyring, open **Settings**, then **Secrets** on the computer you control your first mate from: **Set up keyring** asks for a new keyring password twice, and **Unlock** asks for the keyring password.
The password goes to the computer with no screen once and is kept nowhere.
With another secret store, Secrets says that only that computer's own screen opens it.

If Infinitary can no longer read what it kept, Secrets shows **Recovery needed** and allows no use.
**Recovery options** opens **Backup and restore**, to restore from a backup.
**Start over** clears your stored secrets, saved decisions, device approvals and temporary access, and it cannot be undone.
You can confirm **Restore from backup** or **Start over** on an approving Mac or Windows PC if your first mate can still verify its approval. Without that record, you need confirmation on the computer where your first mate lives.

## Signed-in sites

The foot of Secrets lists **Signed-in sites**: the sites you signed in to in a task's browser.
They stay in that computer's browser profile, not in protected storage.
On a computer that keeps no protected secrets, Secrets holds only this list.
See [The crew's browser](/the-crews-browser/#signed-in-sites).

## When your first mate moves

Before moving, check whether your Secrets will go along. When you press **Move now**, confirm once on the computer you’re using.
That can be the computer your first mate leaves, or a Mac or Windows PC set up to approve secret uses. Use Touch ID or your password on a Mac, Windows Hello on Windows, or your password on the Linux computer your first mate leaves.
From another window without approval, you can still move your first mate. Your Secrets stay behind unless the destination already keeps them with its copy.
When you confirm, your Secrets travel sealed so only the new computer can open them.
If that computer's keychain is locked when your first mate starts there, a card there asks you to unlock it and press **Try again**.
Your approving devices go along too, and a Mac your first mate leaves becomes one of them.
Saved choices start empty on the new computer, and every secret asks again until you set it to Always allowed there.
If you do not confirm, your first mate stays where it is.
An older computer, or one that cannot keep them, gets none: your secrets then stay on the computer your first mate leaves, and you add them again on the new one.

A computer that [keeps a copy of your first mate](/your-other-computers/#keep-a-copy-on-another-computer) can keep your secrets too.
Choose **Keep Secrets there** in its **Ready to take over** list in Settings → **Devices**, then confirm on that computer itself.
If your first mate later moves there, or [starts from that copy](/your-other-computers/#take-over), it brings the values along.
If that computer already keeps secrets of its own, a card there asks which set to use.
It brings no saved decisions and no approving devices, so each use asks you again and each phone is set up again.

See also [Your other computers](/your-other-computers/#move-your-first-mate) and [What leaves your computer](/what-leaves-your-computer/#secrets).
