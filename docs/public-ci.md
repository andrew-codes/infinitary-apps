# Public CI and release access

`infinitary-apps` is the new home for development, pull requests, batches and releases after cutover.
The existing private repository keeps running until that switch.

## Pull requests and runners

`infinitary-apps` is public and open to pull requests from everyone: pull request creation is set to all, and forking is on.
Set fork run approval to require approval for all external contributors, and read it back ("Outside contributors").
Read back effective access, including team and organization grants, rather than using the displayed account role alone.
The swept batch accepts only pull requests whose head repository is the current repository, from its reserved branch prefix into the default base branch.
A fork's pull request never starts it, even when its branch looks like an internal batch.

## The project's own Linux jobs

The project's own Linux jobs run on GitHub's hosted Ubuntu, which costs nothing a minute in a public project and leaves the project's own machines to the Mac, Windows and signing work.
The branch check each push of a task branch starts runs there too (INF-6330's plan): on hosted four-processor Ubuntu its steps take about as long as on the project's own Linux places, so those places no longer hold it.
Leave the repository variables `LINUX_RUNNER` and `RELEASE_LINUX_PACKAGES_RUNNER` unset on the destination, and set `LINUX_QUEUES` to `{"watch":"shell-pc-linux"}`: every Linux job but one then falls back to `ubuntu-24.04` (`docs/testing.md`, "Each Linux job's kind").
The one exception is the swept batch's watch, which reads the run while a failure can still cancel batch work: it takes one of the PC's Linux places, so it holds none of GitHub's Linux machines the batch's own checks queue for ("The swept batch" in `docs/testing.md`).
Only the project's own batch branches reach it, never an outside fork's.
An outside contributor's pull request takes hosted Ubuntu before any variable, so no variable can send it to the project's own machines ("Outside contributors").
The existing private project keeps its variables until it is archived, since GitHub bills its hosted minutes.
The Windows installer's unsigned build runs on hosted `windows-2025` whenever `WINDOWS_RUNNER` is unset (`docs/windows.md`, "The checks"); leave it unset.
The batch and the alpha run the Mac lanes (the Mac's unit tests,
replay and package,
eight parallel journeys groups and twelve of thirteen desktop journey groups) on GitHub's `macos-15` Macs;
the thirteenth desktop group,
the journeys GitHub's Mac runs too close to a fixed line,
runs on the project's own Mac (`docs/testing.md`,
"Each Mac job's kind and size"),
and crew requests keep the `native` kind there.
A journey request's Mac part (`journeys.yml`) runs on GitHub's `macos-15` too, unless it holds one of those journeys (`docs/testing.md`, "Journeys on the pull request").
GitHub runs up to 50 of the organization's Mac jobs at once,
so a batch's 22 hosted Mac jobs,
crew requests and outside contributor Mac lanes run side by side,
and the project's own Macs are left to phone checks and that one group.
The other Mac jobs, the fresh Windows 11 check, signing and TestFlight keep their runner variables and stay on the project's own machines.
Use neutral runner registration names that identify platform and queue, not people or machines.
Keep routing labels intact, and verify an ordinary internal batch and release rehearsal select their existing lanes.
Do not share reusable runner workspaces, dependency stores, caches or deployment artifacts with untrusted jobs.

## Outside contributors

An outside contributor's pull request runs only on GitHub's hosted machines, whatever the routing variables say (`docs/testing.md`, "An outside contributor's pull request"):

- the branch check and the docs site's check on hosted Ubuntu;
- the tests the swept batch runs:
  the code checks,
  every Linux test group and journey and the Linux startup fixtures on hosted Ubuntu,
  and the three Mac lanes on hosted macOS with every journey but the thirteenth desktop group's,
  which only the project's Mac grades and the batch runs after the click;
- each journey file the change edits three rounds and then by itself on hosted Ubuntu, and once on hosted macOS;
- the Windows installer's build on hosted Windows, when the change reaches it;
- the Android app's build, JVM tests, pictures and emulator journeys on hosted Ubuntu, when the change reaches it.

A failed test group, Mac lane or Linux journey group first runs its failed test files three more rounds on the same version in its own job, as the swept batch confirms its own, and passes when every round passes (`docs/testing.md`, "An outside contributor's pull request").
When a `contributors.yml` job fails or times out, `contributor-stop.yml` stops the remaining checks in that attempt, including queued Mac jobs; a group under its confirm has not ended, so the stop waits for it.
It starts on GitHub's event, or by `outside-start.yml` for a rerun that workflow asked for.
On each outside pull request attempt it reads the attempt and its jobs from hosted Ubuntu, without checking out code or taking write permission.
It stops each reusable workflow call through its concurrency group, keyed by run, attempt and call.
A completed attempt needs no stop; a rerun has its own groups.
The failing job keeps its log for the failed-check note.

Nothing from an outside change runs on the project's own machines before the captain's merge click.
The click puts it in line for the swept batch, which carries it with its author's own commits under one merge commit, and GitHub reads its pull request merged once the batch merges (`docs/forge.md`, "An outside pull request in a batch").
So from the click on, the batch's checks run it on the project's own machines with the batch's other changes, the fresh Windows 11 check and the signed installer checks included, and that batch's alpha ships it (`docs/alpha.md`); the phone check and TestFlight meet it at the next phone release (`docs/ios.md`).

### How an outside pull request moves

1. **It opens.**
   GitHub starts the contributor agreement check and the Careful review check at once,
   which need no run approval ("The contributor agreement check",
   "The Careful review check");
   every other check waits until a review passed that version or the captain approved its runs.
   The check-file flag labels it `needs triage` ("Intake").
2. **An intake round reads it and proposes.**
   Six times each day an intake round runs (`docs/outside-intake.md`): a read-only crewmate ("Outside intake list") decides from GitHub's metadata alone which items changed since the crew last answered and splits them into batches of up to 20; a fenced reader ("Outside intake read") reads each batch and returns a digest; and a read-only crewmate ("Outside intake round") reads each digest and the task record and drafts a reply for each item, while one "Outside intake picks" task owns the captain's card.
   While either required check fails the pull request waits on its author unread.
   Once both pass, the round judges it against six criteria, among them its size, how it fits `STRATEGY.md`, an agreed need (it closes an issue the project accepted or welcomed, or fixes a bug the round confirms on `main`) and its author allowing edits by maintainers ("Which pull requests reach the review"), and drafts the reply that fits.
   It drafts no run approval: every check but the two above waits for the crew's review.
