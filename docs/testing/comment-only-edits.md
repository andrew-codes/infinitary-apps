# Comment-only edits to the phone and Android apps

Repo rule: an edit that changes only comments in a Swift or Kotlin app file builds the same app and tests,
so the phone and Android choosers count it as reaching no part (`commentOnly` in `scripts/source-comments.ts`).

The phone chooser (`docs/testing.md`, "The phone parts a request runs") leaves out each Swift file whose whole change since the merge point touches only comments or blank lines,
before it reads which phone inputs changed.
When every phone input the change edits is such a file, it selects no gate,
and the summary and `phone-placement` (`commentOnly`) name those files.

The Android chooser (`docs/testing.md`, "The Android check on request") leaves out each Kotlin file whose change since `base` touches only comments, a `.kts` build script included,
before it reads which parts the change reaches,
and its summary names them.
The batch's own Android check, `--batch`, still runs for such a change.

The reader keeps each string literal whole, interpolations and templates included,
so `//` inside a string hides nothing and an edit inside a string counts.
A side that cannot be read, or that holds an unclosed comment, string or interpolation, keeps its file.
`Package.swift` always counts, since Swift Package Manager reads its first comment.
`tests/source-comments.test.ts` holds these cases over excerpts of the apps' own code.
