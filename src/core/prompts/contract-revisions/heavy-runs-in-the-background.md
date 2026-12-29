# Heavy runs start in the background

Outside issue #1246 described a crewmate's turn that stayed inside one waiting command, where no message could reach it.
In 15 days of one computer's records, 64% of Claude crewmates' heavy runs held their turn (11,891 of 18,480 calls).
A Claude crewmate reads nothing a run prints while that command holds its turn, so the words must come before the start.
The captain approved the new sentence on the plan's card (INF-19803, part 3) and wants no harness change on Antigravity.

- `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts`, the rule's one home, now tells a Claude or Pi crewmate to start a heavy run as a background command, still with its shell's longest time limit.
- `ANTIGRAVITY_LOAD_LINE` beside it serves an Antigravity crewmate the words it had, byte for byte.
- Both are served only where the computer's System resource scheduler is on, as before.

The first mate's fixed prompt is unchanged.
A Claude or Pi crewmate where the scheduler is on is served 27 more tokens.

## Served sentence ledger

- Before: Give a heavy run your shell's longest time limit (its line wait counts), and keep external work inside its lifetime.
- After: Start a heavy run as a background command with your shell's longest time limit (its line wait counts), so messages reach you while it waits and runs; its end wakes you. Keep external work inside its lifetime.
- Mark: kept. The time limit, the line wait and the external work rule are all still said; the background start and its reason are new.
