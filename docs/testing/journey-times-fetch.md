# The journey chooser's fetch of journey times

Repo rule: this is how this repository's journey chooser fetches earlier journey times, and no app behavior reads it.

The journey chooser (`.github/actions/choose-journeys/action.yml`) fetches the newest passing full verification's journey times with the three steps of `docs/testing.md`,
"GitHub not answering an artifact fetch":
the fetch,
the wait for GitHub's artifact service,
and the same fetch again.
Those times only place the parts, so its second fetch may fail too.
A step then removes whatever part of the times landed, and the chooser places every selected file with no times, as when no passing run kept any.
A branch check once ran no journey when that fetch lost its connection to GitHub ("Connect Timeout Error").
`tests/release-workflows-journey-requests.test.ts` runs the chooser's steps with the fetch working, lost once and lost twice.