3. **A send task sends the plain replies, and the captain ticks the rest.**
   A reply that plainly follows the method goes to a send task that never reads the pull request's words: it checks each draft, and sends the ones the captain's intake direction covers with no click (`docs/outside-intake.md`, "The send task").
   Anything odd, or that no direction covers, waits on a card, and the ticked replies go out.
4. **The crew reviews it before any check runs.**
   Once it is accepted and its file list holds a release note or exclusion and every catalog language its English words need,
   the round looks for an open review of it and,
   finding none,
   asks the first mate for one with a `For the first mate: review #N` line while its runs wait,
   filing no follow-up;
   the first mate starts it under the intake rules' standing yes as a fresh review task naming the pull request's number,
   with up to three reviews still reading at once ("The review" in `docs/outside-intake.md`).
   A crewmate reads its whole change against `main`, never runs it, and either asks for changes or passes that exact version in a comment whose hidden last line names it.
   `outside-start.yml` then starts the runs waiting on that version with no click ("Starting a reviewed version").
   A version that changes anything in `.github/` gets a run card instead:
   what the review found,
   each criterion met,
   each check file the change edits and what that edit does,
   the waiting runs and about 1,000 hosted minutes they cost.
   The captain's click on Run its checks approves the runs waiting on that version and nothing else, once any of the project's own batch or alpha checks finish.
   Each new version, whoever pushed it, needs a new review.
5. **GitHub's machines run them, and the crew shows the merge card.**
   The checks in the list above run on the pull request's own version, merged with the current `main`.
   If any check fails, the failed-check note sends the pull request back to its author ("The failed-check note"), and the author's next push brings it back to the round.
   When every failed check also fails on `main`,
   the note tells the author so and the pull request waits on `main` instead:
   `outside-start.yml` reruns its failed jobs once `main` passes ("Once main passes" in `docs/outside-intake.md`).
   Once every check passed, the crewmate shows the merge card with `asks_first`.
   When GitHub cannot merge it as it stands,
   the crew brings it up to date on the author's own branch with an update that leaves the reviewed behavior as it was,
   reviews only that update,
   and lets the checks run again on GitHub's machines,
   on the pass or click the reviewed version had,
   or on the merge click's kept approval ("Carrying it to the merge" in `docs/outside-intake.md`).
6. **The captain approves it into the next batch.**
   Only the captain's click approves the contributor's pull request; no standing rule that lets a change merge on its own covers an outside one.
   The click sends one approving review under the captain's sign-in and puts the approved version in line; the batch carries it unchanged, and its pull request reads merged when the batch merges.
   Once a published release holds the merge, its author gets one reply naming that release, with no click ("When the work ends" in `docs/outside-intake.md`).
   A batch its code fails sends it back, and the captain chooses whether the crew's reply asking its author for changes goes out.
   An author's later push needs a new review and a new click; the crew's own update after the click keeps it, once the crew declares that the update changed nothing reviewed.

The crew's safety rule: a crewmate reviewing an outside pull request runs nothing from it on the project's own machines or the captain's computers before the click; it reads the change and GitHub's runs, and starts nothing on the project's own runners for it.
The fork guard on the project's own runners refuses a job whose pull request comes from another copy of the project in any case.
A check requested by hand carries no pull request, so that guard never sees it; the request itself refuses a version no branch of the project holds ("A check requested by hand").

