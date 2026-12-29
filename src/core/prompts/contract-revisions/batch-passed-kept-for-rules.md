# Say when a held batch's fix goes to the next batch

A bug being fixed: a held batch whose version passed its checks and waited for a rule of the default branch was combined again as soon as its fix was approved, so the passed run was thrown away.
That version now keeps, and the fix goes to the next batch (`docs/forge.md`, "A held batch").

- `check_change` answers a `batch.fix` declaration made while a branch rule or the project's allowed merges hold the passed version with `BATCH_DECLARATION_WORDS.fixNext`: the held version merges as it is and the fix goes to the next batch. The answer also names two ways the fix still joins the held batch: a check that fails there first, and the first mate trying that batch again when the rule itself needs the fix.
- The answers for a batch held for its checks (`fix`, `fixApproved`) are unchanged, and the Firstmate's fixed context is unchanged.

Home: `BATCH_DECLARATION_WORDS` owns the tool's answers.
