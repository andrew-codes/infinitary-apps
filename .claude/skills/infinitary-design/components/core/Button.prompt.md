The standard action button; primary is an ice-cyan fill with dark text, everything else is quiet.
```jsx
<Button variant="primary" onClick={go}>Submit</Button>
<Button variant="ghost">Not now</Button>
```
Variants: primary / secondary (hairline) / ghost / danger (outline).
Under the pointer a primary fills `--accent-hover`, on which its `--on-accent` words still read at least 4.5:1; never `--accent-strong`, which drops Light's dark words below that (`docs/themes.md`, "Words on the accent").
Sizes sm/md/lg.
Sentence case labels, never uppercase.

A button may show the key that presses it (`keys`), inside the button after its label: quiet mono at `--text-sm`, in the button's own text color at six tenths, with no keycap, border or extra padding.
The key sits on the label's own baseline near the button's right edge; the label moves left to make most of the room, and the button widens by six pixels, the air the key needs: ten before the label, six before the key and eight after it.
A key too long for that room, such as Ctrl+1 on Linux, widens the button only by what it still needs.
It is not a control and is hidden from assistive technology; the button names the key in `aria-keyshortcuts`.
A button opts in where a command does what it does: a card's footer choices, and text buttons such as Pause all, Refresh, Done, and the task board's Backlog, Done · 7d and Dropped (`TaskBoard.prompt.md`).
A button no command matches stays bare, and one whose command has no key shows none.
The key reads the installed map, in this computer's key words.
A pending button shows its pending label alone.

### A split button

A button with a choice of how it runs, such as Critique, Advise and Review carefully choosing the model that reviews, is one pill: its border wraps the words and a 30 px chevron segment (Lucide chevron-down, 14 px), parted by a `--line-2` hairline that stops 8 px short of the top and bottom.
Each half lights `--bg-3` under the pointer on its own, and the hairline hides while either half is lit.
The words half is the button and presses as it would alone; the chevron is its own Tab stop with `aria-haspopup="menu"`, named for what it chooses ("Choose a model for Critique"), and its rest label names the command key that opens it. ↓ on the chevron opens the menu, Esc in it returns to the chevron, and Delete or Backspace on it clears a pick.
The menu is a `MenuCascade` whose first row is Auto, checked while nothing is picked; a pick starts nothing and reads in the words, the picked name in `--accent`, until Auto or Delete clears it.
On iPhone, iPad and Android the pill is the phone's own choice button with a 34 pt chevron half, a long press on the words opens the menu as the chevron does, and the menu is the system's own.

A button that cannot be pressed for a reason is marked `off` rather than `disabled`: dimmed the same way, it stays a Tab stop (`aria-disabled`), and a press does nothing.
Its `note` says why on rest, the pointer's or the keyboard's focus, in the icon button's label, and is its accessible description; a `note` on a button that can be pressed says a fact the button only hints at, such as where its press is done (readme, "Facts shown on rest").
`disabled` stays for a button nothing explains, and for a pending one.

Action feedback: acknowledge a click before the next paint.
Close/commit the surface immediately when possible.
If it must remain while waiting, set `pending` synchronously before starting the request, disable competing actions, and clear it on completion.
No pending-paint delay or spinning chrome.
A pending Button is disabled and `aria-busy`, immediately dimmed, with a static `pendingLabel` (default "Working...").
Reserve both labels in the same grid cell so neither the button nor its row shifts; the hidden label is excluded from accessibility.
Only opt in where an asynchronous wait actually exists, not on local toggles or navigation.

```jsx
<Button pending={refreshing} pendingLabel="Refreshing..." onClick={refresh}>Refresh</Button>
```

Pending acknowledges the request, never its success.
Card work that continues after dismissal must report its result or refusal through the persistent activity feed.
An unaccepted request leaves its card available with a concise inline error (`--danger`, `--text-sm`, `role="alert"`) right above its action row (`ResponseCard.prompt.md`, "A refused press").
Settings requests keep failures beside the control in the existing error/description area.
Never drop rejected promises.
