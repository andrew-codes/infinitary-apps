# Personal details on screen

A person who shares, records or streams their screen shows whatever the window draws.
So the window hides the personal details someone watching could use against them: email addresses, network addresses written as numbers (IPv4 and IPv6) and keys in a format a service issues.
Names, computer names, user names, a user name at a computer's local name (`sam@studio-mac.local`), local network names and folder paths stay drawn, since someone watching can do little with them.

## The one list

`src/shared/privateDetails.ts` is the one list of private details the app finds, read by every part that needs one:

- `PrivateDetailFinder` finds what a shared card's page hides (`docs/card-links.md`,
  "The Share panel"):
  paths,
  emails,
  network addresses,
  local network names and the first mate's computers' names,
  keys by `KEY_FORMATS` (`src/shared/keyFormats.ts`),
  and values that follow a sensitive name ("Values found by their name").
  A computer's name is found however its apostrophe is written: macOS names a computer `Sam’s MacBook Pro`, a keyboard types `Sam's MacBook Pro`, and code may write `Sam\'s MacBook Pro`.
  Words an author hides in the Share panel are found the same way (`writtenEitherWay`): with `O'Brien` typed, `O’Brien` is hidden too.
  Task search and the `/feedback` guard read apostrophes and quotes by the same rule (`plainQuotes`, `src/shared/searchText.ts`).
  The Share panel lists the name once however often and whichever way the card writes it, and showing it shows each place as written.
  It reads three patterns run by run (`findRuns`): an email, a local network name and an IPv6 address written short.
  Where one finds nothing, it goes on after the run of characters it read there,
  so a long word of encoded text takes time that grows with its length, not with its square.
  Before its path patterns read the text, it marks each colon and color code inside a web address once (`markAddresses`),
  so a long word of colons and slashes, such as `a:/b` written thousands of times, needs no look back to the word's start from each colon.
- `onScreenDetails` finds what the screen hides, from `ON_SCREEN_PATTERNS`: keys, emails and numbered addresses.
  It reads its email and its IPv6 address written short run by run (`findRuns`), as a card's page does in its own script (`FRAME_PRIVATE_FINDER`),
  so a long word of encoded text with a sign `ON_SCREEN_HINT` names in it, such as a key's prefix, is read in milliseconds.
  Finds that overlap are hidden as one that covers them all, named by the longest: `xai-team@example.com` is an email, though its name reads as a key.
  A shared card joins an email and a key the same way and calls the two a key, since its author can show an email again but never a key.
  Any other finds that overlap there are hidden as one too: a computer's name a path runs into (`/Volumes/Studio Mac`), or a path or a local network name part of which reads as a key.
  Such a detail keeps its own kind, a path first: its author can show it again, and the part that reads as a key stays hidden (`~/Projects/•••••/README.md`, `studio.•••••.local`).
  Paths are not among the screen's patterns, so an email inside a path is hidden while the rest of the path stays drawn.
  `ON_SCREEN_HINT` names a character run every pattern needs, so text without one is skipped unread.
- The `/feedback` guard (`docs/feedback.md`, "The guard") refuses what `onScreenDetails` finds, a user name at a local computer (`SSH_ADDRESS`) and home-folder paths.
- The listing check (`docs/personal-panels.md`, "Listing for others") refuses a public panel or runbook holding a key or a path `PUBLISHED_HOME_PATHS` finds, which reads code as written.

Program output puts a code right before a word with no space between: a terminal's color code, or a line break or tab that code writes as `\n`, `\r` or `\t`.
Each ends in a letter, so the word after it would read as the rest of a longer word.
`AFTER_CODE` (`src/shared/writtenCodes.ts`) says where such a code ends, and every reader of a key, a numbered address or a computer's name takes a word there as a start.
A color code's escape character may stand there as it is, be written out as code writes it (`\u001b[90m`) or be lost (`[90m`).

Every kind the screen hides is found by its form, so the screen needs no list of identifiers from the first mate's computer.

### Values found by their name

A password someone made up has no format to know it by, only the name before it.
`src/shared/namedValues.ts` is the one owner of those names (`SENSITIVE_NAMES`) and of the forms a value follows one in (`NAMED_FORMS`):

