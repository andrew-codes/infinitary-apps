# A claim this computer cannot start

A heavy run's claim whose request the system refuses a process (EAGAIN) answers `CLAIM_UNSTARTED`, beside `CLAIM_UNAVAILABLE` and `CLAIM_UNREACHED`.
The launcher's shell ends at the statement whose process is refused, with status 2 in dash and 128 or 254 in bash, so an exit trap prints the answer, and only while such a statement runs.
Nothing was sent, so the waiting wrapper asks again, with no bound on how often ([Declared heavy runs](../heavy-runs.md), "Asking and running").
Every other command refused a process still ends with the shell's own words and status.
