A tab strip: one hairline row of words over the panel it switches, drawn as the Rolling alpha panel draws its tabs (captain's pick on INF-16373's plan, 2026-12-21: "how about more like the rolling alpha panel's tabs?").
Settings -> Intelligence's computer tabs over AI subscriptions (`components/devices/SignInOnAMac.prompt.md`) and Settings -> Community's tabs (`CommunityLists.prompt.md`) use it; the code is `TabStrip` in `src/renderer/src/design/core/TabStrip.tsx`.

**The strip.**
One row along the top edge of the box it sits in, inset `--space-4` like the rows under it, with a 1 px `--line-1` hairline under it and no fill of its own.
Tabs stand `--space-4` apart with no side padding, so each tab is as wide as its words; a long row wraps onto a second line.

**A tab.**
Its words in the UI font at `--text-sm` / 400, `--space-2` above and below.
At rest `--fg-3`, `--fg-2` under the pointer, over `--dur-fast`.
The chosen tab is `--fg-1` over a square 2 px `--accent` underline exactly as wide as its words, overlapping the strip's hairline; the underline is a cut.
Nothing on the strip is rounded: no corner radius on a tab, its underline or its focus ring, which is the inset `--focus-ring-inset`.
Never a pill, a filled chosen tab or a curved underline.

**Its mark.**
A tab that needs the person carries a 6 px `--warn` dot after its words, outside the underline; its accessible name adds why ("MacBook Pro: 1 account · 1 needs a sign-in").

**Keys.**
One Tab stop, the chosen tab; ← and → (mirrored right to left), Home and End move to another tab and show its panel, with focus following and its ring drawn (`docs/keyboard.md`).
Each tab names its panel (`aria-controls`), and each panel is a `tabpanel` named by its tab.