- after `:` or `=`, as in `API_KEY=VALUE`, `token: VALUE` or `"password": "VALUE"`, and after `Bearer`;
- as a word of its own after a flag such as `--api-key`, as the next entry of a quoted or YAML list, and after `setenv NAME`;
- as the password inside a connection address.

A crewmate's transcript and the diagnostics hide them (`redactObserveText`, `docs/dev-observe.md`), and so does a shared card, which keeps the name readable.
The other readers above do not look for them, and neither does the window: in a crewmate's words the first mate's computer has already hidden them ("Hidden secrets").

A card is written for people, so there `namedValues` counts less as a value than a transcript does:

- a stand-in such as `$TOKEN`, `${TOKEN}` or `<token>` is none;
- several words after a colon are none when they open with one of a sentence's common words,
  as in `password: the one you chose`,
  or when they follow `session:`,
  `session id:`,
  `auth:` or `authentication:` and no word reads as made up,
  by mixing letters with digits or holding a capital inside it;
- "token" or "header" after "bearer" is none.

What is left may still be ordinary text,
as in `credential: reads devices`,
so the Share panel tells the author what each may be,
shows its words and lets them show it on the page (`FoundDetail.named`).
A part of it in a known key format stays hidden even then.
A whole path, email, address or computer's name after a sensitive name keeps its own kind.
A name that leads no value does not end the reading: a later name on its line is read too.
In a card's style a value is hidden only inside a string or a comment, so its rules still draw.
A card's script is never searched, since its words stay out of the copy (`docs/card-links.md`, "The copy").

A name and a value in separate elements, such as a table's two cells or a label in bold, are not found, and neither is the same value written again without its name.

### Where a path starts

- After a space, a quote, an opening bracket or a sign such as `=`, and never inside a word.
- After a colon: a label's (`Log:/Users/sam/run.log`), a computer's (`studio:/Users/sam/notes.md`) or the one before each next folder of a list such as PATH.
  The words before the colon stay readable.
- A colon inside a web address starts none, so the address's port, path and query stay readable: `https://example.com:8443/photos/new`.
  Only a home folder does there (`:/Users/sam`, `:/home/sam`, `:~/notes`), since it names a person.
- After a terminal's color code, or a line break or tab written as code writes it: `Saved to\n/Users/sam/notes.md`.
  Before anything but a path's own start, `\n` may open a Windows folder's name (`C:\notes`), so there it is read as written.
- A color code inside a web address, such as the one before a port a development server prints in bold, starts only a home folder, as a colon does there.
- A script's pattern after a colon, as in `{ dark:/night/.test(name) }`, is no path: code a card shows stays readable.
- A Windows path starts at its drive, and its slashes may lean either way, be doubled as code writes them, or mix: `C:\Users\sam`, `C:/Users/sam`, `C:\\Users\\sam`.
- A slash JSON writes as `\/` reads as a plain one, so `\/Users\/sam\/notes.md` is a path and `https:\/\/example.com\/photos\/new` a web address.
  JSON writes every slash that way, so a word holding a plain slash too, such as the script's pattern `/^\/api\/orders/`, is read as it stands.
- A network share's path starts at its computer:
  `\\nas\team\notes.md`,
  the same doubled as code writes it,
  `//nas/team/notes.md`,
  or an address opening with `smb://`, `cifs://`, `afp://` or `nfs://`.
  Written with slashes, a computer's name with a dot is a web address without its scheme (`//cdn.example.com/app.js`), unless it is a local network name or a numbered address.

### Where a path ends

A shared card hides a path whole and leaves the words after it readable, as far as their form tells the two apart (`pathNames`, `src/shared/privateDetails.ts`).

- A folder's name is closed by the slash after it, so it may hold single spaces and nearly any sign:
  `~/Projects/shop (old)/notes.md`,
  `~/keys/a=b/notes.md`,
  `C:\Program Files (x86)\Shop\notes.md`.
- A folder's name never runs across what a sentence or a command puts after a path:
  punctuation before a space,
  a bracket that opens in a later word and does not close,
  an arrow or a dash standing alone,
  `&&` or the next path.
- A color code inside a path stays in it, as a tool prints a folder and its file in two colors.
  One beside a space, or before a sentence's sign, ends the path, so the words after a colored path stay readable.
