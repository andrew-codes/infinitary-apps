A picker lists every choice the app supports, with what each one needs, never only the choices the person's sign-ins already reach.
A list of only what is reachable reads as all there is: a person with one sign-in sees one choice and never learns the others exist, and the first sign-in removes any line that named them.
Settings → Intelligence → Live voice is the first list built this way (`src/renderer/src/settings/LiveVoiceGroup.tsx`, `docs/live-voice.md`, "Settings"), and Decisions the second (`src/renderer/src/settings/DecisionsGroup.tsx`, `docs/decision-models.md`, "Every provider in the list"); both draw their rows from `src/renderer/src/settings/SupportedChoices.tsx`.

**What decides ready.**
The computer that holds the sign-ins sends the whole list, one entry per supported provider in a fixed order, each `ready` with its choices or `locked` with a closed reason code read from typed facts (a plan, a key kind, a switch, a region).
The window draws what it is sent; it never guesses from names or words what a sign-in can reach.
Only a ready choice can be picked.

**The rows.**
The list is a section of its own beside Models, never a box inside it: a `SectionLabel`, a one-line intro at `--text-sm`, then one `--bg-1` box with a `--line-1` hairline and no box inside it.
In the box a `radiogroup` named by the group's label, its first row the choice the feature makes without a pick ("Calls off", or Decisions' "Auto"), so leaving it is a choice in the list and not a menu item.
A provider that is ready opens with a `--line-1` hairline above it, its name in the label style and "ready" beside it in mono at `--text-xs` in `--ok`.
Rows sit two to a line, one to a line where the box is 640 px or narrower; an open picker and a ready provider take the whole line.
A ready choice is a row with `role="radio"` and `aria-checked`: a 10 px ring (`--line-2`, filled `--accent` when checked), its name at `--text-sm` / `--fg-1`, and one `--text-xs` / `--fg-3` line under it saying what it can do and what it costs, joined by " · ".
A choice that failed its check adds one `--warn` line; the line under the row says what its newest check came to, and only under the row that was tried.

**Locked rows.**
A locked provider names the choices it would offer (or a plain name for them when only a sign-in can list them), with its step at the row's end; what it needs shows on rest at that button and is its description.
Each sign-in or key the person has that does not count gets one `--warn` line saying why in their terms: "Your Codex subscription does not include these voices.", or for a key another feature keeps, "Your Decisions Gemini key is kept apart; Live voice spends only a key added here."
A pick whose sign-in is gone says so on its provider's row.
One secondary `Button` at the row's end starts the unlock with a step the app already has: an Add-account arrival, a key dialog, or a form filled in for that provider.
Nothing locked is a radio; a provider nothing on this computer can unlock (no protected storage for a key) shows its need and why in the open, and no button.

**The keys.**
Every row and button is in the tab order; Enter or Space picks or starts the step.
A command that sends the person here with nothing picked lands on the first choice to pick, or the first unlock button when none is ready, and never depends on Models being open.
The list is read again when the sign-ins change and when an unlock step closes, so a new choice appears without reopening Settings.
A kept key's Replace and Remove sit in a `RowMenu` on its provider's row, not on the group.

**What a feature uses it for.**
Decisions' uses follow in the same box under a hairline, two to a line: each its name, what it does in a few words at `--text-xs` / `--fg-3` ("Adds the project's tags that fit") and its `Switch`.
What a use reads, such as a task's goal, shows on rest at the switch and is its description; the approval dialog says it in the open before anything is shared.
The line naming who answers shows only for a saved choice that cannot answer, a rejected key or a last answer, since the picked row already names it.

```jsx
<div role="radiogroup" aria-label="Live voice">
  <button role="radio" aria-checked="true">Calls off · Call does nothing until you pick a voice</button>
  <section aria-label="Grok"><span>Grok</span><span>ready</span>
    <button role="radio" aria-checked="false" aria-label="Grok Voice · Grok">Grok Voice …</button></section>
  <section aria-label="OpenAI, not connected"><span>OpenAI</span>
    <span>GPT-Live 1.2 and GPT-Realtime-2.1</span>
    <span class="warn">Your Codex subscription does not include these voices.</span>
    <Button variant="secondary" size="sm" aria-description="Needs an OpenAI API key …">Add an OpenAI key</Button></section>
</div>
```
