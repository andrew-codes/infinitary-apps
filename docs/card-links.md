# Cards shared as links

A card shared as a link opens on the web at `https://share.getinfinitary.com/c/<id>/<code>#<key>`, or at `/c/<id>#<key>` while the link has no preview of its own ("Preview in posts and chats").
Whoever has the link sees the card drawn as the app draws it, votes on its options and buttons, and leaves notes on its words, parts and pictures, live with everyone else on the link.
There are no accounts and no permissions: the link is the access.
This page owns the web page and the app's side, where a card is shared from; the share service that keeps the sealed card, votes and notes lives in the `infinitary-infra` repository (its `docs/share-service.md` is the contract the page follows).
The page is `src/share-page/`, the app's side `src/core/cardLinks/` and `src/renderer/src/cards/share/`; what the page shares with the app is `src/shared/share/` and `src/shared/plugins/frameVoteScript.ts`.

## Sealed in the browser

The part after `#` is the link's 32-byte key; browsers never send it, so the service never sees it (`src/shared/share/sealing.ts`).
HKDF-SHA256 turns it into four keys: AES-256-GCM keys for the card, for notes and for the author's shown decision, and an HMAC key for votes.
A fifth,
16 bytes under the label `preview`,
is the code in the link's address (`previewCode`,
`src/core/cardLinks/linkPreview.ts`);
it opens the link's preview and nothing else,
and the page reads the address with or without it (`readShareLink`,
`src/shared/share/sharedCard.ts`).
The page reads the sealed card (`GET /v1/links/:id/card`), opens it with the card key and checks it against `sharedCardSchema` (`src/shared/share/sharedCard.ts`): the card's title, its author's typed name, its language and width, the body's markup as the frame draws it, the card stylesheet at the moment of sharing, and its buttons.
A link without a whole key shows "This link is incomplete"; a key that does not open the card shows "This link does not open".

A note is sealed whole with the note key: its words, the name its writer typed, where it points and the card version it was written on.
A vote is two digests: the question's and the option's, HMACs of the question's name and the option's value (`voteDigests`).
A question that takes several answers is a question per option, so each tick is its own vote; the card's buttons are one question.
The service counts digests and relays sealed notes; it reads neither.

## The card's frame

The card is a stranger's page.
It runs in an `<iframe sandbox="allow-scripts">` loaded from a second address, `https://share-frame.getinfinitary.com/frame.html`, whose only job is to write the document the page hands it (`src/share-page/frame.html`).
It asks for that document only once it has loaded itself:
a document written while Firefox still reads `frame.html` hears `DOMContentLoaded` twice,
so the card's vote script would start twice and list a select's options twice.
A late end of `frame.html` therefore delays the card instead.
The page builds that document with the app's own `buildFrameDocument` and bridge, so the card draws exactly as in the app, under the policy `shareFrameCsp` (`src/shared/share/shareFrame.ts`): nothing loads from anywhere, typefaces and pictures ride inside the document as `data:` addresses, and only the scripts it names by hash run.
The frame's own policy (`_headers`, written by `scripts/build-share-page.ts`) is the outer bound, and the page's policy lets the frame show only `frame.html`, so a card that navigates its frame anywhere else is refused.
The sandbox gives the card no storage, forms, popups or downloads, and the `allow` attribute refuses every browser feature it could ask for.
A resource hint such as `<link rel="preconnect">` opens a connection that no content policy governs, so the page takes every `<link>` out of the card's markup before framing it, with the places that hide one from that search yet give one to the frame: `noscript` and `template` elements, which draw nothing in a frame that never runs the card's scripts, and `srcdoc` documents, cleaned the same way.
Markup can parse into another tree once written out and read again, so the clean parses as a whole document, as the frame does, and repeats until a pass gives back exactly what it read; markup that has not settled after four passes opens the damaged-link page.
A card stylesheet holding `</style` is refused, since it would let markup past that cleaning.
`frame.html` is served with `X-DNS-Prefetch-Control: off` and `Connection-Allowlist: ()`.

