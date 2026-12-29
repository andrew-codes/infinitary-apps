# The live places that keep Google and X content

`src/core/core.outsidePlaces.integration.test.ts` has a budget of 300 s for each of its two tests.
It runs a real core over a throwaway folder, with the Google and X stand-ins, the mock model, the Claude client's and the Antigravity program's stand-ins as crewmates, real git and real shells.
Every live flow plays on the real clock, then the whole folder is searched.
