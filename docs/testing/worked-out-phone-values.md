# An iPhone pass kept over worked-out values

Repo rule:
a rebuilt change keeps its last iPhone pass when its own edits are the same as at that pass and only values worked out from merged code differ (the captain's approved "keep an iPhone pass over worked-out values").
`workedOutHosts` in `scripts/phone-worked-out.ts` decides it for the phone chooser,
after `editsSince` has read the change's own edits since the pass ("The phone check on request" in `docs/testing.md`).

## What is worked out

- A card or panel host, `CardHost.generated.js` or `PanelHost.generated.js`, which its build writes from its sources.
- `FRAME_BRIDGE_SHA256`, the fingerprint `src/shared/plugins/frameScript.ts` pins of the script it builds.
  A rebuild pins it again once main's edit to that script and the change's meet.

## When the pass is kept

The hosts that differ keep their pass when the change's own edits since then touch none of these:

- the app's code under `src/`, the card runtime in `ios/Infinitary/CardRuntime/`, and the folders that code imports from: `resources/`, `packaging/` and `.claude/skills/`;
- a script, the lockfile, a patch or a compiler setting;
- a field of `package.json` other than its commands.

Whole folders count because the modules `scripts/phone-card-modules.generated.json` records are only the ones left in a bundle:
one that only re-exports,
or whose constant was folded away,
is not among them.

The fingerprint is the one edit allowed in that code.
Its line must be the file's only edit.
`scripts/frame-bridge-value.ts` must also work out the pinned value from the sources of both versions, so a value typed by hand counts as an edit.

Nothing is kept when the run the pass came from is not known, when a version still commits its hosts, or when a value cannot be worked out.
The passes a failed request leaves its next one are kept by the same rule.

## What the record names

The request's summary and `phone-placement` (`workedOut`) name the files kept and the run their pass came from.
That run passed the parts the files reached then, or, after two rebuilds in a row, kept them from the run its own summary names.

## What it gives up

A break that only two changes' card code makes together shows at the daily run on main (`docs/testing/daily-phone-run.md`), not on the rebuilt change.
So does a break in a part main gave the kept files since the pass, which the named run never had.
After a failed request such a part starts, since the request holds no pass of it.