The page holds the key, the viewer's key, names and the note box.
The frame hears only the bridge's messages and the vote state: counts, words to draw and where notes point.
The line under a vote in the frame says "Your vote counts." and never names who; the page's own "What would you do?" line names the person.
Every typing field in the card is read-only, so nothing a person types goes inside the frame.
A request a card's script makes through the bridge is refused.

### Links

A press on a link in the card asks first: the page shows the whole address, says the author wrote it and nobody checked where it goes, and opens it in a new window only after Open (`src/share-page/links.ts`).
Open is offered only for an https address that is not on the viewer's own computer or phone; any other address shows "This address cannot be opened" with Cancel alone, and nothing opens.
An address is on the viewer's own computer or phone when its host is `localhost` or a name under `.localhost`, or an IPv4 address in `127.0.0.0/8` or `0.0.0.0/8` written alone or inside IPv6 (`::a.b.c.d`, `::ffff:a.b.c.d`), which takes in `::1` and `::`; dots at the end of a host change nothing.
The page reads the address as the browser does, so a host spelled as a whole number, in hex or octal, shortened, with escapes or in capitals is read in its one written form.
A name that a resolver answers with a loopback address is not known before the link opens, so the page cannot refuse it.
Made with Infinitary at the foot of every page is the page's own link, so it opens `https://getinfinitary.com/` in a new window without asking, with no opener and no referrer.

### Where a card's own scripts run

`tests/share-page/containment.spec.ts` measures, in Chromium, Firefox and WebKit, whether a framed card with its scripts on can reach another site.
The frame's policy stops every request a script makes, but every engine lets the card open a WebRTC connection, which can carry what the card read to a server it names, and no content policy closes it.
So a card that carries scripts of its own is never drawn on the page: the page shows only a warning that the card cannot be shown on the web and why.
The app's own scripts - the bridge, the vote script and the one that keeps a press on it - run everywhere.

## Votes

`FRAME_VOTE_SCRIPT` runs inside the frame beside the bridge; the app's own view of a shared card runs `FRAME_VOTE_AUTHOR_SCRIPT`, which only draws counts ("What came in from the link").
It finds the card's questions (radio groups, checkbox groups and selects), tells the page about them, and turns a press on an option into a vote message; the option itself changes only when the page's next state says so.
The page draws each question's state into the card: a share bar and a count beside each option, which option is this browser's, and a line under the question.

A person sees how a question's votes split only once they voted on it; before that, only how many voted (the captain's answer "After they vote" on question 3).
Pressing an option votes for it; pressing it again takes the vote back.
Once the author decides, voting closes and everyone sees the author's words when they chose to show them; a person who voted on a question still sees its split, and one who did not sees how many voted.
Notes, replies and places on pictures stay open until the link ends.
The card's buttons become "What would you do?" at the card's foot, a ballot's rows above the note box: each is a vote, never an action, and a press with words in the box posts them as a note, as a card's button carries its field's words in the app.
Once a person voted, each row shows its count and a bar behind it as long as its share of the votes.

One vote per browser, not per person: each browser keeps a random key per link (`src/share-page/viewer.ts`), which the service counts votes under.
A name is optional, typed once and kept in that browser; without one a person is "Guest 6", and a typed name always reads "(name not checked)".
The page draws every typed name, the author's or a viewer's, without Unicode's direction controls, with line and paragraph separators as spaces, and in its own `<bdi>` (`src/share-page/names.ts`): the name lays out in its own direction and never turns the words beside it around, "(name not checked)" included.
A name left with nothing reads as one never typed.

### A press while others vote and write

Another person's vote or note can arrive while a press is under way:
a first note opens the notes column,
which narrows or moves the card,
and each vote draws the counts,
the lines and the ballot's rows again.
Every browser then clicks only what holds both ends of the press, or nothing, so the press would be lost.

- **On the card.**
  A press let go where its option, chart mark or line button stood acts on that one, once, and the browser's own click for it is dropped (`src/share-page/pressKept.ts`).
  A finger's click can land on the page instead, where a ballot button came to stand under it; the page drops a tap it never heard go down (`src/share-page/strayTap.ts`).
  A press slid off before it is let go stays a change of mind and votes for nothing.
- **On the page.**
  What others send is drawn once the press is over, at most five seconds after it began (`src/share-page/pressHold.ts`), so the ballot's rows, the note box and the notes stay under it.

