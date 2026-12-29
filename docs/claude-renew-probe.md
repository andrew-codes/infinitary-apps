# Claude’s idle renewal

Claude sessions renew the sign-in they run under.
Infinitary’s health tick reads the shared modification-date cache without running a status request or proactive renewal.
After Anthropic rejects an allowance request, `ClaudeAuthBackend.renew` asks the installed client to renew, only when no Claude client, a session or a model list read, is live and the store slot is free.
There is no command ladder, fallback command, or wait for a busy store.

## The step

The step is the client’s own plan-usage read (`askClaudeUsage`, `src/core/claude/claudeUsageRead.ts`).
Infinitary starts the installed client idle in the account’s own folder,
the way the model list read does (`src/core/claude/claudeIdleQuery.ts`):
an input stream that never yields,
so no model turn starts and no allowance is spent,
the person’s own Claude settings and connectors left out but for their proxy and certificate authority ([Claude client](claude-client.md)),
and no ambient key.
It sends the SDK’s `get_usage` control request once; the client refreshes its saved sign-in before it sends that read, and again once after a 401, through its own sign-in code.
A time limit (`USAGE_READ_TIMEOUT_MS`) bounds the step, and the session is closed on every path: an answer, a refusal, a failure and the time limit.
`claude auth status --json` is not the step: it reads the saved sign-in and renews nothing.

The SDK names the request experimental (`usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`).
A client that does not know it answers with an error, and the renewal ends as failed; the account keeps its last reading.
An SDK that renames it fails the typecheck where `CLAUDE_USAGE_READ` names it.

## Judging it

The backend reads the store before and after the step, bypassing its value cache so a rewrite within the modification date’s resolution is visible.
The after read happens on every path, so only the saved sign-in decides: a changed access credential is an observed renewal even when the step then failed or ran out of time, and the allowance fetcher retries once with it.
An unchanged credential after an answered step is `unchanged`; after a refused, failed or timed-out step it is `failed`.
An unreadable store, a missing credential and a busy store or live session stay distinct non-terminal outcomes, never fabricated recovery or sign-out.
Infinitary takes no allowance reading from the step’s answer, never reads or spends a refresh token and never speaks Anthropic’s sign-in protocol; the record below notes only whether the answer carried plan windows.
Login and logout retain the same single store slot, a model list read counts as one more client and is ended by a login or logout, and a live client retains its count until it exits (`docs/claude-client.md`).
`src/core/claude/claudeRenewRules.test.ts` checks these outcomes, the gates and the closing over every case of their small space.

## The record

Each renewal past the reason gate appends one JSON line to `logs/claude-renewals.jsonl` in the app’s data folder on the computer that ran it (`AppPaths.claudeRenewalRecordPath`; a computer that runs work for another Mac keeps its own in its data folder).
`ClaudeRenewalRecord` (`src/core/claude/claudeRenewalRecord.ts`), a `KeptRecord` (`src/core/keptRecord.ts`), is the file’s one writer: appends are serialized, each write is whole, the newest 200 lines are kept, and a line that cannot be written is lost without changing the renewal’s outcome.
Nothing sends it anywhere; a person or a crewmate looking into why a renewal did not renew reads it on that computer.

The file is 0600 in a 0700 folder.
A line holds the time, the account by its internal id, the outcome, how the client step ended (`answered`, `failed`, `timed_out` or `no_client`, absent when no step ran), whether the usage answer carried plan windows (`rate_limits` present), the client’s version, the duration in milliseconds, and the step’s error.
It also holds the client’s own lines about its sign-in refresh, such as “OAuth refresh failed (expected): <error message>”: the newest 20, each passed through `redactObserveText` (`src/core/observe/redact.ts`) with email addresses replaced and cut to 500 characters.
The client prints the refresh’s error message, such as a request that failed with status 400 or a network error, and keeps its failure types (`oauth_refresh_invalid_grant`, `oauth_refresh_account_on_hold`, `oauth_refresh_request_failed`) as analytics codes it does not print, so a record cannot tell an invalid grant from an account on hold.
A line too long to hold whole is dropped rather than kept in parts, so a token split across them cannot escape redaction.
Never a token, the store’s contents or an email.
The plan windows are noted as present or not and never become an allowance reading; renewal is still judged only by whether the saved sign-in changed.

For the renewal run alone, the step reads the client’s error output and starts it with `--debug-to-stderr`, so its debug lines arrive on stderr instead of in a debug file in the account’s folder (`output` in `claudeIdleQuery.ts`).
The step then starts the client itself and pipes its stderr to the record, so it owns the child and can wait for that stderr to end; the SDK's own `stderr` option gives no such end, and reading through it lost lines that arrived after the answer.
Once the session closes, the step waits for that stderr to end, up to `CLIENT_STDERR_DRAIN_MS`, because the client's last lines can arrive after its answer.
Other idle reads, such as the model list read, read no client output.

## The probe

`src/core/claude/claudeRenewProbe.test.ts` keeps ordinary runs off the installed client entirely.
Its default tests run the production step through the SDK’s real spawn against a recording stand-in that speaks the SDK’s stream-json control protocol.
They check the child environment, the selected store, that the idle session sends the usage read and no prompt, observed renewal, refusal to call a deleted credential renewed, a client without the usage read ending as refused, a silent client stopped at the time limit, and, through `ClaudeAuthBackend.renew` and both spawns, a stand-in that prints a refresh failure holding a token and an email giving a record with the line and neither.
`src/core/claude/claudeRenewalRecord.test.ts` checks the record’s cap, the redaction over seeded refresh lines, and how each step ending is named.
They need no subscription and never read a real credential.

The installed-client legs are opt-in on disposable Linux only, where the client uses a file-backed store.
An explicit request on another platform fails before launching the client: a file assertion cannot prove what happened to a macOS Keychain credential.
An explicit request without an installed client also fails rather than reading as a pass.

Run the empty-store leg on disposable Linux with an installed client:

```sh
INFINITARY_CLAUDE_RENEW_PROBE=1 pnpm test src/core/claude/claudeRenewProbe.test.ts
```

The probe lays its own environment over the step’s: the child’s `HOME`, `CLAUDE_CONFIG_DIR`, temporary and XDG directories point at scratch locations, automatic updates are off and a no-op browser opener is supplied.
It checks that the usage read ends on its own (an answer or the client’s refusal, never the time limit) and that the empty store stays signed out, which it confirms with the client’s read-only status command.
These checks do not claim that the client writes no other files.

For the account leg, also set `INFINITARY_CLAUDE_RENEW_PROBE_DIR` to a throwaway account’s absolute config root with an expired session in `.credentials.json`.
The directory alone enables nothing.
The probe refuses the machine’s default config root, directory aliases and linked credential files.
It runs the step once and reports the step’s name, whether the client answered and whether the credential changed, never a token, marker or store contents.
A missing or unreadable credential after the step fails rather than counting as renewal.
One run sends at most a couple of usage requests to Anthropic and no model turn.

Never use or copy the captain’s login, even into a throwaway directory.
A refresh token is single use, so this leg needs a separate disposable subscription nobody depends on and its own consent.
A path check cannot establish ownership.
The client accepts only Anthropic’s own sign-in addresses, so no local stand-in can play a real renewal: an ordinary stand-in run proves isolation and scheduling, not that an installed client version will refresh a real account.
In use, a `renewal_succeeded` reading is that proof.
