# Records of the served card texts

`CARD_AUTHORING` and `HANDOFF` (`../cardContract.ts`) are pinned by a fingerprint in `../wording.generated.json`, and `src/core/pi/piResources.test.ts` compares each to it.
Each change that rewords one adds a file here, named for its branch, saying what changed and why, by running

```sh
node scripts/generate-review-fingerprints.ts --record "<what changed and why>"
```

That appends the words and, for each text that changed, one `reviewed` line naming the sentences the change added, removed or moved, and writes the new fingerprint.
The merge batch writes a combined fingerprint only when those lines name every sentence that changed (`docs/testing/review-fingerprints.md`).
Never edit another change's file or the generated file by hand.

These are not contract revisions (`../contract-revisions/`): each file there moves the first mate's contract version, and a sentence only a crewmate reads is no revision of it.