The card cannot be held back the same way: it runs apart from the page, which hears of a press in it only afterwards.
`tests/share-page/press.spec.ts` presses each kind of thing that votes while a first note and a vote arrive.

## Notes

The page draws the card as a card with a thread is drawn in the app (the design skill's `components/cards/CardThread.prompt.md`).
Before the first note there are no notes; from 760 px they then sit beside the card's body in the same box, as its thread, with the note box and the card's buttons moved under them.
Collapse folds them back into the card: the note box returns to the card's foot with the newest note's line above it, which opens them again, and so does any new note.
Below 760 px the card's head switches its body for its notes in place (Card, Notes · N), and the note box stays at the card's foot; only the viewer's own note turns the card to its notes.
A note points at selected words, a part picked with Point at, or a place marked on a picture, through the same targets the app's own notes use (`frameAnnotationScript`); the card lights each note's place.
Point at is the outline pointer button in the card's head, as in the app; it turns a card showing its notes back to its body.
Selected words offer Copy and Annotate under them, as in the app, and Enter or Tab in the card annotates too; Copy shows only for words under 240 characters, since the frame sends no more of a selection.
A place on a picture is a dragged box or a pressed spot, or from the keyboard: the arrow keys move a box, Shift with them sizes it and Enter writes the note.
Replies are flat: a reply answers a note, never another reply.
A person may delete their own notes.
After the author updates the card, a note whose part changed moves under "On an earlier version".
A note's words, and every name, are drawn as text, never as markup.

The note box works as a card's reply field does in the app (`src/share-page/noteBox.ts`): one pill a line tall at rest, growing a line at a time to five lines, then scrolling.
Where a phone's narrow box wraps its placeholder, the empty pill takes the placeholder's lines, so the words saying who sees a note are never cut.
On a computer Enter posts and Shift or Option with Enter adds a line, from the app's own Enter table (`src/shared/enterKeys.ts`, `docs/composer.md` "Keys"); on a touch screen Return adds a line, as in the phone apps, and Post or Cmd+Return posts.
The card's foot, under a hairline, reads top to bottom: the question with the votes' line at its end, the card's buttons as a ballot's rows, what a voter may do next (Add your name, Say why, Take it back), the field, and one row with the optional name at its start and Post at its end, drawn as the app's Chat with its speech bubble and ⏎ (left off on a touch screen), lit once there are words.
A card with no buttons keeps only the field and that row.
A part's quote above the field stays one line and keeps the box inside the card.
Post with nothing typed puts the caret in the field, and the caret stays there through a post.
An Enter pressed again while a note is on its way posts nothing more.

## The bot check, limits and Report

Before a browser's first vote or note, and before a report, Cloudflare Turnstile checks that a person is there (`src/share-page/turnstile.ts`); its script loads only then, so a page that is only read loads nothing from anyone else.
Turnstile runs in a frame of its own, `check.html` at the card frame's address, never in the page: its script can read the address of the page it runs in, and the page's address carries the link's key after `#`.
The check frame's address carries only the page's language, it hears nothing from the page, and it sends the page only the check's token or that the check failed, to the page's address alone; its policy (`_headers`) lets it load and connect only to Turnstile.
The published page uses the Turnstile widget made for `share-frame.getinfinitary.com` alone, in managed mode; its public site key is `TURNSTILE_SITE` in `scripts/build-share-page.ts`, and its secret key is kept only by the share service and in Infinitary's Secrets as `share-turnstile-secret`, never in this repository.
Cloudflare refuses that widget on any other address, so a build for other addresses passes its own key with `--turnstile-site`, such as Cloudflare's public test keys.
When the check fails, cannot load or has no site key, the page says nothing was sent; a note's words stay in its box until the service takes the note.
The service holds every limit (docs/share-service.md there): the page says what each refusal means.
Report sends the link's key and a reason, so the person who judges it can open the page; reports from three networks pause the link.

## States

| State | When | What the page shows |
| --- | --- | --- |
| Incomplete | The link has no whole key | "This link is incomplete" |
| Does not open | The key does not open the card | "This link does not open" |
| Ended | The author ended it, or its days passed | "This link has ended" |
| Paused | Reports paused it | "This page is paused" |
| Unavailable | The service does not answer | "This card cannot be shown now" and Try again |
| Updated | The author pressed Update link | The new version and a line saying so |
| Decided | The author decided | Voting closed, and what was decided if shown |

A live connection the service closes for a limit says which limit, and Reconnect where reconnecting helps.
An open page sends the bare text `ping` each 30 seconds to keep its connection, which the service answers with `pong` without counting it as a message (`src/share-page/service.ts`).

## What is counted

The share service counts new links and viewers, tied to no one (its own `docs/share-service.md`, "What it sends").
The page's read of the card carries `Share-First-Open: 1` only when this browser kept no key for the link (`keptViewerKey`, `src/share-page/viewer.ts`), so a browser counts once per link until its storage is cleared.
The page makes and keeps the key only once the card opens, so a link that is gone or damaged leaves nothing in the browser, and its next open still counts.
A browser that keeps nothing counts on every visit, and a private window, another browser and the author's own browser each count too.
With Diagnostics on, the first mate's computer also records `card_link_created` each time Create link makes a link, whichever window or phone pressed it (`CardLinksDeps.created`), with only the app version and the install ID (`docs/sharing.md`, "The events"): never the link, its fingerprint, its length or anything of the card.
A press for a card that already has a link, a refused press and Update link record nothing.
The service keeps each link's creation time beside its fingerprint's digest, so a `card_link_created` could be lined up with a link by time; that trade lets shares count per install, the unit active first mates are counted in.

## Sharing from the app

Share sits in a card's ⋯ menu, after Find in this card, between Point at and Maximize in its corner, on open and past cards alike, and the `cards.share` command, ⇧⌘S (Ctrl+Shift+S on Linux and Windows) or chosen by name, does the same for the shown card; when the share service takes no links, or the card offers no Share, it opens the card's menu instead, whose disabled row says why.
Either opens the Share panel; only the panel's Create link, and Update link on a card already shared, send any part of a card.
The first mate's computer builds and seals the copy and talks to the share service (`CardLinks`, `src/core/cardLinks/cardLinks.ts`), whichever window asked; a window on another computer sends only the card's id, the author's choices and the card stylesheet it draws with.
Sends go one at a time, so two windows pressing at once make one link.

### Which cards offer Share

A card offers Share unless the app raised it, or a button of it signs in, pays, opens a secret or grants a consent: a write request, a sign-in or private-site opening, a browser hand-off, a required action, a consent its task keeps on it, or a host step in `UNSHAREABLE_HOST_OPS` (`cardShareable`, `src/shared/cardLinks.ts`).
The menu holds no Share while the administrator's `disableCardSharing` is on (docs/managed-policy.md), only Find in this card; while the share service says it takes no links, the menu holds one disabled row saying so in place of Share.
A past card's buttons reach the window without their effects, so the first mate's computer judges a past card from its kept card as the menu opens.
Sharing opens to alpha builds before stable builds:
`GET /v1/status` answering `{ "open": true }` opens it to a build whose version is an alpha (`isAlphaVersion`),
and a stable build also needs `"stable": true` in the same answer,
so the service opens it to stable builds without a new release;
`"open": false` closes it to every build (`ShareServiceClient.status`).
`"previews": true` in the same answer says a link may take a preview of its own; without it neither the panel nor a phone offers one.
The menu asks the service whether it is open only as it opens, for Find or for Share alike, at most once in ten minutes (`GET /v1/status`, which carries nothing of the card), so a person who never opens a card's menu sends nothing; ⌘F finds without opening it.

### The Share panel

The panel shows, top to bottom:

1. The finished page: the copy's markup under the card stylesheet, in a card frame (`sandbox="allow-scripts"`, never the window's origin, as decision D-9 in `docs/architecture.md` says) whose policy runs the frame's own bridge and none of the card's scripts.
   A card that carries scripts of its own says first that the web shows only the warning page ("Where a card's own scripts run"), by the page's own test, `cardCarriesScripts`.
