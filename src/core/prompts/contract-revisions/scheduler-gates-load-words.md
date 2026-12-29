# The scheduler gates the load words

Many people found the heavy-run line confusing while it was on by default, so the captain chose to make it a per-computer switch named System resource scheduler, off by default (docs/heavy-runs.md, "When the scheduler is off").
A crewmate's served words now follow that switch on the computer its task runs on, read when its conversation starts.

- `CREWMATE_LOAD_LINE` in `src/core/pi/piResources.ts` is served only where the switch is on, as before only where the task's computer supports the load command.
- The secrets line's protected-run sentence (`secretsUseRun`, `src/core/secrets/commandWords.ts`) drops its load wrapper clause where the switch is off.
- The load command itself stays in every shell that had it, so a background job's receipt keeps its cancel line, and its bare help says when the computer's scheduler is off.

The first mate's fixed prompt is unchanged.
A crewmate where it is off is served about 300 fewer tokens (about 1,250 characters), the load line and the load wrapper's clause in the secrets line.

## Served sentence ledger

With the switch on, and in a shell with no load command, a crewmate is served the same sentences as before.
With the switch off:

- Not served: every sentence of `CREWMATE_LOAD_LINE`.
- Altered, before: A protected run starts outside your shell, from private copies with only a few variables, so never put `infinitary-load-axi` or another Infinitary command inside it; run a heavy one without the load wrapper.
- Altered, after: A protected run starts outside your shell, from private copies with only a few variables, so never put an Infinitary command inside it.