- Nothing closes the last name, so it ends at its first space: of `~/Downloads/shop plan.pdf`, ` plan.pdf` stays readable.
- Where a sentence goes on to a later slash with none of those between, the words up to it read as a folder's name and are hidden too, as in `~/shop and docs/plan.md`.
  A Windows path goes on that way only to a slash that leans as its first one does, so of `C:\shop and docs/plan.md` the words after `shop` stay readable.
- A folder's name that holds a comma before a space (`Smith, John`), a quote, `<`, `>`, `|` or `?`, or that opens with a bracket it never closes, is read only up to there.
- A path from the root holds two names at least, the first in plain letters, so maths and code such as `f(x)/g(x)` are no paths.
  A Windows path needs one name or none (`C:\`).

The Share panel's preview shows what is hidden, and its author can hide more words or show a detail again.

## Bars

While details are hidden, each one sits under a bar: the `inf-private` CSS Custom Highlight (`src/renderer/src/app/private.css`), drawn in `--fg-3` over transparent words.
The bar changes only the drawing, never the markup, so copying, selecting and screen readers keep the real words.
A figure's text (SVG) draws its fill whatever a highlight's color says, so the figure's text element holding a hidden detail (its `<text>`, or the `<tspan>` the detail sits in) also carries `data-inf-private-figure`, which draws none of that element's words until the detail shows.
The bars sit above Find's own highlights.

`privateOnScreen.ts` reads the window: the shell, Settings, the rails and the card overlay.
Each card's page and each panel reads its own document the same way, through the frame bridge (`FRAME_PRIVATE_SCRIPT`, `src/shared/plugins/framePrivateScript.ts`), from the same patterns.
Both read a change to the page in a `MutationObserver` callback, which runs before the next frame is drawn, so no frame shows a detail that just arrived.

A desktop window's frame is born hiding: its document carries `data-inf-private` from its first words, before the host says anything.
The host's `theme` message then carries the window's choice and the words its labels say (`FramePrivacy`).
A frame born without the attribute, such as a shared card's public page or a phone's card, hides nothing.

## Showing a detail

Pointing at a bar shows a label saying what it hides, such as "Hidden email address.
Click to show it."
A click shows those words everywhere the window draws them, and does nothing else.
A click shows them only when its press went down and came up on that bar.
A bar that moves under the pointer after the release, as a card settles once a press lets go, takes no click from the control that was pressed (`tests/browser/private-detail-press.test.ts`).
The keyboard's focus on a control holding a hidden detail says what it holds, and Enter shows it before the control acts.
The control is the focused element, or the row a list lights while it keeps the focus itself (`aria-activedescendant`); with nothing focused, Enter shows nothing.
Every Esc hides every detail shown again, in the window and in every page.
While a shown detail is still drawn in the window or any of its pages, Esc does nothing else; once every shown detail has left the screen, Esc also goes on to close the topmost thing (`docs/keyboard.md`).
A page tells the window whether it draws a shown detail (`private-shown`) and that Esc was pressed in it (`private-hide`); the window's `FramePrivacy.hidden` count moves on every Esc, and each page hides its own as it moves, and `FramePrivacy.shown` tells each page whether a shown detail is drawn anywhere, so its Esc is taken too.
Turning the switch off again hides every shown detail and secret too.

A field holding a detail, such as the message box with an email typed in, draws dots until it has the focus.

## Hidden secrets

The first mate's computer hides the secrets in a crewmate's words before any window gets them (`docs/dev-observe.md`,
"Redaction"),
so the window has only a mark there,
such as `[redacted credential]`.
The Crewmate tab and a task's saved reports in its record draw each mark as a bar like a personal detail's, one width whatever the secret's length.
The mark stays in the bar for copying, Find and screen readers until the value shows.
In a crewmate's own words the bar stands inside their bold, code and lists (`SaidText`, `src/renderer/src/cards/SaidText.tsx`).

A window learns where the marks stand and what each is, never its value:

- a crewmate's lines, live words and whole results carry `hidden` beside each text: a mark's place, its kind (`secret`, or `key` for a format a service issues) and `ref`, an opaque name;
- a task's record lists the marks of its saved reports (`hiddenInReports`), each by its report and place.

`ref` is a keyed digest of the value (`secretRef`,
`src/core/tasks/hiddenSecrets.ts`) whose key is made at each start and never written down,
so equal secrets share a name and the name tells nothing about the value.

### Showing a secret

Pointing at a bar says "Hidden secret.
Click to show it.", or "Hidden key." for a key in a known format.
Each bar is a button: Tab reaches it, and Enter, Space or a click that starts and ends on it asks for that one value (`inf:tasks:secret`).
On a report's line in the record, which is a button itself, each Enter shows the line's first hidden secret, and once none is hidden Enter opens the line.
The first mate's computer reads the crewmate's saved session again, from its own copy for a crewmate that ran on another computer, and answers only the window that asked.
It keeps, stores and logs nothing of the answer.
The window shows the value everywhere it draws that secret, and holds it only until Esc.

Only the app's own Crewmate tab and task record ask: a card, a panel, a phone, a paired browser and the command line cannot.
The first mate's computer refuses the request from a phone or a paired browser itself (`askerOf`), and a window in a browser draws the marker words instead of a bar (`drawsSecretBars`).

`privateOnScreen.ts` owns what is shown for both kinds, so every Esc hides secrets and details alike, as "Showing a detail" says.
**Show personal details** shows no secret: each waits for its own press whatever the switch says, and Esc hides a shown one while the switch is on too.

### In a saved report

A report is stored already hidden, so its value is found again in the crewmate's session (`ReportSecrets`).
A text there counts only when hiding its secrets gives exactly the whole saved report: a tool call's argument, a text a shell command quotes, or the crewmate's own words.
When several count, a value shows only if they all agree on it.

With no such text, no session or two different values, the bar becomes a dashed outline that reads "Hidden secret.
Its value is no longer kept." and shows nothing.
Every Esc turns it back to a bar, so a later press asks again.

### Older versions

A window whose first mate's computer runs an older version gets no marks and draws the marker words; an older window beside a newer first mate's computer ignores the marks and draws them too.

### What is checked

`src/core/observe/hiddenText.property.test.ts` puts every hidden piece back over generated texts and gets the original.
`src/core/tasks/hiddenSecrets.property.test.ts` reads generated sessions as a window does and finds no value in any answer but the one asked for.

## Stand-ins

Where hidden details must be told apart, such as two Subscriptions rows each named by an email, each draws a stand-in: Email 1, Email 2, Address 1, Key 1 (`PrivateText`).
A detail keeps its number for the window's whole run, in the order the window first drew it.
The real words sit beside the stand-in for screen readers, and a click shows them.
A native list's options, which no bar can cover, draw stand-ins too (`withStandIns`).

## Words the system draws

Words this computer hands the system to draw outside the window carry no detail the window hides while it hides them: each email, numbered network address and key becomes words saying what it was, such as "[hidden email address]" (`withoutPrivateDetails`, `src/shared/privateOutside.ts`).
They pass through one place in the main process (`src/main/host/outsideWords.ts`): every notification this computer posts, its title, subtitle and body, the asks-to-use-this-computer notification with Allow and Not now among them, and the reason a Touch ID, password or Windows Hello prompt shows.
A Linux polkit prompt shows the installed policy's own words, never a reason from the app.
They follow the window's look as it is drawn (`privateDetailsShown`); before the look is read, and in a program with no window, they hide.

## The switch

Settings → General → **Show personal details** is off from the start.
Command search's **Show or hide personal details**, ⌥⌘S, turns it on or off.
It is kept in the window's look (`privateDetailsShown`, missing meaning hidden), as the ambient music switch is, so a computer controlling another keeps its own.
Nothing stored or sent to a model changes: the switch changes only what the screen draws.

## What it does not cover

- Pictures: text inside a picture stays as drawn, and the switch's description says so.
- The phone apps, which have no bars and draw a hidden secret's marker words, as a paired browser does (`docs/browser-door.md`).
- A hidden secret anywhere but the Crewmate tab and a task's saved reports: Observe, other Activity lines, cards and panels draw the marker words.
- A detail split across two text nodes, such as an email with part of it in bold.
- A key, an address or a computer's name with a color code in its middle, as a search colors its match.
- Text in an attribute a person reads only on pointing, such as a `title`.
- Selected text, which draws in the selection's own colors.
- A list box (`select`) or an editable region (`contenteditable`) in a card's page or a panel, which draws neither bars nor dots; the window's own lists use stand-ins.
- A PDF's pages in the file viewer, which draw on a canvas.