2. Words to hide: words selected in the page and pressed Hide selected words, or typed.
   They are hidden everywhere they appear as `•••••`, in any case and however their apostrophes and quotes are written (`docs/private-details.md`, "The one list").
   The frame's bridge reports the selected words as it reports a note's words in the app (`annotate`), and the panel reads nothing else from the frame.
   The page's wrapper is one marked part around the whole page, so words selected anywhere, the title and a plain-text card's words included, are reported.
   Tab or Enter on selected words moves focus to Hide selected words, and clearing the selection (`selection-cleared`) leaves nothing to hide.
3. Private details found, each hidden until the author shows it: file paths, the names of the first mate's computers and of their user, email addresses and network addresses.
   Keys and tokens in a format the app knows (`KEY_FORMATS`, `src/shared/keyFormats.ts`) are never shown.
   A value that follows a sensitive name,
   as in `API_KEY=VALUE`,
   `token: VALUE` or `--api-key VALUE`,
   is listed as Possible password or key with its words,
   and can be shown again,
   since it may be ordinary text (`docs/private-details.md`,
   "Values found by their name").
   A file path or a local network name is hidden whole even when part of it reads as a key; the panel lists it with that part as `•••••`, and showing it leaves that part hidden.
   Where a path starts and ends, and which signs its folders' names may hold, is in `docs/private-details.md`, "Where a path starts" and "Where a path ends".
   The finder is the app's one list of private details (`PrivateDetailFinder`, `docs/private-details.md`).
