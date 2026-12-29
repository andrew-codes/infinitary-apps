# Share panel

The modal a card's Share opens (`src/renderer/src/cards/share/SharePanel.tsx`, `docs/card-links.md`, "The Share panel"), drawn over the whole window as `ConsentDialog` is: a `--bg-2` box with a `--line-2` hairline, `--radius-l`, `--shadow-2` and `--space-5` padding over a blurred `--bg-0` wash, up to nine `--space-9` wide and scrolling inside when taller than the window.

Top to bottom, each section's heading at `--text-sm` weight 500 `--fg-1` and its sentences at `--text-sm --fg-3`:

1. The title "Share this card as a link" at `--text-md` weight 500, and under it that whoever has the link can see the page and nothing is sent until Create link.
2. For a card that runs scripts, one line in `--warn` saying the link shows only a warning page.
3. The page people see: the copy in a frame with a `--line-1` hairline and `--radius-m`, its title above the body, as tall as the page up to half the window's height, scrolling inside past it, with `--space-3` around the page.
4. Words to hide: Hide selected words (secondary) beside a field for typed words, which Return adds; each hidden word below in `--font-mono` with a ghost Show again.
5. Private details found: each a row of its kind and count, its words in `--font-mono`, and a Switch that shows it on the page; a key or token says it is never shown and has no switch.
6. Pictures, when the card has any: the line that text inside a picture is not found, then each picture by its alt text with a Leave out switch.
7. Your name on the page, an optional field.
8. Preview in posts and chats, while the share service takes previews: a Switch of that name; the picture whole, at most 440 px wide, about the size a post shows it, in a figure with a `--line-1` hairline and `--radius-m` on `--bg-1`, its title in `--fg-1` and its description in `--fg-3` under it; beside the figure, or under it where the panel is narrow, on a link whose preview is not the one the switch asks for, a line in `--fg-1` saying what Update link does, then one sentence saying who sees them, or why every link's shared picture shows instead; where Update link would take a preview away, that line stands alone.
9. Never sent: the thread, versions, task, project, model and answer, then attached files by name and recordings when there are any.
10. Link lasts, a select of 1, 3, 7, 14 and 30 days before a link exists, the lengths past the allowance listed disabled with the day they open (or "after your first week" before the first link); the free links in use, and in the first week the smaller allowance and when it grows.
    Where the share service counts no open links for this first mate, the line says the links in use without a limit and names no first week, and every length is open.
11. Once a link exists: its address in `--font-mono`, until when it is open and whether the card changed since, and the Show what I decide switch with its line.
12. A refusal, when one came, in `--danger` as an alert.
13. The buttons at the end: Close (ghost), then Create link (primary) before a link exists; after it, End link (danger), Update link (secondary, enabled once the card was revised, a choice changed or the preview is owed) and Copy link (primary), which reads Copied once pressed.

Focus starts on the first control, Tab stays inside, and Escape closes the panel having sent nothing.
