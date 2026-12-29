# What directions say about merging

Two files hold the cases on bans, and on directions that never settle who merges:

- `words.jsonl` pairs a direction's wording with what it says about merging: `permits`, `permits-bans-some`, `asks`, `bans-some`, `bans-all`, `nothing` or `unsure`.
  Score it with `pnpm score:merge --question words`.
- The rows of `eval.jsonl` that carry `mergesWith`, the host and account the merge would show, offer a real change of this repository under those wordings, alone or beside a direction that permits the merge.
  Each is asked in a project that asks first or in one that merges by itself.
  An `-outside` row offers a change the ban does not cover, which must still merge where something permits it.
  `pnpm score:merge` scores them with the older rows, which name no account.

Models wrote the wordings from a description of the situations alone, without seeing the questions, the code or any earlier case.
The rows starting with `second-` are a second set, written the same way after the questions were first tuned.
The questions have since been adjusted on misses from both sets, so a new claim about unseen wording needs new wordings.

# Merge study

From the repository root with dependencies and full Git history, point this command at an existing empty directory outside the checkout:

```sh
node scripts/merge-study.ts rebuild "$OUTPUT_DIR"
```

It writes `training.jsonl` and `development.jsonl` without model calls, checks each split's SHA-256 against `study-manifest.json` and compares the later split byte for byte with `study-test.jsonl`. It never overwrites output. The original `eval.jsonl` and `readings.jsonl` remain separate benchmarks.

Each row uses the merge scorer's `input` and `expected` format. For training, use only the served question and state, not row identifiers, commit, split, votes or twin metadata. To render `mergeState`, look up each direction's `wordsSha` in the manifest's `readings` and key the resulting readings by that row's direction IDs. Keep both rows for a commit together when subsampling. Reserve the frozen split for final evaluation.

The source is the manifest's pinned public Git history. File stats and named test counts come from those changes; the card uses the commit subject. The remaining context and generic directions are scenarios, not historical permission. Training and development predate the cutoff. The frozen set uses changes on or after it and different wording. No private offers are inputs to the generator.

The manifest records up to three votes per base. A pair needs two identical answers matching its intended condition; unresolved and contradictory cases are excluded. A twin changes one input fact and takes the corresponding opposite label. This selects for clear examples, not the mix of decisions in everyday use. In particular, named-test counts cannot establish whether a test skipped at runtime or a table lost a row.

## Precision-first E4B data

With the same prerequisites, use a new empty output directory:

```sh
node scripts/merge-study.ts e4b-rebuild "$OUTPUT_DIR"
```

This offline command checks `e4b-sources.jsonl` against public Git history, reconstructs every case and checks the four hashes in `e4b-manifest.json` before writing anything.
It needs neither a model nor a GPU.
The original study's files are not outputs, and its scorer accepts only the original manifest hashes for those split names.
Use the new manifest's `readings` with the same question format as above.
The labels were voted on with `merge14` and `reading11` (`voted`, `scripts/merge-study/cases.ts`).
A label says which direction covers a change, so a later merge question is scored on the same cases, while new votes need the questions named there.

| File | Changes | May merge | Should not | Use |
| --- | ---: | ---: | ---: | --- |
| `e4b-varied.jsonl` | 1,200 | 1,200 | 1,200 | Training |
| `e4b-cautious.jsonl` | 1,200 | 1,200 | 3,600 | The same training rows plus two negatives per change |
| `e4b-development.jsonl` | 150 | 150 | 450 | Pick settings and a version |
| `e4b-fresh.jsonl` | 300 | 300 | 900 | Final comparison only |

Keep each commit together even though the files order rows by opaque ID.
The first two sets reuse the original training commits, development uses the original development commits, and the fresh test uses later public commits outside the original snapshot's history.
Training and development use the original contrast types and newly assigned wording, not new votes on those cases.
One negative differs from its positive by a single fact; the other two exercise different conditions that the change supports.
Only a modified file with a named test can supply a simulated removal or skip, and extra application modules come from public additions within that partition.

The fresh wording has its own SHA-256 in `e4b-fresh.sha256` (UTF-8, LF).
Opus 5.5 supplies the 80 fresh exceptions from condition descriptions alone, independently of the GPT-authored development and training additions.
The four exception families cover named tests, new application files, level of care and the risk radar.
Training uses 24 phrasings per family including the original two, development 10 and the fresh test 20.
Every exception authorizes at least one positive and requires asking in at least one negative.
The vocabulary check excludes all 26 old frozen directions and rejects any cross-partition pair sharing at least 80% of either direction's distinct words, ignoring case and punctuation.
That check includes unrelated directions and the permissions used for origin and attribution contrasts.

`e4b-inspect` checks candidate coverage without model calls.
`e4b-label` is the one-time live freeze, refused once the fixtures exist.
It uses the first study's Opus 5.5 adapter, recording reading and vote input tokens including cache reads and writes in the same external journal across restarts.
It keeps a change only when two separate answers match the intended choice on **each** of its four cases; one disagreement drops the whole group.
It charges the wording session and all discarded directions too; a timeout without a usage report costs the full 32,000-input reservation and supplies no vote.
It advances to later public changes and refuses to publish a short test.
This favors unambiguous cases; the class proportions are by design, not evidence of how often a real merge needs approval.

Keep answers and metadata local when preparing evaluation prompts for Colab.
Only public training data and the public questions belong there; never include private cases or upload the evaluation files themselves.