4. Pictures, each of which can be left out; text inside a picture is not found, and the panel says so.
5. The name people see, optional and never checked.
6. Preview in posts and chats, while the service takes previews ("Preview in posts and chats").
7. What is never sent:
   the thread,
   earlier versions,
   the task,
   project and model,
   the author's answer,
   attached files,
   which the page names only,
   and recordings and sounds,
   whose still picture the page shows.
8. How long the link lasts, and the free links in use, without a limit when the service counts none ("The allowance"); in the first week, the smaller allowance and when it grows.
   The Link lasts list keeps the lengths past the first week's allowance, unavailable and naming the day the week ends, or saying they open after the first week before the first link has started it (`ShareDaysSelect`).

Each choice builds the preview again; none sends.
The preview carries the card's version it was built from, and each press sends it back: a card revised while the panel was open is refused as changed, sending nothing, and the panel draws the page again.
After Create link the panel offers Copy link, End link, Show what I decide, and Update link once the card was revised, a choice changed or the link's preview is not the one the switch asks for.

### The copy

`cardCopy` (`src/core/cardLinks/cardCopy.ts`) walks the body's markup as the card frame draws it (`cardBodyMarkup` of the worded body) and changes only what must not leave:

- Comments are dropped; every text, attribute and the title has private details and hidden words replaced.
- The words of a card's own scripts are left out,
  since none runs in the preview or on the page:
  each script element and `on…` attribute stays,
  empty,
  so the page still shows its warning ("Where a card's own scripts run").
- A picture the card keeps, or one its markup already carries as a `data:` address - an image's address or a style's `url()` - is listed under Pictures and carried inside the copy as a `data:` address without its hidden metadata (`withoutMetadata`, `src/core/cardLinks/pictureMetadata.ts`), or removed when left out; its bytes are never searched for private details or hidden words.
  Its parts are copied, never decoded: EXIF, XMP, text chunks, comments and anything after the picture's own end, such as a phone's second image or motion-photo video, go; colour profiles stay, and of the EXIF only the orientation, written fresh, so a phone photo stands as it does in the app.
  A picture in a format the app cannot clean is removed.
- Every other address at the app's own scheme - a recording,
  a sound,
  a data file,
  a code library,
  a binary file,
  a log - is emptied,
  whole or inside a style;
  the page serves the design system's typefaces from its own `fonts` path.
- Live data is not read again: the copy is the markup as it stands when shared.

The envelope is checked against `sharedCardSchema` and sealed with a new 32-byte link key before it leaves.

### Preview in posts and chats