Routing is not the guard: a pull request runs the check files it carries, so it can send itself to the project's own machines by editing them.
The guards are GitHub's approval of each outside run and the fork guard on the project's own runners.
Set the destination's fork run approval to "Require approval for all external contributors"; the first-time contributor options stop asking once a person has one change merged.
A run starts only after a review read the change,
its check files included;
one in `.github/`,
where a change could choose its own machines,
also takes the captain's click on a run card that shows each check file it edits (`docs/outside-intake.md`,
"The review").
The check files are what decide which checks run, where they run and what installs: `.github/`, `scripts/`, every `package.json` and `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `patches/`, `packaging/` and the `electron-builder*.yml` files.
`check-file-flag.yml` marks such a pull request before anyone approves a run: it labels it `edits checks` and names its check files in one comment, and removes the label once a later version edits none (`scripts/check-file-flag.mjs`).
It also labels a pull request whose changed files GitHub lists only in part, since GitHub lists at most 3,000, and says so in that comment.
It marks and never fails or blocks a pull request, and leaves the project's own pull requests alone.
Like the agreement check below, it runs from the default branch on `pull_request_target`, checks out only its script and `scripts/intake-labels.mjs`, never the pull request's code, uses no secret beyond its own token, holds only issue and pull request writes (GitHub refuses a label on a pull request without pull request writes), and runs on GitHub's hosted Ubuntu (`tests/check-file-flag.test.ts`).
Started by hand with a pull request number, it reads any pull request of the project, its own included, so the flag can be proved before an outside copy exists.
Keep fork workflow write tokens and secrets restricted at the host: an outside pull request gets a read-only token and no secrets.

### Starting a reviewed version

`outside-start.yml` starts an outside version's waiting runs once a review passed it, and reruns failed or cancelled ones (`scripts/intake/start-checks.mjs`).
The conditions it reads again before each start, and its limits, are in `docs/outside-intake.md`, "Check starts".

- It runs from the default branch on GitHub's hosted Ubuntu, one at a time: when a comment holds a review's pass, when a run of `main.yml` ends, and on a timer.
  GitHub often fires this project's timers hours late, and raises no event when an automatic alpha ends.
  So while a version waits only for room, or a run it started has not ended and may need a rerun, the job stays and looks every 10 minutes, and after five hours it starts itself again.
- GitHub raises its usual events for a run this workflow approves, so the early stop and the failed-check note follow by themselves, as after a person's click.
  GitHub documents no event for a rerun that a workflow's own token asks for,
  so this workflow starts `contributor-stop.yml` for each `contributors` rerun,
  and `failed-checks.yml` once a rerun ends and is not rerun at once ("The failed-check note").
  A rerun that ends in the minute between two such jobs, or after a refused write ended one, gets no note until the version's next run ends.
- It has no model.
  It checks out only its own scripts, never the pull request's code, reads what a contributor wrote as data and uses no secret beyond its own token.
- Its token's only write is Actions runs, so it cannot merge, push, approve a review, comment or label; the note it starts can comment and label.
- It approves the newest waiting run of each workflow on that version, `contributors` first, and never a run whose branch is the project's own, since GitHub also holds some of those.
- GitHub counts an approved run as its second attempt, so its third rerun is the fifth.
- It starts and reruns nothing beside a batch,
  main check or release of the project's own or in the 10 minutes after a batch passed,
  and runs at most two outside versions at once,
  one an author,
  and starts at most 20 a day.
  A run GitHub still lists as queued with no change for 24 hours counts for nothing here: GitHub can lose a run before giving it a job, and then neither starts it nor lets anyone cancel it.
- When GitHub refuses a write, its job fails and names the pull request.
- A job reads a passed version with no waiting run once, so when a pull request is closed and reopened at that version, its new runs wait for the next job.
- It looks for a pass among a pull request's last 100 comments; an older one needs a new comment.

`GITHUB_STARTS` in `scripts/intake/sending.mjs`, read from `main` just before each version is started or rerun, turns it off.
Started by hand with a pull request number, it is a dry run that says what it would start or rerun, and why not; with none, it looks at every pull request as the timer does.
`tests/outside-start.test.ts` runs the workflow's own step, and `tests/outside-start.bounded.test.ts` checks the rule in every combination of its facts and every order of six events.

### The failed-check note

`failed-checks.yml` tells an outside pull request's author which checks failed, so the pull request goes back to them before any review starts (`scripts/failed-checks.mjs`).
It starts when `ci`,
`contributors` or `docs-site` finishes a run for a pull request from another copy of the project,
by GitHub's event or,
for a rerun `outside-start.yml` asked for,
by that workflow,
which names the run and its version;
the project's own branches start nothing here.

- It reads every job of that version's newest run of each of the three workflows and keeps the failed and timed-out ones; a run GitHub marked failed without starting a job, such as an unapproved run of a closed pull request, names nothing.
- A run cancelled after one of its jobs failed is read as a failed run: `contributor-stop.yml` cancels the rest of a `contributors` attempt once a job fails, so such a run usually ends cancelled.
  A cancelled run with no failed job, such as a rerun stopped before any job ended, checked nothing and writes nothing, so it leaves an earlier run's comment and label as they were; main's reading below passes over such a run by the same rule.
- It leaves out a job whose check also failed in main's newest finished run of `main.yml` that checked something, matching the check by the innermost level of the job's name without its trigger (`scripts/ci-job-names.mjs`), so the contributor's `Integration tests (Linux; group 1/2)` and main's are one check.
  A cancelled run with no failed job, such as a paused run or one that left an outside merge to the next batch, checked nothing and is passed over; a run cancelled after a job failed, so a newer run could start, still counts.
  Only the jobs `contributors` runs through `verify.yml` and `linux-startup.yml` have a counterpart on main; main runs none of the jobs `ci` and `docs-site` run on a pull request, so those are never left out.
  Whenever main's newest run has any failed job, the comment adds a line saying main is failing too, so a check it names may not be the contributor's to fix.
- It writes one comment per version, saying it was posted automatically and naming each failed job with a link to its log and then, without links, any failed job it left out because main fails it too, and edits that comment when a later workflow of the same version finishes.
- A version whose every failed check also fails on main gets a comment naming those checks without links,
  saying they need nothing from the author and that they run again once `main` passes,
  and no label;
  `outside-start.yml` reruns them then ("Once main passes" in `docs/outside-intake.md`).
- The version's first comment that names a check labels the pull request `waiting on author`; the author's next push takes the label off once both required checks pass ("Intake").
- The comment's hidden first line, `<!-- failed-checks sha=<version> labeled=yes|no waits=author|main|none -->`, records whether the note put the label on and whom the version waits on: its author while the comment names a check, `main` while every failed check also fails on main, and nobody once none fails.
- A run of the same version,
  such as a maintainer's rerun,
  reads the version again;
  once every run of the version ended and nothing the comment names is left for the pull request to fix,
  it edits the comment to say so,
  and when the note put the label on and both required checks pass,
  it takes the label off and adds `needs triage`,
  as the author's push does.
  The note's label comes off this way even after a maintainer's reply asking for changes; only a label already on before the note's first comment stays.
  A later failure at that version names the checks again and puts the label back, as it puts it on after a comment that named none.
- A version the maintainer's crew pushed as an update,
  the `to` of a crew-update mark from an account that can write ("The Careful review check"),
  is no event of the author's,
  so the required checks leave the label on ("Intake");
  the recheck takes it off within 30 minutes once no required check fails,
  since the update answers what the author was asked ("Whose turn it is" in `docs/outside-intake.md`).
  Once every run of `ci`, `contributors` and `docs-site` at that version finished passing and both required checks pass, the note takes off the label its comment put on a version the crew's updates lead from, while that comment still names a check, and adds `needs triage`, as the author's push does; it writes no comment, since the crew's update comment already said what changed.
- A rerun checks the same merge with `main` as the run's first attempt, since GitHub reruns a run at its first commit: it settles a failure main shared by chance, such as a flaky test or a machine fault, but a check that main's own code fix made pass fails again, and the note names it, so the author's next push checks the version against the fixed `main`.
- A run of an older version, once a newer push replaced it, or of a closed pull request writes nothing.

Started by hand with a pull request number, it is a dry run on any pull request of the project: it writes what it would say to the job summary and nothing on the pull request.
GitHub runs a `workflow_run` workflow from the default branch, so it checks out only its script, `scripts/check-file-flag.mjs`, `scripts/ci-job-names.mjs` and `scripts/intake-labels.mjs` from there, never the pull request's code, reads job results from GitHub as data and writes job names, which the pull request's own workflow files choose, only as code, uses no secret beyond its own token, holds only Actions reads and issue and pull request writes, and runs on GitHub's hosted Ubuntu (`tests/failed-checks.test.ts`).

### A check requested by hand

A check requested by hand (`workflow_dispatch`) runs only a version a branch of this project holds.
GitHub hands out any commit a pull request holds, another copy's included, at this project's own address, so a request naming an outside pull request's commit or `refs/pull/<number>/head` would otherwise check out and run the contributor's code on the project's own machines.
`verify.yml`, `source-journeys.yml`, `windows.yml` and `linux-packages.yml`, the workflows whose request names the version it checks (`ref`), open with the same step, "Check a branch of this project holds the requested version":

- it reads the project's branches and tags as commits alone, with no file of any version, and fetches nothing more (`GIT_NO_LAZY_FETCH`);
- it reads the name as `actions/checkout` does: a full commit id, a branch or tag by its full name, or a short name of a branch, else of a tag;
- it passes when a branch holds that commit, whether as its newest version or an older one, and when the request names no version, so the request's own branch runs;
- it refuses a commit only a pull request or a tag holds, any other full name such as `refs/pull/7/head`, and a name no branch or tag has, and the run checks nothing.

In `verify.yml` it is a step of the `request` job, which every other job needs, so no other job of a refused request starts.
In the other three it runs before the checkout of each job that starts the run, every group of `source-journeys.yml` and the build of `windows.yml` and `linux-packages.yml`, and their later jobs need the build, so a refused version never reaches the clean Windows machine and no job checks it out.
Under the routing variables above, those first jobs run on GitHub's hosted machines; on one of the project's own places the step still runs nothing of the version, since it reads commits alone.
A call from another workflow (`main.yml`, `release.yml`, the swept batch, an outside pull request's `contributors.yml`) skips it: the caller chose the version, and an outside pull request's call runs on GitHub's machines alone.
It cannot stop a version someone with push access first put on a branch of the project; that stays the crew's safety rule above.
After a refusal only the steps that run after any failure go on, such as keeping results, and none of them checks out the requested version: a checkout's second try runs only once its first try failed, and the journeys' timing exporter checks out the workflow's own commit.
`tests/requested-version.test.ts` holds the four steps equal, holds that no checkout of the requested version and no later job runs once the step refused, and runs the step against a stand-in for GitHub's address that hands out a pull request's commit, as GitHub does.

### Intake

GitHub sorts each new outside issue and pull request with no model, and a maintainer's reply settles it (`CONTRIBUTING.md`, "What happens after you open an issue or pull request").

- **Forms.**
  `.github/ISSUE_TEMPLATE/` holds three issue forms, a problem (`bug.yml`), an idea (`idea.yml`) and a question (`question.yml`); each labels its issue with its kind and `needs triage`, states the two-working-day answer window and points to `/feedback` in the app (`docs/feedback.md`).
  `config.yml` turns blank issues off and sends a security report to the private address in `CONTRIBUTING.md`.
  A form for reporting a listed panel or runbook (`listing-report.yml`) labels its issue `listing report`, which the registry answers itself ("The registry").
  A fourth form for triage,
  "Feedback from the app" (`from-app.yml`),
  is the one the app's `/feedback` link opens without a GitHub sign-in,
  with its title and one field filled in,
  since GitHub's plain new-issue page shows the form chooser and drops a prefilled body (`docs/feedback.md`).
  An issue `/feedback` files through the API carries no form, so `feedback-labels.yml` adds `needs triage` beside "from-app" and its kind.
- **New pull requests.**
  `check-file-flag.yml` labels a newly opened outside pull request `needs triage` ("Outside contributors").
- **Waiting on the author.**
  After each required check writes its status, it labels an outside pull request `waiting on author` while either required check fails; once both pass on the author's own event (a push, an edit, a reopening or an acceptance), the label comes off and `needs triage` goes on (`scripts/intake-labels.mjs`).
  A maintainer's event never takes the label off here,
  so a reply asking for changes holds although both checks pass,
  until its author answers it or the crew pushes an update;
  after an update the recheck takes the label off within 30 minutes once no required check fails ("Whose turn it is" in `docs/outside-intake.md`).
  A failed run of `ci`, `contributors` or `docs-site` also adds the label through the failed-check note, unless every failed check also fails on `main`, and a passing rerun of that version, or the crew's update of it whose every check passes, takes the note's label off again, even after such a reply ("The failed-check note").
- **The triage mark.**
  `triage-mark.yml` reads each new comment (`scripts/triage-mark.mjs`).
  A comment from an account that can write to the project, judged by GitHub's collaborator permission API and never by the comment's author relation, may end with `<!-- infinitary-triage v1 disposition=NAME -->`.
  Each disposition takes `needs triage` off:

  | Disposition | Labels | Closes |
  | --- | --- | --- |
  | `duplicate` | adds `duplicate` | as not planned |
  | `needs-info` | adds `waiting on author` | no |
  | `accepted` | adds `accepted` and takes `pr-welcome` off | no |
  | `declined` | takes `accepted` off | as not planned |
  | `answered` | none | as completed |
  | `changes-requested` (pull requests only) | adds `waiting on author` | no |
  | `released` | adds `released` | as completed, if still open |
  | `pr-welcome` (issues only) | adds `pr-welcome` and takes `accepted` off | no |

  A disposition that closes nothing opens an issue closed as not planned again,
  such as a declined idea whose author said what the answer missed (`docs/outside-intake.md`,
  "The reply that turns an idea down").
  Every disposition also takes `needs reproduce` and `needs maintainer` off, the labels that hand an issue to the maintainers' own rounds (`docs/outside-intake.md`, "The hand-off").
  Every disposition but the two that wait on the author takes `waiting on author` off too, and a pull request closes with no reason, which GitHub keeps for issues.
  The same mark from anyone else changes nothing, and a name off the list is no mark.
  When an item's own author comments while it is labeled `waiting on author`, the label comes off and `needs triage` goes on, so the next answer reads the reply.
- **The timer.**
  `waiting-on-author.yml` runs each day on hosted Ubuntu and reads only open items labeled `waiting on author` (`scripts/waiting-on-author.mjs`).
  An item starts waiting at the later of the label's newest addition and its author's newest comment, reopening or push.
  After 14 days it gets one reminder; 14 days after that reminder it closes, issues as not planned, with a note inviting a new one that links it.
  Just before either, it asks whose turn the item is from what happened on it (`docs/outside-intake.md`, "Whose turn it is").
  It leaves alone an item that no longer waits on its author, or that intake does not answer.
- **Whose turn it is.**
  `whose-turn.yml` runs every 30 minutes on hosted Ubuntu and reads every open outside issue and pull request (`docs/outside-intake.md`, "Whose turn it is").
  It corrects the labels that say whose turn it is where a failed, late or overlapping run of the scripts above left them wrong or missing (`scripts/turn-labels.mjs`).
  It sets those labels alone, and its page shows how many items wait on each side and which has waited longest.
- **Intake on GitHub.**
  `intake-shadow.yml` runs outside intake's reading,
  drafting and checking on GitHub,
  and writes nothing while `GITHUB_HANDS_OVER` in `scripts/intake/sending.mjs` is false (`docs/outside-intake.md`,
  "On GitHub").
  It starts on a new issue, a new comment, every 30 minutes and by hand, never on a pull request event, and checks out only the default branch.
  A list with no model reads metadata;
  a reader,
  a drafter,
  a checker and a judge run Claude Code with no shell,
  web or write tool,
  signed in by a dedicated Claude plan's token,
  which is a secret of the `intake-agents` environment that admits only `main`;
  a gate with no model stores each decision as a run artifact.
  Before a run starts a batch,
  its list checks with no token that Claude Code starts,
  and a batch whose read failed is neither drafted,
  judged nor checked,
  and is read once more by a later run that day.
  While `GITHUB_HANDS_OVER` is true,
  a job with no model on `main` labels the issues the local rounds answer `needs reproduce` or `needs maintainer`,
  except one labeled `pr-welcome`,
  which it leaves alone.
  While `GITHUB_REPLIES` is true too,
  it first posts each bug reply the gate passed that leaves the issue open,
  as the workflow's bot,
  and applies its mark itself,
  since a bot's comment starts no workflow.
  It reads both settings on `main` just before its first write.
  Another job then starts `intake-handoff.yml`,
  which lists the labeled issues in one artifact.
  The posting job alone holds an issue write and only the two jobs that start the hand-off an Actions write; none of them holds the plan's token, and every other job's token only reads.
  Every job runs on GitHub's hosted Ubuntu with no cache,
  a run starts at most 25 batches,
  and a day uses no more of the plan than 60 full batches of 20 would,
  a smaller one counting as its share (`docs/outside-intake.md`,
  "On GitHub").
- **Bugs reproduced on GitHub.**
  A public repository of its own,
  `infinitary-labs/reproduce-lab`,
  runs the bugs labeled `needs reproduce` with an agent that has a shell,
  so it holds nothing of this repository:
  its token cannot write here,
  and only its environments hold a secret (`docs/outside-intake.md`,
  "Reproduced on GitHub").
  Its two workflow files are copies of `scripts/intake/reproduce/lab` (`tests/intake-reproduce-workflow.test.ts`).
  `intake-lab.yml` reads what it found every 30 minutes,
  from `main` alone,
  and starts `intake-handoff.yml` when that is news.
- **Thanked on GitHub.**
  `intake-thank-yous.yml` thanks the author of each outside issue and merged outside pull request once the work is out, with no model (`docs/outside-intake.md`, "Thanked on GitHub").
  It follows each successful release run on `main`,
  since a release made with the run's own token starts no workflow,
  and also runs every four hours and by hand,
  where it writes nothing unless told to.
  `scripts/intake/thank-yous.mjs` finds an issue's work from the `Outside-issue` lines of `main`'s commits ("The line in the commit"),
  posts each reply once as the workflow's bot and applies the `released` mark itself.
  It reads `GITHUB_THANKS` on `main` just before its first write.
  Its one job runs on GitHub's hosted Ubuntu,
  checks out only its scripts and the method page from the default branch with no file contents of the rest,
  uses no secret beyond its token,
  and holds only issue and pull request writes.
- **The pull request limit.**
  The project's interaction limits allow each account without write access at most 3 open pull requests, drafts not counted; GitHub offers this setting in Settings, Moderation options, Interaction limits, and only the repository's admins can read it through the API (`GET /repos/{owner}/{repo}/interaction-limits/pulls/creation-cap`).

The labels are `needs triage`,
`waiting on author`,
`accepted`,
`released`,
`pr-welcome`,
`needs reproduce`,
`needs maintainer`,
`idea` and `question`,
`from-discord` on an issue the crew filed for a post on Discord (`docs/discord-feedback.md`),
and the registry's `registry listing` and `listing report`,
beside GitHub's defaults and the project's own.
Like the agreement check, the triage mark, the timer and the recheck of whose turn it is check out only their own scripts from the default branch, never a pull request's code.
The timer and the recheck also check out the intake page, for the crewmate line.
All three read words only as data, use no secret beyond their token, hold only issue and pull request writes and run on GitHub's hosted Ubuntu.
None uses `pull_request_target` (`tests/outside-intake.test.ts`).

### The contributor agreement check

An outside pull request merges only once its author accepted the Contributor License Agreement (`CLA.md`, `CONTRIBUTING.md`).
`contributor-agreement.yml` sets the commit status "Contributor License Agreement" on each pull request's newest commit, which a branch rule on `main` requires once the project is public (`scripts/contributor-agreement.mjs`):

- a pull request from one of the project's own branches, a task's or a batch's, passes at once;
- an outside one passes when its author's numeric GitHub id accepted the version named on `CLA.md`'s "Version" line;
- otherwise the author's reply with the agreement's sentence writes one entry to the record and passes, while anyone else's reply accepts nothing;
- until then it fails and leaves one comment saying how to accept.

GitHub keeps one waiting run for each pull request and drops it when a newer one arrives,
so every run reads all of the pull request's comments for the author's reply,
not only the comment that started it.
A reply found that way counts only when it was written or last edited since `CLA.md` last changed on the default branch, so a reply to an older version never accepts a newer one.

The record is a locked issue of the project titled "Contributor License Agreement record", opened by a maintainer; each entry is a comment the Actions token writes there, naming the login, numeric id, pull request, the box or reply, the version and the time, and the check reads back only those comments.
A maintainer is an account with write or admin permission on the project, which the check reads through GitHub's collaborator permission API.
It never reads the issue's author association, because GitHub tells the Actions token that an organization member whose membership is private is only a contributor.
The Actions token comments on a locked issue with its issue write access, and no one outside the project's collaborators can.
Without the issue the check fails on every outside pull request and names what is missing.

It writes on an outside pull request, as the check-file flag does, so it runs from the default branch on `pull_request_target` and `issue_comment` rather than from the pull request's own files, and needs no run approval.
It checks out only its script, `scripts/intake-labels.mjs` and `CLA.md` from the default branch, never the pull request's code, reads the contributor's words as data, uses no secret beyond its own token, holds only issue, pull request and status writes (GitHub refuses its comment on a pull request without pull request writes), and runs on GitHub's hosted Ubuntu.
`tests/contributor-agreement.test.ts` holds each of these.

### The Careful review check

An outside pull request is raised with Infinitary at the Careful rigor level: an independent review and live validation that the review accepted, of its newest version (`CONTRIBUTING.md`, "Infinitary's Careful review").
Infinitary then writes a record at the end of the pull request's story, hidden from its page in HTML comments: no-mistakes' signature line and its v1 attestation, with `producer` set to `infinitary` and a `live_validation` object (`src/core/forge/pipelineAttestation.ts`).
Infinitary writes that record only for a project whose default branch's check files name it, so `careful-review-check.yml` names `no-mistakes-pipeline-attestation` in its opening comment (`docs/forge.md`, "No-mistakes' attestation").
`careful-review-check.yml` sets the commit status "PR raised with Infinitary's Careful review" on each pull request's newest commit (`scripts/careful-review-check.mjs`):

- a pull request from one of the project's own branches, a task's or a batch's, passes at once;
- an outside one passes when its description carries the signature line and its first record parses, has `producer` `infinitary` with a `live_validation` verdict and counts, names the pull request's newest version, and marks review, test and document completed;
- it also passes a record naming an earlier version when the maintainer's crew brought that version up to date to the newest one: comments from accounts that can write, judged by GitHub's collaborator permission, carry crew-update marks leading from the record's version to the newest (`<!-- infinitary-crew-update v1 from=<version> to=<version> -->`, "Carrying it to the merge" in `docs/outside-intake.md`); commit authorship is never read, since a contributor can write any name on a commit;
- otherwise it fails and keeps one comment, edited in place, saying why and how to raise the pull request with Infinitary; once a later version passes, the comment says so.

The status names the live validation's verdict and counts on a pass and the reason on a failure.
A record written by no-mistakes alone fails, since only Infinitary's Careful record counts here.
The check reads the description and newest version live from GitHub's API, never from the event, because a rerun replays its first event's payload.

The record is words in the description, and the author can type it by hand, so the check tells contributors what the project expects and never proves that a review happened.
The app reads the same record onto a merge card about the pull request as the author's word,
display only (`docs/delivery-rigor.md`,
"Someone else's pull request");
it does not read crew-update marks,
so a record the crew carried to a newer version reads there as passed at an earlier version.
It never stands in for reading the change, or any edit to check files before approving a run; the guards stay GitHub's approval of each outside run and the fork guard on the project's own runners.

It writes on an outside pull request, as the agreement check does, so it runs from the default branch on `pull_request_target` (opened, reopened, a push or an edit of the description) rather than from the pull request's own files, and needs no run approval.
It checks out only its script and `scripts/intake-labels.mjs` from the default branch, never the pull request's code, reads the description as data, uses no secret beyond its own token, holds only issue, pull request and status writes, and runs on GitHub's hosted Ubuntu.
Started by hand with a pull request number, it reads any pull request of the project; on one of the project's own it writes its verdict to the job summary alone, so the reading can be proved without changing that pull request's status.
`tests/careful-review-check.test.ts` holds each of these.

### The pull request event policy

GitHub blocks `pull_request_target` in every public project from December 2, 2026 unless an Actions event policy allows it, and a blocked run fails without starting its job.
The check-file flag,
the agreement check,
the Careful review check and the registry all start on it,
and the branch rule on `main` requires the statuses of the agreement and Careful review checks,
so without a policy every merge to `main` would wait,
the swept batch's included.
The project keeps one repository Actions policy,
"From-main pull request checks",
whose body is `.github/actions-event-policy.json`:
active,
targeting those four workflow files by exact path,
and allowing only the events they start on,
`pull_request_target`,
`issue_comment` and `workflow_dispatch`.
A policy is an allowlist: a workflow it targets starts only on an event it names, and every other start fails at GitHub with nothing in the workflow file to show why.
So a new trigger on one of those files, or a new workflow on `pull_request_target`, changes the file and the policy on GitHub in the same change; `tests/actions-event-policy.test.ts` holds the file to the workflows.
Update the policy from the file with `PUT /repos/{owner}/{repo}/actions/policies/{policy_id}`, or under Settings, Actions, Policies, and read it back with `GET /repos/{owner}/{repo}/actions/policies`, which also lists any policy set above the project.
GitHub's evaluate mode, which only records what a policy would block, is for Enterprise plans alone, so the policy is active from its creation.
Workflows the policy does not target stay unrestricted, and none of them starts on `pull_request_target`.

## The registry

The public registry of panels and runbooks is the branch `registry` of this repository.
It holds `listings/`,
one file an item (`listingSchema` in `src/shared/listings.ts`),
`index.json`,
made from those files for the app to read with no sign-in from GitHub's raw address (`docs/personal-panels.md`, "Adding a listed one"),
a README,
`details.json` and `adds.json` ("What the list says beside each listing"),
and, once the nightly job has had a list too long for one night, `checked.json`;
its first two files are `scripts/registry/branch/`.
`index.json` holds one listing a line,
so the 16 MB the app takes at most holds about 30,000.
A branch rule keeps it from being deleted or force pushed, and only an account that can write to the project, or a workflow's own token, can push to it.
`main`, its rule and its batches are untouched by it.

`registry.yml` runs from `main` on `pull_request_target` for pull requests based on `registry` alone,
on GitHub's hosted Ubuntu,
and reads a submission only as data (`tests/registry-workflow.test.ts`).

1. **Check**,
   with no secret and no write (`scripts/registry/check.ts`):
   the pull request is one commit on `registry` that changes one listing file,
   from the account that owns the listed public repository;
   listed versions never change,
   a listing gains one new version or is only taken back,
   and a harmful withdrawal stays;
   a new version's commit passes `checkListing`,
   and every file of it reads as text or as a whole still PNG,
   JPEG,
   GIF or WebP picture small enough,
   in pixels and bytes,
   to reach the model unchanged,
   at most 20 of them (`scripts/registry/pictures.mjs`);
   a panel's preview that breaks a rule below refuses the version, and a panel with none passes.
   It also counts what the item holds, for `details.json`.
   A take-back lists nothing new, so it goes from here to the merge.
2. **Count**: at most 3 reviews an author and 60 in all start in a day, counted one at a time from the registry's own comments; a later one waits.
3. **Review**:
   Claude Opus 5.5 through Claude Code with no tools and no other model,
   as the intake shadow runs its reader,
   reads the files,
   pictures as pictures,
   once for harm and once for whether they do what the listing says (`scripts/registry/review.mjs`).
   The second reading also asks whether each preview shows what the panel's code draws, in the theme its name says,
   with no private details, no claim the code cannot keep and no other company's brand.
   Anything but two clear passes lists nothing,
   and a reading the model's safeguards stop counts as unsure,
   so such a listing is refused and a report on it reaches a maintainer;
   a version whose review fails three times for any reason but the plan's limit is refused.
   The plan's token is the `intake-agents` environment's, and only that step reads it, in a job that can write nothing.
4. **Answer** (`scripts/registry/settle.mjs`): one comment says what happened.
   A passing listing merges with no person once the "Contributor License Agreement" status passes,
   as one commit on `registry` with the pull request's commit as a parent,
   so GitHub reads it merged,
   and the same commit rewrites `index.json` from the listing files and the item's line of `details.json`.

A new pull request carries the label `registry listing`, which keeps it out of outside intake; the check-file flag and the Careful review check leave it alone.
An author who replies `/appeal` to their refused listing gets it labeled `needs maintainer`.
A maintainer lists an appealed item by merging its pull request on GitHub,
and lifts a `withdrawn` mark by editing the listing file on `registry`;
the nightly job puts either into `index.json`,
and `registry-upkeep.yml` started by hand does at once.

`registry-upkeep.yml` holds no secret and starts on no pull request event.

- A "Report a listed panel or runbook" issue,
  labeled `listing report`,
  starts `registry.yml`:
  the reviewer reads the files of the version it names,
  or the newest,
  again for harm,
  with the report as data.
  Only a harmful verdict withdraws the listing (`withdrawn`, reason `harmful`) and labels the issue `needs maintainer`.
  One it is not sure of, one naming an unlisted version or files that cannot be fetched or read, and one whose review fails three times also reach a maintainer, and change nothing.
  A report whose reason is the picture is read the same way, and one that is not harmful then waits for a maintainer with `needs maintainer`.
  A report with nothing to review is answered and closed.
- Every hour it starts again the listings and reports that wait: for the day's cap, a review that could not run, a run that failed, or the agreement.
  It starts reports first, then listings oldest first, and no more than the day's cap still holds;
  once the day's reviews are spent it starts none, only a passed listing whose agreement has come.
  It reads the listings in line 40 a request, with all it needs to know of each, so 1,000 in line cost 25 requests.
  A listing whose newest version has waited three days for its review gets `needs maintainer`, once a version and at most 50 an hour.
  It also starts `registry.yml` to count up to 5 listings whose newest version has no line in `details.json`, such as one a maintainer merged by hand.
  After the agreement check finishes, on any pull request, it starts only a listing that passed and waited for the agreement, among the 80 changed last.
- Each night it marks a listing `withdrawn` with the reason `gone` when its repository is gone or private,
  or a fresh clone no longer holds its newest commit,
  and makes `index.json` again from the listing files (`scripts/registry/gone.mjs`).
  It asks GitHub about 50 repositories a request and clones only one whose commit is not in its default branch's history.
  A question GitHub or git did not answer marks nothing, and neighbors GitHub cannot answer for do not end the night while it answers anything else.
  It sends at most 400 requests,
  which leaves the repository's other workflows most of the hour even at GitHub's standard allowance of 1,000 REST requests and 1,000 GraphQL points,
  and starts nothing new after 20 minutes;
  5,000 listings take about 200.
  It commits what it found after each 1,000 listings,
  and when it cannot look at the whole list it keeps the day it last looked at each in `checked.json`, so the next night starts with those unchecked longest.
  A night GitHub stops answering keeps what it found and fails its run.
  Past 8 MB of `index.json` it opens one issue labeled `needs maintainer`.
  Its last commit holds `adds.json` too.

GitHub ends a request after 10 seconds, so listing files are read 250 a request.
Past 250 files, `index.json` is read first and gives the text of every file whose git blob id it matches, so a merge or a withdrawal asks only for the files the index does not hold as they are.

### What the list says beside each listing

The app refuses a listing with a field it does not know,
so `index.json` and the listing files gain none,
and two more files say the rest.
Neither job that writes them runs anything a person submitted.

`details.json` holds one item a line:
its `id`,
the `commit` it was read from,
and its number of `skills`,
`cardParts` and `panels`.
A line counts only while its commit is the listing's newest.
The check job reads the numbers from the files, never from the author's words, and `scripts/registry/inside.mjs` is the one owner of how:

- a skill is a folder directly in the runbook's skills folder that holds a `SKILL.md`, as the app serves it;
- a card part is an `.html` file in the runbook's parts folder or in a skill's folder;
- a panel is a folder the runbook's manifest names; a listed panel is one panel.

A panel's line also names its `pictures`, each with its `path`, `sha256`, `bytes`, `width` and `height`.
They are `preview-dark.png` and `preview-light.png` at the panel's top folder, each a whole still PNG,
640 pixels wide,
at most 300 KB,
in sRGB colors with no color profile,
and with no hidden details, such as an author's name or a place, beside the picture.
Whoever shows one checks its bytes against `sha256`, so a file changed after the review is not shown.

A maintainer takes a panel's pictures down, and leaves the panel listed, by starting `registry.yml` with its id as `pictures_down`.
Its line then keeps their SHA-256 under `takenDown`, so a later version with the same picture does not bring it back.
The run fails and says why when there was nothing it could take down:
no listing has the id,
the item never listed a picture,
or its newest version has no line yet, which starting `registry.yml` with the id as `details` gives it.
Taking a digest out of `takenDown` on the branch and starting `registry.yml` with the id as `details` shows the picture again.
A hand edit that leaves `details.json` unreadable stops new listings until it is mended, since making the file again would forget what was taken down.

`adds.json` holds how often people added each item:
its `id`,
the `total` and the last 30 days as `month`,
and once for the file the day the numbers run `through`.
The nightly job asks the add counter for them in one request (`scripts/registry/adds.mjs`) and rounds each down to two figures.
An item with fewer than ten has no line, and a month under ten reads 0.
Only ids on the list and not withdrawn are kept.
When the counter does not answer, answers something else, an older day or no item at all, the file stays as it was and the run's log says why.
The counter leaves out a total under ten,
so once every item in the file is corrected to under ten its true answer holds no item, and the old totals stay:
a maintainer then takes those items' lines out of `adds.json` on the branch, and the next night keeps them out.
While the counter says days are flagged, because an item's adds jumped far above its usual,
the job keeps one issue open,
"The add counter flagged days for a maintainer",
labeled `needs maintainer`:
that is how a maintainer hears of them.

## Release environments

At the destination, configure branch rules allowing only `main` on `desktop-release`, `mac-installer-signing`, `ios-release`, `docs-site`, `release-announcement` and `intake-agents`, and on `windows-signing` if Windows signing is enabled.
Do not add a tag rule or a bypass for ordinary branch checks.
Place credentials in the environment of their consumers, not in repository- or organization-wide secret stores accessible from the destination:

| Environment | Credentials |
| --- | --- |
| `desktop-release` | Developer ID certificate and password, App Store Connect values for notarization and the phone gate, download-storage credentials and Homebrew tokens |
| `mac-installer-signing` | Developer ID certificate and password and the App Store Connect values used by signed installer verification |
| `ios-release` | App Store Connect values used for TestFlight readiness, upload, availability and external testing |
| `docs-site` | Docs site publishing credentials |
| `intake-agents` | The Claude plan token, `CLAUDE_CODE_OAUTH_TOKEN`, of GitHub's side of intake (`docs/outside-intake.md`, "On GitHub") and the registry's review ("The registry") |
| `reproduce`, in `infinitary-labs/reproduce-lab` | The same Claude plan's token, `CLAUDE_CODE_OAUTH_TOKEN`, for the agent that reproduces bugs; only `main` there reaches it |
| `planted`, in `infinitary-labs/reproduce-lab` | A made-up `CLAUDE_CODE_OAUTH_TOKEN`, `PLANTED_TOKEN` in `scripts/intake/reproduce/agent.mjs`, which no account has |
| `release-announcement` | The Discord webhook and the X OAuth client ID and secret, rotating refresh token and repository-scoped Environments write token (`docs/alpha.md`, "Announcing a stable") |

The signed installer workflow (`mac-installer.yml`) declares no credentials, and `release.yml` and `verify.yml` call it with `secrets: inherit`: a called workflow reads its job environment's credentials only when its caller hands its secrets on.
The old private project retains its existing secrets and release routes until cutover; its signed installer checks read the same `mac-installer-signing` environment.
On the public project, desktop release rehearsals use the main workflow and publish nothing.
A fresh manual signed installer verification on the public project uses the exact commit of its main dispatch, not a caller-selected branch.
An affected alpha runs the signed installer check before upload using merged release code selected by the protected release workflow.
Reusing an existing verified signed artifact does not invoke the signing build.
Before exposure, rehearse with the actual destination environments and verify signed installers, update feeds, both Homebrew taps and phone release continuity through their authorized checks.
Do not change signing keys or publish a release just to test a workflow change.

## Repository security controls

Enable dependency graph and Dependabot alerts on the destination before visibility changes, and read each back.
GitHub refuses secret scanning and push protection while the repository is private, so turn both on right after the visibility change and read them back.
A scan is not credential clearance; review findings privately and rotate any exposed credential through its owner.
Apply any settings changes only with the repository owner's approval.

### New security alerts

A daily Automation rule, "Daily security alert check", runs every day at 6:00 AM America/Los_Angeles on the project.
The first mate reads the repository's open Dependabot alerts, newest first, through the GitHub sign-in.
Reading alerts needs no approval card.
GitHub's own security updates stay off and the repository has no `dependabot.yml`, so no GitHub-opened fix pull request competes with the crew.

Fix tasks go through the swept batch like any change, never as a pull request merged alone:

1. The first mate starts one fix task, branch `inf/fix-security-alerts`, for alerts no open task names.
   If an open fix task has not pushed yet, it steers that task instead.
   Only one fix task is open at a time.
2. Every severity runs on the same daily cadence.
3. The fix takes the first patched version inside the allowed range.
   For a transitive package it adds a scoped override in `pnpm-workspace.yaml`, since Dependabot cannot pin transitive packages.
   A major bump goes to its own task.
4. Alerts in the two iOS `Package.resolved` files are fixed in the same task; the phone check runs on request.
5. Development-only alerts are fixed too.
6. The crew never dismisses an alert.
   An alert with no safe fix goes on the fix task's card for the captain to decide.
7. The change adds a release-note exclusion, because dependency upgrades are internal work, and runs at Default care.

Merging: a fix merges on its own once all checks pass, unless the change affects actual product behavior; then it asks the captain first.
The first mate sets that task's autonomy on and cites the standing direction.
The rule changes no GitHub setting.

#### Electron patch releases

Dependabot raises no alert when Electron ships a patch release carrying Chromium or V8 security backports, so the same daily run also compares Electron itself.

1. It reads the `electron` version in `package.json` on `main`, an exact version such as `43.8.7`.
2. It lists Electron's release tags of that major through the GitHub sign-in (`GET /repos/electron/electron/git/matching-refs/tags/v43.`).
   Every stable Electron release is tagged there and published to npm under the same version; the first mate reaches GitHub, not npm.
3. It keeps the stable tags, skipping `-alpha`, `-beta` and `-nightly`, and takes the highest by numeric minor and patch.
4. When `package.json` is behind that version and no open task already updates Electron, it files one task, branch `inf/update-electron`, to move Electron to it.
   When an open Electron update task has not pushed yet, it steers that task to the newer version instead.

The Electron update is its own task, never folded into the security alert fix, because a new `electron` version changes the shipped app and runs the signed installer check (`docs/alpha.md`, `signedInstallerChanges`).
It runs at Default care and asks the captain before merging, since it changes the app every person runs.
A new major is a separate decision and is never started from this check.
