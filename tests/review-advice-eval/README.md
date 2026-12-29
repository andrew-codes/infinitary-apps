# Review advice eval

This eval scores the words the advisor on a review's findings runs on (docs/delivery-rigor.md, "Advising on review findings").
Each case is one past Review finding card as it first went up, with the finding the review recorded, the builder's goal and last report before the card, and the change at the version the findings read.
The label is the person's own answer: what they picked for each question, against the option the reviewer recommended.

An advisor flags a question when it picks another option than the recommended one, or a new one.
A question is positive when the person answered it with another option than the recommended one.
So precision says how often a flag was right, recall how many of the person's changes the advice saw coming, F1 joins the two, and accuracy counts every question.
The score also says how often the advisor's pick was the person's own option, which is stricter.
A person can turn a sound recommendation down for reasons no code shows, so recall has a ceiling below one.

- `build-cases.ts` builds the case folders from an app's record, opened read-only, and a clone of the project that holds the reviewed versions.
  It writes each brief with the product's own `renderReviewAdviceBrief`, so a changed wording is scored by building again.
- `run-one.sh` runs one advisor on one case with file reading alone.
  It makes the case's working copy for that run and removes it when the run ends, so a round holds only as many copies as run at once.
- `score.ts` reads each run's verdict against its label.

Each case leaves out the card's thread and later versions, since a reply can name the answer, and says so in no brief.
The change is a repository of two commits, the version it is read against and the version the findings read, so nothing written later is in reach.
Case folders hold a person's own words and code: keep them and the runs outside the repository, and delete them once the scores are read.
A wording chosen by looking at some cases is compared with the one before it on cases neither saw: the second number skips the newest of each kind.
A run's scores go in the change that chose its words, not in this folder.

```sh
export REVIEW_ADVICE_EVAL_DIR=<a scratch folder> REVIEW_ADVICE_EVAL_RECORD=<the app's data folder>
node tests/review-advice-eval/build-cases.ts 12 8      # 12 cards answered differently and 12 as recommended, past the newest 8 of each
tests/review-advice-eval/run-one.sh codex c01
node tests/review-advice-eval/score.ts codex
```