A post or chat that shows a link asks the service for the link's address, without the key, and draws the picture and title it answers.
The service cannot open the card, so the app sends it a preview apart from the card: a picture of 1200 x 630, a title, a title for X, and a description.
X lays its title over the picture, so that one says what to do with the card, which the picture does not say; the description is the number of choices and the closing day.
The words say who shared the card,
whether it wants input,
is one to read or shows a view before and after,
how many choices it holds and until when the link is open,
in the card's language (`postWords`,
`src/core/cardLinks/linkPreview.ts`).
A post takes its title's direction from the first letter, so an Arabic title that opens with a Latin name is led by a right-to-left mark (`ledRightToLeft`).
No word or picture of the card is in them, and no vote count.
They are read from the finished copy, so a choice left out of it is not counted, and a name holding a word the author hid reads "Someone".

The first mate's computer draws the picture (`src/main/linkPreview/`):
the dark eclipse,
the Infinitary mark and the words,
in a hidden window with no network that answers only the eclipse and the app's own typeface.
Long names shrink to fit, no text is under 44 px, the lower left stays clear for the label some apps lay there, and Arabic reads right to left.
A host with no window to draw in offers no preview.

The section in the panel holds the switch,
the picture and title exactly as they will be sent,
and a sentence saying that anyone who sees the link sees them,
that apps may keep them,
and that our server can read them.
The switch starts on and keeps the person's last choice for every next link (`CardLinkStore.previewsOn`).
Turned off, for a card that runs scripts, or when the picture could not be drawn, the section shows Sealed, the picture and words the service shows for every link without a preview, and says why.

A shared card's link can still hold a preview that the switch, the card or a failed drawing would now take away.
The section then says only that, since the other sentences become true at Update link (`postsOwed`).

A press names the preview its panel showed (`ShareLook.post`).
A press can come before the picture has caught up with the choices, such as right after a name is typed.
It then waits for that picture, three seconds at most, and sends the choices the panel then shows.
`settled` in `useSharePosts` holds that wait, and `settledPost` does in each phone's Share sheet.
`CardLinks.postToSend` sends that one only while the switch is on and the copy being sent still gives the very words it was drawn from; anything else sends none.
So with the switch off nothing the service can read leaves, whatever the order of presses (`linkPreview.sends.bounded.test.ts`).
The preview is sealed under the code in the link's address, which the service does not keep: it can open the preview only while it answers a request for that address.
Create link never fails for a preview, and answers with the link after three seconds at most while the preview follows.
Update link replaces or removes the preview before the card, so a failure in between never leaves an older preview beside a newer card.
A link made before previews has none; Update link adds one, and the panel says to copy the link again, since its address then carries the code.
End link deletes the preview with the rest, though an app that already showed it may keep its own copy.

### The first mate's fingerprint

The service limits links per sharer by a fingerprint, never by an account.
On the first share the app derives it one way, HKDF-SHA256 over the private half of the home's identity key (`devices/home-key.pem`, made then if missing, opening no connection), and keeps it in `firstmate.db` (`src/core/cardLinks/fingerprint.ts`).
The saved one wins; a missing one is derived again, so losing either the key or the saved fingerprint alone never changes it.

### The allowance

Free sharing allows 10 open links of up to 30 days; in the first week after the first link, 3 links of up to 7 days (`CARD_LINK_ALLOWANCE`, `CARD_LINK_FIRST_WEEK`).
The service holds the limits and offers no read of a sharer's allowance,
so the app keeps a copy:
it shows it,
and Create link refuses at 10 open links on the app's own count before asking the service,
which refuses past its own limits too.
The first week's 3 links are the service's alone to refuse:
past them Create link sends the sealed copy,
and the service refuses a free first mate's without keeping it,
so the panel says every free link is in use.

The service may count no open links for one sharer, and only its answer to a new link says so: `openLinks`, the open links that sharer may have, or null for no count.
The app keeps the newest answer's word beside its share fingerprint (`CardLinkStore.countLifted`).
While that word is null,
Create link holds no count and no first week,
so a link may last up to 30 days from the start,
and the Share panel and the phones' Share sheets say the links in use without a limit (`CardLinkAllowance.unlimited`).
A number, an answer without the field or a refusal for too many open links puts the app's own 10 back; any other refusal, or a service that cannot be reached, says nothing about the count and changes nothing.
Because only a new link's answer lifts the count,
a first mate the service has not told yet sees the free allowance,
its first week included,
until its next link;
one already at 10 open links ends one first.

