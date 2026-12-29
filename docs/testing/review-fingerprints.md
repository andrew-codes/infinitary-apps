# Review records and fingerprints

A fingerprint of a text proves that someone looked at its current wording:
a translated docs page's of each part of its English page (`docs-site/fingerprints/`),
and the served card texts' of `CARD_AUTHORING` and `HANDOFF` (`src/core/prompts/wording.generated.json`).
Both are generated files, so two changes to one text no longer clash on a value in a batch, and neither is edited by hand.
What says the text was looked at is a record, a file each change adds under `docs-site/reviews/` or `src/core/prompts/wording-records/`, naming the lines it re-read:

```sh
node scripts/docs-site-languages.ts --stamp <translated page>...
node scripts/generate-review-fingerprints.ts --record "<what changed and why>"
```

The generator (`scripts/generate-review-fingerprints.ts`,
run bare) writes a new value only when every line that changed since the checkout left `main` is named by a record the changes since then added,
or,
where none changed,
a record read exactly the current words.
A line moved counts as changed, by each two lines whose order it swaps.
An edit or a move with no record, an edit after its record, and a translation made from English another change then moved past therefore keep their old value and fail.
The served texts are compared a sentence at a time against the sentence fingerprints `main`'s copy of `wording.generated.json` holds.
`--check`,
in `pnpm check` and the batch's first job,
also fails a changed text with no record,
whatever the generated file says;
it reads no record on a checkout without the history to where it left `main`,
and compares values only.
`pnpm check:quick` runs the generator with `--write --check` to make allowed repairs first, without adding review records.
It then checks the docs site's languages against the resulting fingerprints.
A record names lines,
not their places,
so an identical sentence added or removed by another change counts for both,
and where an added line sits is not named:
moving one after its record passes the generator.
The batch's first job runs the generator last (INF-17300's approved plan;
`docs/testing.md`,
"The swept batch"),
which writes a translated page's or a served card text's fingerprint only where each change to it recorded a re-read;
the job checks out the whole history for it,
without file contents.