### Update, decide and end

Update link seals the card's present version under the same key and replaces the copy; the page says it was updated.
When the author answers the card, the app tells the service that the card was decided, which closes voting; with Show what I decide on, it also sends the label of the choice, with the link's hidden words and private details hidden as in its copy, sealed under the decision key.
A link made for a card already answered closes voting from the start.
A decision the service could not take is kept and told again on the next call that reaches it.
Turning the switch on after deciding sends the decision then; the service keeps a shown decision, so turning it off later does not take it back from the page.
End link deletes the copy, its preview, votes and notes from the service; a link the service already ended counts as ended.

### Open links

Settings → General lists every open link under Card links, below Sharing, with Copy link and End link.
Reset Infinitary ends every open link first, and its question says how many; a link the service cannot be reached to end lasts until its days pass.
Purge task data ends the links of the cards it removes.
The links, their owner keys and link keys are kept in `firstmate.db` (docs/saved-data-compatibility.md, "Card links"); a link past its days is forgotten.

### What came in from the link

A shared card in the app shows how many votes and notes its link has, in words just before its ⋯ menu; pressing it opens From the link, a view beside the card, or over the window's edge where the window has no room beside it.
The card's own frame draws a count beside each option and the card's buttons a count beside their label, and nothing is ever picked for the person.
From the link lists every vote with the names of its voters, every note with its place on the card, its replies, Use in my reply and Remove, and what sits on an earlier version.
It works on open and past cards and in every window; `cards.link-input` opens it from the keyboard.

The app keeps an owner socket open for each link, made when the link is made, on start, when the computer wakes and after a dropped connection, and reads the service as the link's owner, `GET /v1/links/:id/items`, each time the socket connects and after each message on it (`src/core/cardLinks/cardLinkInput.ts`).
The socket's keep-alive is the bare text `ping`, which the service answers without waking the link; neither its `pong` nor an error causes a read.
It opens the notes with the link's key and keeps what came in, in three tables in `firstmate.db` that `cardLinkInputStore.ts` alone writes; after the link ends, what came in stays until the card is purged.
A vote matches its option by question name and option value, so after Update link a vote on a kept option still counts; the rest sit under "On an earlier version".
A vote's voter name comes from the same browser's notes, and a note's name always reads "(name not checked)".

Viewers' words are strangers' words.
They are drawn as plain text, never as markup, and reach only the windows: no prompt, search, report or record the first mate or a crewmate reads holds them (`cardLinkInput.reach.bounded.test.ts`).
Use in my reply quotes one note into the card's unsent reply, or the main message box for a past card: a line naming the viewer, then every line of the note behind `> `, so a line break in a note cannot write an unmarked line; only the person sends it.
A typed name loses its line breaks and direction controls, so its "(name not checked)" stays beside it.
New input changes counts and raises no card and no notification.
Remove deletes a note and its replies from the page and the app.

### Sharing from a phone

The iPhone, iPad and Android apps offer the same Share in a card's ⋯ menu in its top bar, and the same count beside it on a shared card, while the first mate's computer lists the `card-links` and `card-link-input` contract changes (docs/ios.md, docs/android.md).
The phone asks the same channels a window on another computer does and holds no key: the first mate's computer builds the preview, seals the copy, talks to the share service and reads what came in.
The Share sheet shows the panel's parts in its order; the finished page is drawn by the phone's card host (`phoneCard.preview`, `ios/Infinitary/CardRuntime/cardHost.ts`) from the same markup as the panel's frame (`sharePreviewPage`), and the look it sends is that host's card stylesheet.
While the computer also lists `card-link-previews`,
the sheet asks it what posts and chats would show and draws the same section;
the phone draws no picture itself and its press names the one it showed.
Link lasts lists the panel's lengths, those past the first week's allowance held off with the day they open (`PhoneCardLinks.dayLengths` in each phone kit): on the iPhone and iPad a menu whose open lengths are a picker and whose later ones are buttons held off, since a menu picker holds off no single choice, and on Android chips held off.
Create link then opens the phone's own share sheet with the link's address; opening a link inside the apps is not offered.
A shared card's body runs the author's vote drawing in the phone's card frame as on the Mac (`phoneCard.votes`), and From the link offers the same votes, notes, Use in my reply and Remove.

## Words

Every word the page shows is in the catalog's `share` area, in every catalog language (docs/i18n.md).
The page speaks the browser's first language the catalog has; the card's own frame speaks the card's language.

## Never indexed

Every answer carries `X-Robots-Tag: noindex, nofollow, noarchive`, the page names the same in a `robots` meta tag, and it sends no referrer.

## The page's bundle

`node scripts/build-share-page.ts` builds the page into one folder: `index.html` for `/c/*`, `frame.html` and `check.html` for the frame's address, `assets/`, `fonts/` and `_headers`, the headers each part is served with.
With `--archive <folder> --version <version>` it also writes `share-page-<version>.tar.gz`, whose bytes depend only on the files, and `share-page-<version>.tar.gz.sha256`.
The release workflow builds both at the release's version, and its upload job puts the archive on the release's record, where its `.sha256` beside it carries the same line: the bundle and checksum the host of the page's two addresses, in the `infinitary-infra` repository, takes.

## Testing the page

`pnpm exec playwright test --config playwright.share-page.config.ts` runs the page in Chromium, Firefox and WebKit at 390 and 1280 px.
`share-page.yml` runs one job per browser on GitHub's hosted Linux, each at both widths with one worker because the containment tests share a collector.
The workflow runs for pushed task branches and pull requests that touch the page, its sealing, its frame, its shared language code or a catalog area the bundle uses.
A pushed branch starts it as `docs/testing/own-files-checks.md` says.
`tests/share-page-checks.test.ts` reads the production bundle's retained catalog exports and checks their source files against the workflow's path list.
Playwright's own Firefox starts only there.
`tests/share-page/frame-focus.spec.ts` runs in a Firefox people run instead, which the Firefox job downloads from Mozilla at a pinned version and checksum:
in Playwright's own build, focus that goes from a field of the page to a frame is lost to both, the page hears nothing of it and can no longer move it.
`STOCK_FIREFOX` names that program elsewhere; without it Playwright looks for an installed Firefox.
The browsers there come from Playwright's own published image for the version the project locks (`mcr.microsoft.com/playwright:v<version>-noble`), which holds every system library they load, so the check downloads no Ubuntu package, a slow package mirror cannot use up its 30 minutes, and a Playwright upgrade moves the image with it.
The dependencies install on the runner as in every other check, and only the tests run in the container, as the runner's own user with its home, Node and network.
A pull of the image that takes seven minutes ends and starts once more, and the check then fails saying the browsers did not arrive.
Its setup serves the page, the frame and a collector at three local addresses on ports the system picks for each run, so two working copies can run the tests at once (`tests/share-page/server.ts`), builds the page for those addresses, and makes each card in `tests/share-page/cards/`, left out of the linter, into an envelope as the app does: `decision.html` is kept as the app saved it, and `plan.html` and `plan-without-preview.html` are written for the tests in a plan card's shape, with and without a playable preview.
It hands the ports to the test processes in `SHARE_TEST_PORTS`; `--list` loads the tests without the setup, so a test reads its addresses only while it runs.
The tests run against a stand-in of the share service (`tests/share-page/standIn.ts`), which follows the service's rules for what a viewer sees, its keep-alive and its close after ten refused messages; with `SHARE_SERVICE=http://localhost:8787` they run against the service itself under `wrangler dev` (docs/share-service.md there), set up as that page says with `SHARE_OPERATOR_TOKEN` naming its operator token, so the Report test reads the operators' list; the pause test sends three reports, each naming a different network in `CF-Connecting-IP`.
`tests/share-page/kept.spec.ts` makes every kind of request and message the page sends once, and checks that the link's key goes out only in a Report and that a typed name or note never reaches the card's frame.
`tests/share-page/bundle.spec.ts` checks the release archive and the headers each part is served with.
`tests/share-page/author-input.spec.ts` votes and writes a note in the browser and reads both through the app's reader within two seconds.
