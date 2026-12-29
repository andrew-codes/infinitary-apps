/**
 * The words of every wake a crewmate hears, byte for byte (INF-2625's plan, the
 * wakes row; `tests/helpers/wakeWords.ts` says why), except the offered
 * change's wakes in `wakes.words.crewmate.forge.test.ts`, the checks' in
 * `wakes.words.crewmate.checks.test.ts`, the jobs' in
 * `wakes.words.crewmate.jobs.test.ts`, and the captain's moves and a card
 * choice either lane hears in `wakes.words.crewmate.captain.test.ts`. The first
 * mate's wakes are in `wakes.words.firstmate.test.ts`.
 */

import { secretsReceipt } from "../../../tests/helpers/secretsReceipt";
import {
  type CrewmateOtherWakeKind,
  WAKE_PICTURE as PICTURE,
  pinWakeWords,
  WAKE_TASK as TASK,
  type WordsCases,
} from "../../../tests/helpers/wakeWords";
import { SECRET_ASK_WORDS, SECRET_BRING_WORDS } from "../secrets/commandWords";

const completedSecret = await secretsReceipt("completed");
const unknownSecret = await secretsReceipt("unknown");

const give = {
  give: "notes-key",
  secret: "s-4f2a",
  connection: "Notes",
  variable: "NOTES_KEY",
};
const placed = {
  give: "search-key",
  secret: "s-4f2a",
  place: "web-search",
  connection: "Brave Search",
  variable: "API key",
};

const CASES: WordsCases<CrewmateOtherWakeKind> = {
  "review-handoff": [
    {
      name: "a passed review goes directly to its builder (session audit finding E)",
      wake: {
        facts: {
          kind: "review-handoff",
          from: "Review: repair the saved merge",
          head: "0123456789abcdef0123456789abcdef01234567",
          stage: "ship",
          excerpt: "The approval remains bound to the offered change.",
        },
      },
      words:
        "Host handoff from Review: repair the saved merge at 0123456789abcdef0123456789abcdef01234567: The approval remains bound to the offered change.\nThe review passed. Follow your brief's delivery for the reviewed version, then show its completion card. A local-only change needs no push or pull request. Do not bring it up to date merely because the default branch moved. Passing review grants no merge consent. A finding the review settled without asking the captain - its text, or the reviewer's report, says Settled without asking - is listed on your merge card, in a saved story as checked facts, several in one fact when they would not fit: one line of a few words each for what was found, what was done and why it needed no decision, in words for a stranger, such as a project rule, the approved scope or better on every count, never the whole finding again. If you judge a settled fix wrong, leave it unmade and say why in your report: while the review is open, the host returns that report to your reviewer, once per verdict when it brings no new commit, and the reviewer judges the dispute, except while the captain decides, when you restate it after their answer; once the review has passed, name the dispute in needs_firstmate, so it reaches the captain as a question. A reply under your merge card that overturns a settled finding is the captain's decision: make that change.",
    },
    {
      name: "a code pass keeps its reader for proof (F8, replaces the retired first-mate pass)",
      wake: {
        facts: {
          kind: "review-handoff",
          from: "INF-2762",
          head: "4be7c1d90a2f",
          stage: "proof",
          excerpt: "Every pinned word matches; the planned proof has not run.",
        },
      },
      words:
        "Host handoff from INF-2762 at 4be7c1d90a2f: Every pinned word matches; the planned proof has not run.\nThe code passed. Run live proof once after this code review, then report without pushing. The host returns the proof to this reviewer. If this reviewer already read it and found it short, repair the reported gap and rerun only affected proof. If the only missing proof requires a pushed branch, push and finish it beside the checks before the merge card. Resource consent and every captain decision still apply. The project's instructions, a check that asks for a person and the captain's words come before this handoff: when one says to pause or ask before it goes on, go no further and report with stop, why naming that instruction, check or words and until naming what starts it again.",
    },
    {
      name: "a new assignment goes to the same reader (F8, replaces the retired first-mate pass)",
      wake: {
        facts: {
          kind: "review-handoff",
          from: "INF-2761",
          head: "4be7c1d90a2f",
          stage: "reread",
          excerpt: "The committed repair is ready.",
        },
      },
      words:
        "Host handoff from INF-2761 at 4be7c1d90a2f: The committed repair is ready.\nRead the builder's changed head, evidence revision or validation state assigned to this turn, and the captain's newest answer on your Review finding card in the history. When nothing changed since your last verdict and no answer of the captain's is new, this is the builder's answer to your findings at the same version, such as a dispute or a fix only the first mate can route: judge it and record a typed review at this head, keeping each finding the answer leaves open and dropping one it settles. A finding you keep that this answer disputes, or says it cannot make, becomes an ask-user finding for the captain, never the same auto-fix again: the host refuses a review that keeps as auto-fix a finding id it already sent the builder at this version, unless the captain answered or replied under your card since, so record that finding as ask-user or drop it if the answer settles it; a finding with a new id still goes to the builder as a fix. A code pass already recorded at this head makes this a proof read only. A finding you settled without asking that the builder's report disputes becomes an ask-user finding in your review. Read only the difference after an earlier code pass. The review history carries the captain's latest decisions. Report your typed review; the host delivers it directly to the builder. Escalate only a decision or a handoff you cannot complete. The project's instructions, a check that asks for a person and the captain's words come before this handoff: when one says to pause or ask before it goes on, go no further and report with stop, why naming that instruction, check or words and until naming what starts it again.",
    },
    {
      // INF-4338: the captain's choice on the reviewer's own card reaches the
      // builder with no first mate turn.
      name: "the captain's answer on a Review finding card goes to the builder",
      wake: {
        facts: {
          kind: "review-handoff",
          from: "INF-2761",
          head: "4be7c1d90a2f",
          stage: "decision",
          excerpt: 'The captain chose "Keep the copy" on "Keep the Later copy?".',
        },
      },
      words:
        "Host handoff from INF-2761 at 4be7c1d90a2f: The captain chose \"Keep the copy\" on \"Keep the Later copy?\".\nThe captain answered your reviewer's question; the history carries the answer word for word, and it governs. Make the change it chose, if it chose one, under the review's fix rules; commit and report without pushing. The host returns your report to your reviewer, who reads the answer and any new head. Do not ask the first mate to relay it. The project's instructions, a check that asks for a person and the captain's words come before this handoff: when one says to pause or ask before it goes on, go no further and report with stop, why naming that instruction, check or words and until naming what starts it again.",
    },
    {
      // INF-4338's review: after the review closed, no reviewer reads the
      // answer, so the builder delivers a chosen change as a new version.
      name: "the captain's answer after the review closed asks the builder to deliver",
      wake: {
        facts: {
          kind: "review-handoff",
          from: "INF-2761",
          head: "4be7c1d90a2f",
          stage: "decided",
          excerpt: 'The captain chose "Change it" on "Keep the Later copy?".',
        },
      },
      words:
        'Host handoff from INF-2761 at 4be7c1d90a2f: The captain chose "Change it" on "Keep the Later copy?".\nThe captain answered your reviewer\'s question after its review closed; the history carries the answer word for word, and it governs. If it chose a change, make it under the review\'s fix rules, commit it, then push and follow your brief\'s delivery for the new version: a new merge card, with a new review as your rigor asks. If it kept the code as built, nothing more is needed. Do not ask the first mate to relay it.',
    },
  ],
  // INF-7106: the captain's approval started a use its crewmate heard waits on him.
  "secrets-use-started": [
    {
      name: "an approved protected recipient started",
      wake: { facts: { kind: "secrets-use-started", request: completedSecret.request } },
      words: `[fm-op] Secrets request ${completedSecret.request}: started. The captain allowed it and its program is running, so it no longer waits on the captain. You hear once more when it ends. Where your request's reason named a check, the captain's Allow is kept on your Already allowed list as consent for that check; this receipt is not permission for another use or any other external action.`,
    },
  ],
  // INF-1109: completion is metadata, never new permission; an unknown effect must not repeat.
  "secrets-use-ended": [
    {
      name: "a completed protected recipient",
      wake: { facts: { kind: "secrets-use-ended", receipt: completedSecret } },
      words: `[fm-op] Secrets request ${completedSecret.request}: completed. The recipient exited with status ${completedSecret.exitCode}. This is a receipt, not permission for another use or an external action.`,
    },
    {
      // INF-13729, finding 3: files saved beside the script's private copy went without a word.
      name: "a completed protected recipient that left files in its private folder",
      wake: {
        facts: { kind: "secrets-use-ended", receipt: { ...completedSecret, filesRemoved: 3 } },
      },
      words: `[fm-op] Secrets request ${completedSecret.request}: completed. The recipient exited with status ${completedSecret.exitCode}. 3 files the run left in its private folder were removed when it ended. To keep files, name an absolute output folder as an argument and have the script write its files there. This is a receipt, not permission for another use or an external action.`,
    },
    {
      name: "an unknown protected effect",
      wake: { facts: { kind: "secrets-use-ended", receipt: unknownSecret } },
      words: `[fm-op] Secrets request ${unknownSecret.request}: unknown. This is a receipt, not permission for another use or an external action. Do not repeat this request; reconcile what happened before depending on it.`,
    },
    {
      // INF-7106: a run the app's close cut off is told as Secrets opens again.
      name: "a protected run the app's close cut off",
      wake: { facts: { kind: "secrets-use-ended", receipt: unknownSecret, restarted: true } },
      words: `[fm-op] Secrets request ${unknownSecret.request}: unknown. The app closed while this request waited or ran. This is a receipt, not permission for another use or an external action. Do not repeat this request; reconcile what happened before depending on it.`,
    },
  ],
  "secrets-ask-ended": [
    {
      name: "a kept ask",
      wake: {
        facts: {
          kind: "secrets-ask-ended",
          ended: {
            ask: "stripe-key",
            state: "kept",
            secrets: [{ ref: "s-4f2a", name: "Stripe key", place: "test", version: 1 }],
          },
        },
      },
      words:
        "[fm-op] Your ask to keep a secret stripe-key: kept in Secrets: Stripe key (place test) as reference s-4f2a, version 1. Use a secret by its reference; each use still asks the captain unless a saved decision allows it. You never receive a value.",
    },
    {
      name: "an ask the captain did not keep",
      wake: {
        facts: { kind: "secrets-ask-ended", ended: { ask: "stripe-key", state: "not-kept" } },
      },
      words:
        "[fm-op] Your ask to keep a secret stripe-key: the captain chose not to keep it, and nothing was kept. Do not ask again for the same secret unless the captain says to; say in your answer or report that the work still needs it.",
    },
    {
      name: "a withdrawn ask",
      wake: {
        facts: {
          kind: "secrets-ask-ended",
          ended: { ask: "stripe-key", state: "withdrawn", why: SECRET_ASK_WORDS.cancelled },
        },
      },
      words: `[fm-op] Your ask to keep a secret stripe-key ended with nothing kept: ${SECRET_ASK_WORDS.cancelled}`,
    },
  ],
  // INF-17632: the asker hears how its give ended, by name, and that a failure changed nothing.
  "secrets-give-ended": [
    {
      name: "a give the connection holds",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...give, state: "given" } } },
      words:
        "[fm-op] Your give of a secret notes-key: Notes started with reference s-4f2a in NOTES_KEY and uses it at every start. Use the connection's actions as usual; you never receive the value.",
    },
    {
      name: "a give the captain did not allow",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...give, state: "not-given" } } },
      words:
        "[fm-op] Your give of a secret notes-key: the captain chose Not now. Nothing was given, and what it was for is as it was. Do not ask again unless the captain says to; say in your answer or report that the work still needs it.",
    },
    {
      name: "a give whose program did not start with it",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...give, state: "failed" } } },
      words:
        "[fm-op] Your give of a secret notes-key: the captain allowed it, but Notes did not start and answer with reference s-4f2a, or it changed first. Nothing was given, and what it was for is as it was. Check the variable's name, the program and which secret it needs before asking again with a new id.",
    },
    {
      name: "a give whose card went out of date",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...give, state: "changed" } } },
      words:
        "[fm-op] Your give of a secret notes-key: the secret, where it was going or what is allowed there changed while the card waited. Nothing was given, and what it was for is as it was. If the work still needs it, ask again with a new id.",
    },
    {
      name: "a give a restart withdrew",
      wake: {
        facts: { kind: "secrets-give-ended", ended: { give: "notes-key", state: "withdrawn" } },
      },
      words:
        "[fm-op] Your give of a secret notes-key ended before the captain answered. Nothing was given, and what it was for is as it was. If the work still needs it, ask again with a new id.",
    },
    {
      name: "a give the app's close cut off",
      wake: {
        facts: { kind: "secrets-give-ended", ended: { give: "notes-key", state: "unknown" } },
      },
      words:
        "[fm-op] Your give of a secret notes-key: the app closed while where it was going was starting with it, so the outcome is unknown. Read its state before asking again.",
    },
    // INF-17634: the other key fields name the service and its field, never a program or a variable.
    {
      name: "a give a service holds",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...placed, state: "given" } } },
      words:
        "[fm-op] Your give of a secret search-key: Brave Search took reference s-4f2a as its API key and uses it with no further question. You never receive the value.",
    },
    {
      name: "a give a service refused",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...placed, state: "failed" } } },
      words:
        "[fm-op] Your give of a secret search-key: the captain allowed it, but Brave Search did not take reference s-4f2a as its API key: the service refused it or could not be reached, or something changed first. Nothing was given, and what it was for is as it was. Check which secret it needs and the settings you named before asking again with a new id.",
    },
    {
      name: "a give the app's close cut off at a service",
      wake: { facts: { kind: "secrets-give-ended", ended: { ...placed, state: "unknown" } } },
      words:
        "[fm-op] Your give of a secret search-key: the app closed while Brave Search was trying it, so the outcome is unknown. Read its state before asking again.",
    },
  ],
  "secrets-bring-ended": [
    {
      name: "a bring that kept one and skipped one",
      wake: {
        facts: {
          kind: "secrets-bring-ended",
          ended: {
            bring: "vault",
            state: "kept",
            secrets: [
              {
                name: "Vault token",
                place: "Staging",
                outcome: "kept",
                ref: "vault-token",
                version: 1,
              },
              { name: "DB_PASSWORD", place: "", outcome: "skipped" },
            ],
          },
        },
      },
      words:
        "[fm-op] Your bring of secrets from another tool vault ran. Vault token (place Staging): kept as reference vault-token, version 1; DB_PASSWORD: skipped. The source itself is unchanged. Report each name kept and skipped. Use a secret by its reference; each use still asks the captain unless a saved decision allows it. You never receive a value.",
    },
    {
      name: "a failed bring, by its exit code alone",
      wake: {
        facts: {
          kind: "secrets-bring-ended",
          ended: { bring: "vault", state: "failed", exitCode: 3, why: SECRET_BRING_WORDS.failed },
        },
      },
      words: `[fm-op] Your bring of secrets from another tool vault failed with exit code 3: ${SECRET_BRING_WORDS.failed} Do not run the tool's command yourself to see why; say in your report what failed.`,
    },
    {
      name: "a bring the captain did not make",
      wake: {
        facts: { kind: "secrets-bring-ended", ended: { bring: "vault", state: "not-brought" } },
      },
      words:
        "[fm-op] Your bring of secrets from another tool vault: the captain chose not to bring them, and nothing was kept. Do not ask again unless the captain says to.",
    },
  ],
  "responses-cancelled": [
    {
      name: "over prose guidance",
      wake: {
        facts: {
          kind: "responses-cancelled",
          requests: ["rq-41", "rq-42"],
          guidance: "Stop the comparison; the captain chose the first option.",
        },
      },
      words:
        "Stop the comparison; the captain chose the first option.\n\nThe first mate cancelled response requests rq-41, rq-42. Their history remains; do not submit new answers for those requests.",
    },
    {
      name: "over typed guidance",
      wake: {
        facts: {
          kind: "responses-cancelled",
          requests: ["rq-43"],
          guidance: { kind: "crewmate-tab-line", words: "Skip the iOS part." },
        },
      },
      words:
        "The captain typed this to you in your task's Crewmate tab, where they read your session as you work.\nTreat it as their direct guidance: do what their words need, and answer through your work and your next report, never with an acknowledgement or a card about having read it.\nPutting the change in, discarding it, continuing on another model, a fresh try after they reject the result, or unrelated work is not yours: report the captain's words verbatim with needs_firstmate, so the first mate runs it.\nWhen their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming the Crewmate tab, so the first mate records them as their standing override; carry on with what their words already allow.\nThe captain's words, verbatim:\n\u2064Skip the iOS part.\u2064\n\nThe first mate cancelled response requests rq-43. Their history remains; do not submit new answers for those requests.",
    },
  ],
  "response-request": [
    {
      name: "over prose guidance",
      wake: {
        facts: {
          kind: "response-request",
          requestId: "rq-41",
          guidance: "Which of the two splits keeps the replay numbers still?",
        },
      },
      words:
        "Which of the two splits keeps the replay numbers still?\n\nResponse requested: rq-41. In infinitary-task-axi report.responses name request_id, a stable response_id, and status answered or not-yet-answered. The report text is your exact response. Submission saves it and queues the first mate immediately, even while work continues. Ordinary reports do not answer this request. When the answer belongs in your card's thread, write it there with infinitary-card-axi reply and response instead: that line is your response and the captain's answer, which the first mate does not repeat; an interim line is neither.",
    },
    {
      name: "over typed guidance",
      wake: {
        facts: {
          kind: "response-request",
          requestId: "rq-44",
          guidance: { kind: "crewmate-tab-line", words: "How long will the journeys take?" },
        },
      },
      words:
        "The captain typed this to you in your task's Crewmate tab, where they read your session as you work.\nTreat it as their direct guidance: do what their words need, and answer through your work and your next report, never with an acknowledgement or a card about having read it.\nPutting the change in, discarding it, continuing on another model, a fresh try after they reject the result, or unrelated work is not yours: report the captain's words verbatim with needs_firstmate, so the first mate runs it.\nWhen their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming the Crewmate tab, so the first mate records them as their standing override; carry on with what their words already allow.\nThe captain's words, verbatim:\n\u2064How long will the journeys take?\u2064\n\nResponse requested: rq-44. In infinitary-task-axi report.responses name request_id, a stable response_id, and status answered or not-yet-answered. The report text is your exact response. Submission saves it and queues the first mate immediately, even while work continues. Ordinary reports do not answer this request. When the answer belongs in your card's thread, write it there with infinitary-card-axi reply and response instead: that line is your response and the captain's answer, which the first mate does not repeat; an interim line is neither.",
    },
  ],
  "away-copy-kept": [
    {
      name: "back with unmerged work, the task now on the computer that holds the ref",
      wake: {
        facts: {
          kind: "away-copy-kept",
          computer: "Mac mini",
          folder: "/Users/builder/Library/Application Support/infinitary/work/worktrees/479823ee",
          kept: {
            sha: "9f2c1e4b7a0d3c5e8f1a2b4c6d8e0f1a3b5c7d9e",
            ref: "refs/infinitary/away-copy/479823ee/1795000000000",
          },
          here: true,
        },
      },
      words:
        "Mac mini, which your task moved off while it was out of reach, is back. Its conversation there is closed, so it no longer runs your task. The working copy your task left there stays there, at /Users/builder/Library/Application Support/infinitary/work/worktrees/479823ee. What it held that never merged - its later commits and its uncommitted edits, saved as one commit 9f2c1e4 - is in your project's repository at refs/infinitary/away-copy/479823ee/1795000000000. Compare it with your working copy (git diff HEAD refs/infinitary/away-copy/479823ee/1795000000000) and take what your task still needs; nothing of it is applied for you. Keep working without restarting; this notice changes nothing else.",
    },
    {
      name: "back with unmerged work, the task on another computer that cannot reach the ref",
      wake: {
        facts: {
          kind: "away-copy-kept",
          computer: "Mac mini",
          kept: {
            sha: "9f2c1e4b7a0d3c5e8f1a2b4c6d8e0f1a3b5c7d9e",
            ref: "refs/infinitary/away-copy/479823ee/1795000000000",
          },
          here: false,
        },
      },
      words:
        "Mac mini, which your task moved off while it was out of reach, is back. Its conversation there is closed, so it no longer runs your task. The working copy your task left there, if any, stays there. What it held that never merged - its later commits and its uncommitted edits, saved as one commit 9f2c1e4 - is kept at refs/infinitary/away-copy/479823ee/1795000000000 in your project on the computer the first mate lives on, which your working copy cannot reach. If your task still needs it, report that with needs_firstmate, naming the ref. Keep working without restarting; this notice changes nothing else.",
    },
    {
      name: "back holding nothing unmerged",
      wake: {
        facts: { kind: "away-copy-kept", computer: "Mac mini", here: true },
      },
      words:
        "Mac mini, which your task moved off while it was out of reach, is back. Its conversation there is closed, so it no longer runs your task. The working copy your task left there, if any, stays there. It held nothing that never merged beyond what your working copy started from. Keep working without restarting; this notice changes nothing else.",
    },
  ],
  // INF-15290: a started task moved off a computer that runs work, and the close there ran its stops.
  "left-computer-leftovers": [
    {
      name: "a stop ran and the job the captain asked to keep stayed running",
      wake: {
        facts: {
          kind: "left-computer-leftovers",
          computer: "Mac mini",
          leftovers: {
            stops: [{ label: "the dev server", outcome: "ran" }],
            programs: [],
            holders: "checked",
            kept: [
              {
                id: "s2",
                label: "the nightly backup",
                check: "launchctl print gui/501/com.example.nightly-backup",
                remove: "launchctl bootout gui/501/com.example.nightly-backup",
                folder:
                  "/Users/builder/Library/Application Support/infinitary/work/kept/479823ee-s2",
                account: "builder",
              },
            ],
          },
        },
      },
      words:
        'Your task no longer runs on Mac mini, and the app closed its conversation there: job "the nightly backup" keeps running; stop "the dev server" ran. Nothing that stopped there starts again for you: if your work still needs it, such as a server, start it where your task runs now and register its stop there. The job the captain asked you to keep keeps running on Mac mini and is listed under Kept running, so do not set it up again; your task\'s close decides it as it decides any job you keep. Keep working without restarting; this notice changes nothing else.',
    },
    {
      name: "a stop failed and a program survived the end request and the kill",
      wake: {
        facts: {
          kind: "left-computer-leftovers",
          computer: "Mac mini",
          leftovers: {
            stops: [{ label: "the preview server", outcome: "failed", exitCode: 1 }],
            programs: [{ pid: 48211, name: "node", outcome: "survived" }],
            holders: "checked",
          },
        },
      },
      words:
        'Your task no longer runs on Mac mini, and the app closed its conversation there: stop "the preview server" failed (exit 1); node (48211) is still running. What did not stop may still run on Mac mini, and no cleanup look there will find it, since the task\'s folder there goes: name it in your report so the captain can stop it. Keep working without restarting; this notice changes nothing else.',
    },
    {
      name: "two kept jobs and nothing else",
      wake: {
        facts: {
          kind: "left-computer-leftovers",
          computer: "Mac mini",
          leftovers: {
            stops: [],
            programs: [],
            holders: "checked",
            kept: [
              {
                id: "s1",
                label: "the nightly backup",
                check: "launchctl print gui/501/com.example.nightly-backup",
                remove: "launchctl bootout gui/501/com.example.nightly-backup",
                folder:
                  "/Users/builder/Library/Application Support/infinitary/work/kept/479823ee-s1",
                account: "builder",
              },
              {
                id: "s3",
                label: "the status page",
                check: "curl -fsS http://127.0.0.1:8080/health",
                remove: "launchctl bootout gui/501/com.example.status-page",
                folder:
                  "/Users/builder/Library/Application Support/infinitary/work/kept/479823ee-s3",
                account: "builder",
              },
            ],
          },
        },
      },
      words:
        'Your task no longer runs on Mac mini, and the app closed its conversation there: job "the nightly backup" keeps running; job "the status page" keeps running. The jobs the captain asked you to keep keep running on Mac mini and are listed under Kept running, so do not set them up again; your task\'s close decides them as it decides any job you keep. Keep working without restarting; this notice changes nothing else.',
    },
  ],
  // INF-13042: the first mate arriving on the computer whose work service ran the task.
  "work-handed-over": [
    {
      name: "reopened while idle",
      wake: { facts: { kind: "work-handed-over", running: false } },
      words:
        "Your first mate moved to the computer your task already ran on and took over the work that computer ran for it. Your conversation reopened here as it was. Your working copy stays at the same path, and your evidence, your card bodies and your handed files were moved into the folders your messages name now. Paths in your earlier messages that name your task's folders name the old ones, so use the ones your messages name now. Keep working without restarting; this notice changes nothing else.",
    },
    {
      name: "reopened after its turn was stopped for the hand-over",
      wake: { facts: { kind: "work-handed-over", running: true } },
      words:
        "Your first mate moved to the computer your task already ran on and took over the work that computer ran for it. Your conversation reopened here as it was. Your working copy stays at the same path, and your evidence, your card bodies and your handed files were moved into the folders your messages name now. Paths in your earlier messages that name your task's folders name the old ones, so use the ones your messages name now. Your turn was under way when the work was handed over, and it stopped where nothing was lost: read your task's record, then carry on from where it stopped.",
    },
  ],
  // INF-15034: every end of a task's move, naming what left the line for it and where the task runs now.
  "computer-move-ended": [
    {
      name: "landed with one run that left the line",
      wake: {
        facts: {
          kind: "computer-move-ended",
          computer: "Mac mini",
          runs: [{ processors: 4, memoryMib: 8192 }],
          goesOn: true,
        },
      },
      words:
        "Your task moved to Mac mini and runs there now. A heavy run that waited in line when the move began kept its place: 4 processors and 8192 MiB. Run the same command again with the same processors and memory, and it rejoins Mac mini's line at its place, its wait counted from when it first joined; a run with other processors or memory joins at the back. Carry on with your task from where its record shows it stands.",
    },
    {
      name: "landed with nothing in line, in the backlog",
      wake: { facts: { kind: "computer-move-ended", computer: "Mac mini", runs: [] } },
      words:
        "Your task moved to Mac mini and runs there now. None of its heavy runs left the line for the move.",
    },
    {
      name: "failed with two runs that left the line",
      wake: {
        facts: {
          kind: "computer-move-ended",
          computer: "MacBook Pro",
          stayed: { to: "Mac mini", reason: "Mac mini could not open the working copy." },
          runs: [
            { processors: 1, memoryMib: 64 },
            { processors: 2, memoryMib: 4096 },
          ],
          goesOn: true,
        },
      },
      words:
        "Your task's move to Mac mini did not finish: Mac mini could not open the working copy. It stays on MacBook Pro, with its work and conversation. 2 heavy runs that waited in line when the move began kept their places: 1 processor and 64 MiB; 2 processors and 4096 MiB. Run the same command again with the same processors and memory, and it rejoins MacBook Pro's line at its place, its wait counted from when it first joined; a run with other processors or memory joins at the back. Carry on with your task from where its record shows it stands.",
    },
    {
      name: "called off while stopped",
      wake: {
        facts: {
          kind: "computer-move-ended",
          computer: "MacBook Pro",
          stayed: { to: "Mac mini" },
          runs: [],
        },
      },
      words:
        "Your task's move to Mac mini was called off. It stays on MacBook Pro, with its work and conversation. None of its heavy runs left the line for the move.",
    },
  ],
  "task-policies-changed": [
    {
      name: "with the guidance the new facts select",
      wake: {
        facts: {
          kind: "task-policies-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          policies: {
            delivery: { value: "direct-pr", source: "project" },
            autonomy: { value: true, source: "task" },
            rigor: { value: "reviewed", source: "task", requested: "reviewed" },
            revision: 2,
          },
          guidance: ["# Careful\nAn independent review reads the committed version."],
        },
      },
      words:
        'Current policies for INF-2696: {"delivery":{"value":"direct-pr","source":"project"},"autonomy":{"value":true,"source":"task"},"rigor":{"value":"reviewed","source":"task","requested":"reviewed"},"revision":2}. These replace earlier delivery/care/merging instructions, not scope. Keep working without restarting; never start queued work from this notice. Before the next push or merge, perform any validation/review the new care requires. Retain published work, the existing pull request, evidence, repair counts and all unrelated holds. A lower care removes only policy-owned requirements. Explicit self-merging permission can release an already-ready result: the first mate rechecks every requirement and uses the existing settle path, without another approval click. It grants no permission past other decisions, explicit withdrawal holds, dependencies, caps or failed checks. Ask-first cancels unsent merges; a merge already sent cannot be stopped. Read the current record before acting.\n\nGuidance the new facts select, which your instructions did not carry:\n\n# Careful\nAn independent review reads the committed version.',
    },
    {
      name: "with no key and no guidance",
      wake: {
        facts: {
          kind: "task-policies-changed",
          task: { id: TASK.id, key: "", title: TASK.title },
          policies: {
            delivery: { value: "direct-pr", source: "project" },
            autonomy: { value: false, source: "project" },
            rigor: { value: "standard", source: "project", requested: "standard" },
            revision: 1,
          },
        },
      },
      words:
        'Current policies for 479823ee: {"delivery":{"value":"direct-pr","source":"project"},"autonomy":{"value":false,"source":"project"},"rigor":{"value":"standard","source":"project","requested":"standard"},"revision":1}. These replace earlier delivery/care/merging instructions, not scope. Keep working without restarting; never start queued work from this notice. Before the next push or merge, perform any validation/review the new care requires. Retain published work, the existing pull request, evidence, repair counts and all unrelated holds. A lower care removes only policy-owned requirements. Explicit self-merging permission can release an already-ready result: the first mate rechecks every requirement and uses the existing settle path, without another approval click. It grants no permission past other decisions, explicit withdrawal holds, dependencies, caps or failed checks. Ask-first cancels unsent merges; a merge already sent cannot be stopped. Read the current record before acting.',
    },
  ],
  "review-from-card": [
    {
      name: "the press started a review of a newer commit than the card offered, with edits not committed",
      wake: {
        facts: {
          kind: "review-from-card",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          review: {
            key: "INF-2701",
            head: "0123456789abcdef0123456789abcdef01234567",
            offered: "fedcba9876543210fedcba9876543210fedcba98",
            uncommitted: true,
          },
        },
      },
      words:
        "The captain pressed Review carefully on your merge card, and the app started review INF-2701 of your committed version 0123456, newer than fedcba9 on that card; edits you have not committed are not in it. Do not ask the first mate to start a review of this version: its findings and verdict reach you as any review's do.",
    },
    {
      name: "the press started no review",
      wake: {
        facts: {
          kind: "review-from-card",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          undone: "INF-2696 has no commits on its branch to review yet.",
        },
      },
      words:
        "The captain pressed Review carefully on your merge card, and the app could not start its review: INF-2696 has no commits on its branch to review yet. The first mate heard this with the reason and starts the review or tells the captain what stops it, so do not ask it again.",
    },
  ],
  "plan-critique-findings": [
    {
      name: "findings go to the planner once, with the captain's press words (#426)",
      wake: {
        facts: {
          kind: "plan-critique-findings",
          task: { id: TASK.id, key: "INF-426", title: TASK.title },
          cardId: "card-9c09d82d",
          earlier: false,
          verdict: "findings",
          findings: [
            {
              id: "F1",
              seriousness: "serious",
              where: "part phone-sync",
              sentence: "The plan syncs the phone before the desktop keeps the record.",
              instead: "Keep the record on the desktop first and let the phone read it.",
              way: "change-plan",
              evidence: "docs/ios.md says the phone adds no feature the desktop lacks.",
            },
            {
              id: "F2",
              seriousness: "worth-raising",
              where: "section Why",
              sentence:
                "The plan picks a weekly digest without asking how often the captain wants it.",
              instead: "Ask the captain whether daily or weekly fits.",
              way: "ask-captain",
              evidence: "The captain's words name no frequency.",
            },
          ],
          model: "Opus 5.5",
          words: "Check the phone part",
        },
      },
      words:
        "The captain pressed Critique on your plan card card-9c09d82d, and an independent critic on Opus 5.5 read it, without your session. Their words with the press, verbatim: \"Check the phone part\". Its findings:\n- F1 (serious, you can settle it from the code and the captain's words) at part phone-sync: The plan syncs the phone before the desktop keeps the record. Instead: Keep the record on the desktop first and let the phone read it. Evidence: docs/ios.md says the phone adds no feature the desktop lacks.\n- F2 (worth-raising, only the captain's choice settles it) at section Why: The plan picks a weekly digest without asking how often the captain wants it. Instead: Ask the captain whether daily or weekly fits. Evidence: The captain's words name no frequency.\n\nWeigh each one yourself against the code and the captain's words; you hear these findings once and no second critique reads your answer. Where you agree, change the plan. Where it is a real tradeoff only the captain can settle, ask it on the card as a question with both views, yours and the critic's. Where you disagree, say why in one sentence. Then revise the same card, under the same id, and add one folded section, <details><summary>Critique findings</summary>, holding each finding in a line with what you did about it. Report once the card is revised.",
    },
    {
      name: "a clear critique of an earlier version (#426)",
      wake: {
        facts: {
          kind: "plan-critique-findings",
          task: { id: TASK.id, key: "INF-426", title: TASK.title },
          cardId: "card-9c09d82d",
          earlier: true,
          verdict: "clear",
          findings: [],
        },
      },
      words:
        "The captain pressed Critique on your plan card card-9c09d82d, and an independent critic read it, without your session. It read an earlier version than the card shows now; weigh each finding against the current plan. It found the plan's direction and shape sound and raised nothing. The card already says so; leave it as it is unless you see something yourself.",
    },
  ],
  "review-advice": [
    {
      name: "advice goes to the reviewer once, with the captain's press words and a new option",
      wake: {
        facts: {
          kind: "review-advice",
          task: { id: TASK.id, key: "INF-2761", title: TASK.title },
          cardId: "card-7d10a4be",
          earlier: false,
          questions: [
            {
              question: "retry-limit",
              correct: "partly",
              evidence:
                "src/upload.ts:41 retries without a limit, but only while the window is open.",
              pick: "five",
              new_options: [
                { id: "stop-on-close", label: "Stop when the window closes", size: "small" },
              ],
              why: "Five tries fit the upload limit.",
            },
          ],
          model: "Grok 5 Heavy",
          words: "Is there a smaller way?",
        },
      },
      words:
        "The captain pressed Advise on your Review finding card card-7d10a4be, and an independent advisor on Grok 5 Heavy read it and the change, without your session. Their words with the press, verbatim: \"Is there a smaller way?\". Its advice, by each question's control name:\n- retry-limit: is the finding correct? partly. Evidence: src/upload.ts:41 retries without a limit, but only while the window is open. It would pick five: Five tries fit the upload limit. New option stop-on-close: Stop when the window closes (small).\n\nWeigh each point yourself against the change you read and the captain's words; you hear this advice once and nothing reads your answer but the captain. Where you agree that another option is better, move data-inf-recommended to it and rewrite your pick line. Where you agree that a new option belongs, add it to the question with its rough size and its row in the tradeoff table. Where you agree that the finding is wrong, take its question off the card and list it under Settled without asking you, with what was found and why it does not hold. Where you disagree, keep the question as it is and say why in one sentence under it.\nThen revise the same card with infinitary-card-axi emit, under the same id, and add one folded section, <details><summary>Advice from Grok 5 Heavy</summary>, holding each point in the advisor's own words with what you did about it. If no question is left, revise it into a note with no actions that says which findings you withdrew and why, and report a new review record at your assigned head without them. Otherwise report without a new review record once the card is revised, then stay idle.",
    },
    {
      name: "advice on an earlier version that finds the finding wrong",
      wake: {
        facts: {
          kind: "review-advice",
          task: { id: TASK.id, key: "INF-2761", title: TASK.title },
          cardId: "card-7d10a4be",
          earlier: true,
          questions: [
            {
              question: "retry-limit",
              correct: "no",
              evidence: "src/upload.ts:52 already stops after three tries.",
              pick: "keep",
              new_options: [],
              why: "The code already does what the finding asks.",
            },
          ],
        },
      },
      words:
        "The captain pressed Advise on your Review finding card card-7d10a4be, and an independent advisor read it and the change, without your session. It read an earlier version than the card shows now; weigh each point against the current card. Its advice, by each question's control name:\n- retry-limit: is the finding correct? no. Evidence: src/upload.ts:52 already stops after three tries. It would pick keep: The code already does what the finding asks.\n\nWeigh each point yourself against the change you read and the captain's words; you hear this advice once and nothing reads your answer but the captain. Where you agree that another option is better, move data-inf-recommended to it and rewrite your pick line. Where you agree that a new option belongs, add it to the question with its rough size and its row in the tradeoff table. Where you agree that the finding is wrong, take its question off the card and list it under Settled without asking you, with what was found and why it does not hold. Where you disagree, keep the question as it is and say why in one sentence under it.\nThen revise the same card with infinitary-card-axi emit, under the same id, and add one folded section, <details><summary>Advice</summary>, holding each point in the advisor's own words with what you did about it. If no question is left, revise it into a note with no actions that says which findings you withdrew and why, and report a new review record at your assigned head without them. Otherwise report without a new review record once the card is revised, then stay idle.",
    },
  ],
  "task-override-changed": [
    {
      name: "standing",
      wake: {
        facts: {
          kind: "task-override-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          override: { words: "merge it once it is green", holds: ["asks-first"], until: "task" },
        },
      },
      words:
        "The captain's standing override on this task, recorded by the first mate: their words pass asking first for the rest of this task: \"merge it once it is green\". Where their words reach a consent ask of your own, such as their plan's allowance, they are that consent and you do not ask again; for a check that declares what it uses, a validation effect or a write infinitary-forge-axi write would keep that these words cover, name standing as its allowance. An effect still needs exact independent clearance. Keychain or signing access, writes outside the project and browser handoffs still ask. Only their words take it back.",
    },
    {
      name: "taken back",
      wake: {
        facts: {
          kind: "task-override-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          override: { words: "merge it once it is green", holds: ["asks-first"], until: "version" },
          withdrawn: true,
        },
      },
      words:
        "The captain took back their standing override on this task: asking first hold again, and their earlier words no longer stand in for your consent asks.",
    },
    {
      // INF-7021: the words are a heard direction's, so the override lasts
      // only while that revision does.
      name: "standing from a direction",
      wake: {
        facts: {
          kind: "task-override-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          override: {
            words: "Release checks may run and merge without asking me.",
            holds: ["checks"],
            until: "task",
            direction: { id: "release-checks", revision: 2 },
          },
        },
      },
      words:
        "The captain's standing override on this task, recorded by the first mate: their words pass the checks for the rest of this task: \"Release checks may run and merge without asking me.\". Where their words reach a consent ask of your own, such as their plan's allowance, they are that consent and you do not ask again; for a check that declares what it uses, a validation effect or a write infinitary-forge-axi write would keep that these words cover, name standing as its allowance. An effect still needs exact independent clearance. Keychain or signing access, writes outside the project and browser handoffs still ask. Only their words take it back. These words are the captain's direction d:release-checks, revision 2: the override ends when that direction is revised or retired.",
    },
    {
      name: "ended by its direction",
      wake: {
        facts: {
          kind: "task-override-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          override: {
            words: "Release checks may run and merge without asking me.",
            holds: ["checks"],
            until: "task",
            direction: { id: "release-checks", revision: 2 },
          },
          withdrawn: true,
          directionChanged: true,
        },
      },
      words:
        "The captain's direction d:release-checks was revised or retired, so the standing override on this task that cited it ended: the checks hold again, and its words no longer stand in for your consent asks.",
    },
  ],
  // INF-3170 piece 2: the captain's yes on a crewmate's card, served as one list.
  "task-allowed-changed": [
    {
      name: "a yes beside the override, one carried from the attempt it retries",
      wake: {
        facts: {
          kind: "task-allowed-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          allowed: {
            override: { words: "merge it once it is green", holds: ["asks-first"], until: "task" },
            allowances: [
              {
                words: 'Use my account, on the card "Run the sign-in check on your account"',
                covers: "Signing in with the captain's own account for the sign-in check",
                card: "card-1",
                at: 1,
                from: { key: "INF-2695", title: "Fix the sign-in check" },
              },
            ],
          },
        },
      },
      words: [
        "Already allowed, as the app recorded it from the captain's own words and clicks on this task:",
        "- The captain's standing override on this task, recorded by the first mate: their words pass asking first for the rest of this task: \"merge it once it is green\". Where their words reach a consent ask of your own, such as their plan's allowance, they are that consent and you do not ask again; for a check that declares what it uses, a validation effect or a write infinitary-forge-axi write would keep that these words cover, name standing as its allowance. An effect still needs exact independent clearance. Keychain or signing access, writes outside the project and browser handoffs still ask. Only their words take it back.",
        '- The captain\'s yes on INF-2695 "Fix the sign-in check", whose work this is (card-1): "Use my account, on the card "Run the sign-in check on your account"". What it covers, as its card said it: "Signing in with the captain\'s own account for the sign-in check".',
        "Where an ask of yours falls inside an entry, it is that consent: do not ask again; for a write infinitary-forge-axi write would keep, name the entry's card as its allowance, except a yes the action gate kept, which lets only its own call run, once. A browser handoff and anything no entry names still ask. Only the captain's words take an entry back.",
      ].join("\n"),
    },
    {
      name: "the last yes taken back",
      wake: {
        facts: {
          kind: "task-allowed-changed",
          task: { id: TASK.id, key: "INF-2696", title: TASK.title },
          allowed: { allowances: [] },
          takenBack: {
            words: "Yes, use it",
            covers: "The captain's plan's allowance for the load test",
          },
        },
      },
      words:
        'The captain took back their yes "Yes, use it", which covered "The captain\'s plan\'s allowance for the load test": ask again before anything it covered.\n\nNothing is recorded as already allowed on this task now.',
    },
  ],
  "idle-nudge": [
    {
      name: "plain",
      wake: { facts: { kind: "idle-nudge", thread: false } },
      words:
        "You stopped with nothing running and nothing up for the captain to decide. Either finish with your report and merge card, as your instructions say, or say what blocks you.",
    },
    {
      name: "a thread naming its cards",
      wake: {
        facts: {
          kind: "idle-nudge",
          thread: true,
          waiting: [
            { id: "card-a", title: "Guardrails ready" },
            { id: "card-b", title: "Split plan" },
          ],
        },
      },
      words:
        'The captain wrote under your cards "Guardrails ready" (card-a) and "Split plan" (card-b) and you have not answered: answer in each card\'s thread with infinitary-card-axi reply, naming its card_id, or pass your answer as the reply of its infinitary-card-axi emit revision under the same id, naming their message in answers_message.',
    },
    {
      name: "a thread naming a merge card",
      wake: {
        facts: {
          kind: "idle-nudge",
          thread: true,
          waiting: [{ id: "card-m", title: "Edit commands in place" }],
          merge: true,
        },
      },
      words:
        "The captain wrote under your card \"Edit commands in place\" (card-m) and you have not answered: answer in that card's thread with infinitary-card-axi reply, naming its card_id, or pass your answer as the reply of that card's infinitary-card-axi emit revision under the same id, naming their message in answers_message. On your merge card, when their words change the work, do not answer before the revised version is ready: post one line with infinitary-card-axi reply and interim true saying what you are doing, then answer with the revised card once the checks on the version you pushed pass. The app keeps the card from them until then.",
    },
    {
      name: "a thread naming none",
      wake: { facts: { kind: "idle-nudge", thread: true } },
      words:
        "The captain wrote under your card and you have not answered: answer in the thread with infinitary-card-axi reply, or pass your answer as the reply of your infinitary-card-axi emit revision, naming their message in answers_message.",
    },
    {
      name: "a thread outranking a note and a step",
      wake: {
        facts: {
          kind: "idle-nudge",
          thread: true,
          note: { id: "card-n", title: "Coverage measured" },
          step: true,
        },
      },
      words:
        "The captain wrote under your card and you have not answered: answer in the thread with infinitary-card-axi reply, or pass your answer as the reply of your infinitary-card-axi emit revision, naming their message in answers_message.",
    },
    {
      name: "a note up on a step",
      wake: {
        facts: {
          kind: "idle-nudge",
          thread: false,
          note: { id: "card-n", title: "Coverage measured" },
          step: true,
        },
      },
      words:
        'You stopped with nothing running, and the note "Coverage measured" (card-n) is up, asking the captain nothing. This task is a step whose answer the next step builds on: your report is that answer, and it takes no merge card - a card is only for something the captain must decide or see before the next step can start. If that note is your outcome and only the captain can act next, infinitary-task-axi report with waiting_on_captain naming it; do not post it again. Otherwise either report the whole answer, if your report does not carry it yet, or say what blocks you. If it already does, nothing is left for you: say so in one line, and the first mate decides the next step.',
    },
    {
      name: "a note up on an answer task",
      wake: {
        facts: {
          kind: "idle-nudge",
          thread: false,
          note: { id: "card-n", title: "Coverage measured" },
          answer: true,
        },
      },
      words:
        'You stopped with nothing running, and the note "Coverage measured" (card-n) is up, asking the captain nothing. This task\'s deliverable is an answer, shown on your card marked answering; it takes no merge card. If that note is your outcome and only the captain can act next, infinitary-task-axi report with waiting_on_captain naming it; do not post it again. Otherwise, when nothing is left for you, infinitary-task-axi report with finished true - saying so in words does not close the task - or say what blocks you.',
    },
    {
      name: "a note up on ordinary work",
      wake: {
        facts: {
          kind: "idle-nudge",
          thread: false,
          note: { id: "card-n", title: "Coverage measured" },
        },
      },
      words:
        'You stopped with nothing running, and the note "Coverage measured" (card-n) is up, asking the captain nothing. If that note is your outcome and only the captain can act next, infinitary-task-axi report with waiting_on_captain naming it; do not post it again. Otherwise either finish with your report and merge card, as your instructions say, or say what blocks you.',
    },
    {
      name: "a step",
      wake: { facts: { kind: "idle-nudge", thread: false, step: true } },
      words:
        "You stopped with nothing running and nothing up for the captain to decide. This task is a step whose answer the next step builds on: your report is that answer, and it takes no merge card - a card is only for something the captain must decide or see before the next step can start. Either report the whole answer, if your report does not carry it yet, or say what blocks you. If it already does, nothing is left for you: say so in one line, and the first mate decides the next step.",
    },
    {
      name: "an answer task",
      wake: { facts: { kind: "idle-nudge", thread: false, answer: true } },
      words:
        "You stopped with nothing running and nothing up for the captain to decide. This task's deliverable is an answer, shown on your card marked answering; it takes no merge card. Either post that card, or when nothing is left for you, infinitary-task-axi report with finished true - saying so in words does not close the task - or say what blocks you.",
    },
  ],
  "turn-resumed": [
    {
      name: "after an update on a named computer",
      wake: { facts: { kind: "turn-resumed", stopped: "update", computer: "Builder" } },
      words:
        "Your last turn stopped part way while Infinitary on Builder was updated; it is back now. Carry on where you left off. Before you repeat a step, check what already took effect - your working copy and branch, a push, a pull request, a job or workflow you started, a card you showed - rather than doing it twice.",
    },
    {
      name: "after an update here",
      wake: { facts: { kind: "turn-resumed", stopped: "update" } },
      words:
        "Your last turn stopped part way while Infinitary was updated; it is back now. Carry on where you left off. Before you repeat a step, check what already took effect - your working copy and branch, a push, a pull request, a job or workflow you started, a card you showed - rather than doing it twice.",
    },
    {
      name: "after a quit",
      wake: { facts: { kind: "turn-resumed", stopped: "quit" } },
      words:
        "Your last turn stopped part way when the app closed - a quit or an update; it is open again. Carry on where you left off. Before you repeat a step, check what already took effect - your working copy and branch, a push, a pull request, a job or workflow you started, a card you showed - rather than doing it twice.",
    },
  ],
  "attachments-dropped": [
    {
      name: "over prose",
      wake: { facts: { kind: "attachments-dropped", guidance: "Match this screenshot." } },
      words: "[image attachments could not be kept - ask to resend]\n\nMatch this screenshot.",
    },
    {
      name: "over typed guidance",
      wake: {
        facts: {
          kind: "attachments-dropped",
          guidance: { kind: "crewmate-tab-line", words: "Match this screenshot." },
        },
      },
      words:
        "[image attachments could not be kept - ask to resend]\n\nThe captain typed this to you in your task's Crewmate tab, where they read your session as you work.\nTreat it as their direct guidance: do what their words need, and answer through your work and your next report, never with an acknowledgement or a card about having read it.\nPutting the change in, discarding it, continuing on another model, a fresh try after they reject the result, or unrelated work is not yours: report the captain's words verbatim with needs_firstmate, so the first mate runs it.\nWhen their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming the Crewmate tab, so the first mate records them as their standing override; carry on with what their words already allow.\nThe captain's words, verbatim:\n\u2064Match this screenshot.\u2064",
    },
  ],
  "attachments-kept": [
    {
      name: "over prose",
      wake: {
        facts: {
          kind: "attachments-kept",
          guidance: "Match this screenshot.",
          attachments: [PICTURE],
        },
      },
      words: "Match this screenshot.\n\n[attached: 1 picture: settings.png]",
    },
    {
      name: "over typed guidance",
      wake: {
        facts: {
          kind: "attachments-kept",
          guidance: { kind: "crewmate-tab-line", words: "Match this screenshot." },
          attachments: [
            PICTURE,
            { ...PICTURE, id: "a2", name: "after.png", file: "m-118/after.png" },
          ],
        },
      },
      words:
        "The captain typed this to you in your task's Crewmate tab, where they read your session as you work.\nTreat it as their direct guidance: do what their words need, and answer through your work and your next report, never with an acknowledgement or a card about having read it.\nPutting the change in, discarding it, continuing on another model, a fresh try after they reject the result, or unrelated work is not yours: report the captain's words verbatim with needs_firstmate, so the first mate runs it.\nWhen their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming the Crewmate tab, so the first mate records them as their standing override; carry on with what their words already allow.\nThe captain's words, verbatim:\n\u2064Match this screenshot.\u2064\n\n[attached: 2 pictures: settings.png, after.png]",
    },
  ],
  "kept-merge-guidance": [
    {
      name: "over prose",
      wake: {
        facts: {
          kind: "kept-merge-guidance",
          issuer: "captain",
          guidance: "Rename the test too.",
          mark: 3,
        },
      },
      words:
        "Rename the test too.\n\n[kept merge] The captain's merge approval on this task stands, so these words of theirs hold its merge until you declare their impact: infinitary-change-axi check captainGuidance with mark 3 - none if they leave the approved work as it was, changed-work if they change it (then put up a new merge card when the work is ready).",
    },
    {
      name: "over typed guidance",
      wake: {
        facts: {
          kind: "kept-merge-guidance",
          issuer: "captain",
          guidance: {
            kind: "thread-reply",
            card: { id: "card-a", title: "Split the wakes file" },
            words: "Rename the test too.",
          },
          mark: 4,
        },
      },
      words:
        "The captain replied in the thread on your card. Do the work their words need first, then answer at once, before unrelated work: always give one short answer in the thread, one to three sentences, whether or not the card changes, with infinitary-card-axi reply(card_id, text) - prose only - and, when their words change what the card should say, also revise it with infinitary-card-axi emit under the same id (pass the answer as its reply parameter to do both in one call, saying what you changed and under which heading; every revision while you answer needs its own). Your answer names their message in answers_message, by its number below; until a line does, the card keeps showing them the version they replied under. Then report. Their reply keeps your card on their screen beside its thread, and the thread shows what you are doing as you work; never acknowledge their words or announce a plan: they read your answer. When the work will take more than a few minutes, first post one line with infinitary-card-axi reply and interim true saying what you are doing; it keeps their reply waiting for your answer. On your merge card, when their words change the work, post that one interim line, then answer with the revised card once the checks on the version you pushed pass: the app keeps the card from them until then, and a question the rework raises goes on a card of its own. On your answering card of an answer task, when their words, however put, say they are finished with your answer and ask, correct or approve nothing, answer naming answers_message with signs_off true: it closes the card as read and the task as answered, and nothing more is owed. Thanks or an acknowledgement that they read it, alone, ends nothing: answer it in the thread with no mark, leave the card and its choices up, and relay it to no one as an ending. On your decision, when their words decide what it asks, however put, answer naming answers_message with settles: what they decided, in a few words. Its choices go and their message stays its answer; with continues, go on with the work they decided; without it, an answer task closes as answered and the first mate hears their words and your line, so put your answer in that line. The host refuses settles on a card only their click answers (a merge, settle, write or host action, browser hand-off, allows or validation_request); there its choices stay for their click, so answer in the thread without settles. When their words ask to see your card later, however put (in a couple of hours, tomorrow morning, once another task closes, when they say), answer naming answers_message with puts_off: that moment, in an action's until shape. The card leaves Waiting on you and the same card comes back then with its choices. A check_back hides no card and the card waits on them while it is up, so never promise to raise it again yourself; the host refuses puts_off on another's card or the app's own step, so there answer in the thread and leave the card up. When their words ask to continue this same work on another model, named or described, report them verbatim with needs_firstmate naming this card's id and leave the card up: a model switch keeps the task's cards and their unsent picks. Putting the change in, discarding it, a fresh try after they reject the result, or unrelated work is not yours: close your card with infinitary-card-axi close and report the captain's words verbatim with needs_firstmate naming this card's id, so the first mate runs it. When their words pass one of the app's holds or tell you to go on without asking them, report them verbatim with needs_firstmate naming this card's id, so the first mate records them as their standing override; carry on with what their words already allow.\nCard \"Split the wakes file\" (card-a).\nThe captain's words, verbatim:\n\u2064Rename the test too.\u2064\n\n[kept merge] The captain's merge approval on this task stands, so these words of theirs hold its merge until you declare their impact: infinitary-change-axi check captainGuidance with mark 4 - none if they leave the approved work as it was, changed-work if they change it (then put up a new merge card when the work is ready).",
    },
  ],
  "kept-merge-stopped": [
    {
      name: "a kept merge's conflict goes to the task as one repair row (INF-10951 part 2)",
      wake: {
        facts: {
          kind: "kept-merge-stopped",
          issuer: "captain",
          wait: "conflict",
          head: "0123456789abcdef0123456789abcdef01234567",
          place: "GitHub",
          text: "This branch has conflicts that must be resolved.",
        },
      },
      words:
        "[fm-op] The captain's kept merge of your approved change stopped: GitHub cannot merge 0123456789abcdef0123456789abcdef01234567: it conflicts with, or is behind, the branch work goes into. Bring the branch up to date with that branch, run what your project's rules ask of a change rebuilt or brought up to date like this, which can be nothing before the push, or your validation again if no rule covers it, push, and read the current check facts. When you push a new version, declare it with infinitary-change-axi check conflictRepair from 0123456789abcdef0123456789abcdef01234567: impact none keeps the captain's approval and the app merges once its checks pass, with no new merge card; changed-work ends the approval and you put up a new merge card. The host's words: This branch has conflicts that must be resolved.",
    },
    {
      name: "a queue's removal of the approved version",
      wake: {
        facts: {
          kind: "kept-merge-stopped",
          issuer: "captain",
          wait: "host-removed",
          head: "0123456789abcdef0123456789abcdef01234567",
          place: "GitHub",
          text: "The merge queue removed the pull request.",
        },
      },
      words:
        "[fm-op] The captain's kept merge of your approved change stopped: GitHub removed 0123456789abcdef0123456789abcdef01234567 from the merge queue of its branch without merging it. Read why on the pull request's page (failed checks of the queue's group, a conflict with the branch, or someone removed it). Fix a fault in the change in a new version; with nothing left to change, answer the removal with infinitary-change-axi check's answered verdict at 0123456789abcdef0123456789abcdef01234567, and the app sends that version to the queue once more when your turn ends. When you push a new version, declare it with infinitary-change-axi check conflictRepair from 0123456789abcdef0123456789abcdef01234567: impact none keeps the captain's approval and the app merges once its checks pass, with no new merge card; changed-work ends the approval and you put up a new merge card. The host's words: The merge queue removed the pull request.",
    },
  ],
  "repair-returned": [
    {
      name: "the captain's words bring the builder back after a repair moved the change (INF-10951 part 2)",
      wake: {
        facts: {
          kind: "repair-returned",
          taskKey: "INF-2696",
          transcript: "crewmates/479823ee/s-78.jsonl",
          from: "1111111",
          to: "2222222",
        },
      },
      words:
        "[fm-op] While your conversation was ended and your approved change waited to merge, a separate repair conversation worked on this task (INF-2696). It moved the change from version 1111111 to 2222222: read what changed with git log 1111111..2222222 before you act. Its transcript is saved at crewmates/479823ee/s-78.jsonl; read only the parts you need. Its reports are on your task's record. The captain's words that brought you back follow.",
    },
  ],
  "conversation-restart": [
    {
      name: "a repair of the approved change opens a fresh conversation (INF-10951 part 2)",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: {
            from: "s-77",
            changed: "repair",
            issuer: "captain",
            level: "normal",
            head: "0123456789abcdef0123456789abcdef01234567",
            at: 1700000000000,
          },
          taskKey: "INF-2696",
          brief: "Bring wakes.ts under 2,000 lines.",
          earlier: "crewmates/479823ee/s-77.jsonl",
        },
      },
      words:
        "Your conversation has restarted: the captain approved your change, and while it waited to merge your earlier conversation ended. Something now needs the approved change repaired, so you continue in a new conversation that repairs it. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done. If you need more, the transcript of your earlier conversation is saved at crewmates/479823ee/s-77.jsonl; read only the parts you need.\n\nThe captain's merge approval covers version 0123456789abcdef0123456789abcdef01234567, and the change's story is saved on your task's record as it was approved: keep its title and What changed unless the repair changes the work.\n\nRepair only what the message below asks: bring the branch up to date, fix what failed, or answer what the host reports. Never redo the approved work. When you push a new version, declare it with infinitary-change-axi check conflictRepair from the approved version (or the last accepted repair): impact none keeps the captain's approval, and the app merges once checks pass, with no new merge card; changed-work ends the approval and you put up a new merge card under the task's current policy; unknown holds the merge until an independent crewmate assesses it. Compare behavior, never only the files or the line count.\n\nOnce the version waits to merge again, this conversation ends; the captain's words bring back the conversation that built the change.\n\nYour task's brief, as you first received it:\n\nBring wakes.ts under 2,000 lines.\n\nThe message that brought you back follows.",
    },
    {
      name: "renewed instructions, with its brief and transcript",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: { from: "s-77", changed: ["prompt"], parts: { update: true, words: true } },
          taskKey: "INF-2696",
          brief: "Bring wakes.ts under 2,000 lines.",
          earlier: "crewmates/479823ee/s-77.jsonl",
        },
      },
      words:
        "Your conversation has restarted: the app was updated, and the instructions and tools you started this task under changed. A reopened conversation would have kept the old ones, so you continue in a new conversation on the current ones. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done. If you need more, the transcript of your earlier conversation is saved at crewmates/479823ee/s-77.jsonl; read only the parts you need.\n\nYour task's brief, as you first received it:\n\nBring wakes.ts under 2,000 lines.\n\nThe message that brought you back follows.",
    },
    {
      name: "a conversation that would not open",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: { from: "s-77", changed: "unopenable" },
          taskKey: "INF-2696",
        },
      },
      words:
        "Your conversation has restarted: your earlier conversation could not be reopened, so you continue in a new one. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done.\n\nThe message that brought you back follows.",
    },
    {
      name: "a task moved to another computer",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: { from: "s-77", changed: "computer", to: "Builder" },
          taskKey: "INF-2696",
        },
      },
      words:
        "Your conversation has restarted: your task moved to Builder, where your working copy, your evidence, your card bodies and your handed files were moved with it, in the folders your messages name now. Paths in your earlier messages and your brief name the folders on the computer it left, so use the ones your messages name now. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done.\n\nThe message that brought you back follows.",
    },
    {
      // The crossing map's told words for a move off a computer that runs work (moveCrossing.ts).
      name: "a task moved off a computer that runs work",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: {
            from: "s-77",
            changed: "computer",
            to: "this computer",
            left: { on: "Mac mini" },
          },
          taskKey: "INF-2696",
        },
      },
      words:
        "Your conversation has restarted: your task moved to this computer, where your working copy, your evidence, your card bodies and your handed files were moved with it, in the folders your messages name now. Paths in your earlier messages and your brief name the folders on the computer it left, so use the ones your messages name now. What stays on Mac mini: the jobs the captain asked you to keep, which keep running there, listed under Kept running; any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again; the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have. What ended on Mac mini when your task left it: files git ignores that the move was not asked to keep, which went with the old working copy; the files in your temporary folder and anything else you wrote in your task's folder outside the folders that moved, removed with the task's folder there; the stops you registered there, which ran when the task's conversation there closed. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done.\n\nThe message that brought you back follows.",
    },
    {
      // The crossing map's told words for a move off the first mate's computer, named for the crewmate now elsewhere.
      name: "a task moved off the first mate's computer",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: {
            from: "s-77",
            changed: "computer",
            to: "Builder",
            left: { on: "the computer where your first mate lives", home: true },
          },
          taskKey: "INF-2696",
        },
      },
      words:
        "Your conversation has restarted: your task moved to Builder, where your working copy, your evidence, your card bodies and your handed files were moved with it, in the folders your messages name now. Paths in your earlier messages and your brief name the folders on the computer it left, so use the ones your messages name now. What stays on the computer where your first mate lives: the files in your temporary folder and anything else you wrote in your task's folder outside the folders that moved, which the first mate can hand you if you need one; the files of a share you drafted, which stay on the first mate's computer, where its card's click still publishes them, though following or drafting one needs this task there; the stops you registered there, which run at your task's close; the jobs the captain asked you to keep, which keep running there; any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again; the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have. What ended on the computer where your first mate lives when your task left it: files git ignores that the move was not asked to keep, which went with the old working copy. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done.\n\nThe message that brought you back follows.",
    },
    {
      // Only a task whose commands run in a container is told of one: its stops may run there (docs/worker-environments.md, "Its life").
      name: "a task with a container moved off the first mate's computer",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: {
            from: "s-77",
            changed: "computer",
            to: "Builder",
            left: {
              on: "the computer where your first mate lives",
              home: true,
              inContainer: true,
            },
          },
          taskKey: "INF-2696",
        },
      },
      words:
        "Your conversation has restarted: your task moved to Builder, where your working copy, your evidence, your card bodies and your handed files were moved with it, in the folders your messages name now. Paths in your earlier messages and your brief name the folders on the computer it left, so use the ones your messages name now. What stays on the computer where your first mate lives: the files in your temporary folder and anything else you wrote in your task's folder outside the folders that moved, which the first mate can hand you if you need one; the files of a share you drafted, which stay on the first mate's computer, where its card's click still publishes them, though following or drafting one needs this task there; the stops you registered there, which run at your task's close, or in your container there before it goes; the jobs the captain asked you to keep, which keep running there; any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again; the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have. What ended on the computer where your first mate lives when your task left it: files git ignores that the move was not asked to keep, which went with the old working copy. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done.\n\nThe message that brought you back follows.",
    },
    {
      name: "a task moved off a computer out of reach",
      wake: {
        facts: {
          kind: "conversation-restart",
          restart: {
            from: "s-77",
            changed: "computer",
            to: "this computer",
            leftBehind: { on: "Mac mini", head: "9f2c1e4b7a0d3c5e8f1a2b4c6d8e0f1a3b5c7d9e" },
          },
          taskKey: "INF-2696",
        },
      },
      words:
        "Your conversation has restarted: your task moved to this computer while Mac mini, where it ran, was out of reach, so nothing came from Mac mini. Your working copy starts at commit 9f2c1e4, the newest of your commits that the computer the first mate lives on held, and your task folders hold only what that computer had of them. What stays on Mac mini: commits after the one you continue from, edits you had not committed and files git did not track, in the working copy kept there; files git ignores, in the working copy kept there; the evidence, card bodies and handed files you wrote there that the first mate's computer did not hold; the files in your temporary folder there; the jobs the captain asked you to keep, which keep running there; any Allow for this task the captain gave a program there, which covers runs there only, so a run where you are now asks again; the stopped page and the sites your task browser was signed in to there, which the browser where you are now does not have. What ends on Mac mini once it is back: a turn of yours still running there, which ends once that computer is back; commands you started there that were still running, which end once that computer is back; the stops you registered there, which run once that computer is back; your task browser's page there, which closes once that computer is back. Check your working copy against your record before you act, and redo what it lacks. When Mac mini is back, the app keeps that copy and tells you where it is. Paths in your earlier messages and your brief name the folders on Mac mini, so use the ones your messages name now. Your earlier conversation is not in this one.\n\nYou are continuing your task, not starting it. What you committed and changed is in your working copy, and your reports, your last card and your brief are on your task's record: read it with infinitary-task-axi tasks (key INF-2696) before you act, and do not redo work it shows done.\n\nThe message that brought you back follows.",
    },
  ],
  "batch-repair-refused": [
    {
      name: "declared fix could not be carried in the held batch",
      wake: {
        facts: {
          kind: "batch-repair-refused",
          role: "fix",
          head: "1111111111111111111111111111111111111111",
          held: "2222222222222222222222222222222222222222",
          reason: "conflicts with the held batch",
          change: "PR #12",
          url: "https://example.test/pull/12",
        },
      },
      words:
        "Your declared fix at 1111111111111111111111111111111111111111 could not be carried in the held batch PR #12 (https://example.test/pull/12): conflicts with the held batch. Nothing was pushed and the batch stays held at 2222222222222222222222222222222222222222. Rebuild your fix on 2222222222222222222222222222222222222222, push and confirm or approve a new version, or withdraw the declaration with infinitary-change-axi check batch.fix false.",
    },
    {
      name: "declared fix refused with a verified base distinct from the held batch version",
      wake: {
        facts: {
          kind: "batch-repair-refused",
          role: "fix",
          head: "1111111111111111111111111111111111111111",
          held: "4444444444444444444444444444444444444444",
          base: "2222222222222222222222222222222222222222",
          reason: "conflicts with the moved default branch",
          change: "PR #12",
          url: "https://example.test/pull/12",
        },
      },
      words:
        "Your declared fix at 1111111111111111111111111111111111111111 could not be carried in the held batch PR #12 (https://example.test/pull/12): conflicts with the moved default branch. Nothing was pushed and the batch stays held at 4444444444444444444444444444444444444444. Rebuild your fix on 2222222222222222222222222222222222222222, push and confirm or approve a new version, or withdraw the declaration with infinitary-change-axi check batch.fix false.",
    },
    {
      name: "held member approval ended, told to the batch's repair",
      wake: {
        facts: {
          kind: "batch-repair-refused",
          role: "member",
          other: "INF-42",
          head: "3333333333333333333333333333333333333333",
          held: "2222222222222222222222222222222222222222",
          reason: "its approval ended while the batch was held",
          cause: "approval",
          trial: true,
        },
      },
      words:
        "Held batch member INF-42 at 3333333333333333333333333333333333333333 could not be carried in the early run with the held batch: its approval ended while the batch was held. Nothing was pushed and the batch stays held at 2222222222222222222222222222222222222222. INF-42's crewmate can re-approve the held version 3333333333333333333333333333333333333333, or you can send INF-42 back from the held batch with infinitary-change-axi check batch.sendBack.",
    },
    {
      name: "held member combine refusal, told to the member's crewmate",
      wake: {
        facts: {
          kind: "batch-repair-refused",
          role: "member",
          head: "3333333333333333333333333333333333333333",
          held: "2222222222222222222222222222222222222222",
          reason: "its pushed branch is no longer at the approved version",
          cause: "combine",
        },
      },
      words:
        "Your change in the held batch at 3333333333333333333333333333333333333333 could not be carried in the held batch: its pushed branch is no longer at the approved version. Nothing was pushed and the batch stays held at 2222222222222222222222222222222222222222. Let the batch's repair send your change back from the held batch, or ask the first mate with infinitary-task-axi report needs_firstmate to try the held batch again if the cause can clear (approving a new version waits in line for the next batch).",
    },
    {
      name: "held member combine refusal, told to the batch's repair",
      wake: {
        facts: {
          kind: "batch-repair-refused",
          role: "member",
          other: "INF-42",
          head: "3333333333333333333333333333333333333333",
          held: "2222222222222222222222222222222222222222",
          reason: "its pushed branch is no longer at the approved version",
          cause: "combine",
        },
      },
      words:
        "Held batch member INF-42 at 3333333333333333333333333333333333333333 could not be carried in the held batch: its pushed branch is no longer at the approved version. Nothing was pushed and the batch stays held at 2222222222222222222222222222222222222222. Send INF-42 back from the held batch with infinitary-change-axi check batch.sendBack, or ask the first mate with infinitary-task-axi report needs_firstmate to try the held batch again if the cause can clear.",
    },
  ],
  "quiet-look": [
    {
      name: "a check-back's look names it and when it is due (INF-11333's tried words)",
      wake: {
        facts: {
          kind: "quiet-look",
          wait: { kind: "check-back", waitingFor: "the release run", until: 5_400_000 },
          dueMs: 2_160_000,
        },
      },
      words:
        'Nothing new has arrived; this message only keeps your conversation ready. You still wait for your check-back: "the release run", and the app wakes you in about 36 minutes, when your check-back is due. End this turn now with no tool call.',
    },
    {
      name: "a look while the check watch waits on the change's own checks",
      wake: { facts: { kind: "quiet-look", wait: { kind: "checks" } } },
      words:
        "Nothing new has arrived; this message only keeps your conversation ready. You still wait for the checks on your change, which the app watches, and the app wakes you when they finish. End this turn now with no tool call.",
    },
    {
      name: "a look while a watched workflow run goes",
      wake: { facts: { kind: "quiet-look", wait: { kind: "run", name: "Release", runId: 4211 } } },
      words:
        "Nothing new has arrived; this message only keeps your conversation ready. You still wait for Release (run 4211), which the app watches, and the app wakes you when that run ends. End this turn now with no tool call.",
    },
    // The review of the captain's pick on INF-18127: a look names the run the crewmate asked about.
    {
      name: "a look while a newer run goes in place of a cancelled one",
      wake: {
        facts: {
          kind: "quiet-look",
          wait: { kind: "run", name: "Release", runId: 4212, replaced: 4211 },
        },
      },
      words:
        "Nothing new has arrived; this message only keeps your conversation ready. You still wait for Release (run 4212, watched in place of run 4211, which was cancelled after a newer run of its workflow started on its branch), which the app watches, and the app wakes you when that run ends. End this turn now with no tool call.",
    },
    {
      name: "a look under the first mate's hold names its reason",
      wake: {
        facts: {
          kind: "quiet-look",
          wait: { kind: "hold", reason: "after the batch", until: 5_400_000 },
          dueMs: 4_200_000,
        },
      },
      words:
        'Nothing new has arrived; this message only keeps your conversation ready. You still wait for the first mate\'s hold: "after the batch", and the app wakes you in about 70 minutes, when the hold ends. End this turn now with no tool call.',
    },
    // Issue #2533's approved plan: "The words name the builder and what it owes."
    {
      name: "a reviewer's look while its builder fixes findings",
      wake: {
        facts: {
          kind: "quiet-look",
          wait: { kind: "builder", builder: "INF-2696", owes: "findings" },
        },
      },
      words:
        "Nothing new has arrived; this message only keeps your conversation ready. You still wait for INF-2696 to answer the findings of your review, and the app wakes you when it hands its work back. End this turn now with no tool call.",
    },
    {
      name: "a reviewer's look while its builder clears a block",
      wake: {
        facts: {
          kind: "quiet-look",
          wait: { kind: "builder", builder: "INF-2696", owes: "blocked" },
        },
      },
      words:
        "Nothing new has arrived; this message only keeps your conversation ready. You still wait for INF-2696 to clear what blocked your review, and the app wakes you when it hands its work back. End this turn now with no tool call.",
    },
    {
      name: "a reviewer's look while its passed code waits for the live proof",
      wake: {
        facts: {
          kind: "quiet-look",
          wait: { kind: "builder", builder: "INF-2696", owes: "proof" },
        },
      },
      words:
        "Nothing new has arrived; this message only keeps your conversation ready. You still wait for INF-2696 to run its live proof, since its code passed your review, and the app wakes you when it hands its work back. End this turn now with no tool call.",
    },
  ],
  "task-priority-changed": [
    {
      name: "a waiting crewmate's task raised from normal to urgent (INF-17214)",
      wake: { facts: { kind: "task-priority-changed", from: 2, to: 0 } },
      words:
        "Your task's priority changed from normal (P2) to urgent (P0). If something you asked for at the old priority still waits its turn, such as a check that has not started, ask for it again at the new one, and leave what has started. This notice ends nothing you wait for and changes neither your scope nor your instructions. When nothing needs asking again, it needs no tool call and no report; when asking again changes what you wait for, report that.",
    },
  ],
  "named-task-changed": [
    {
      name: "a task the card names started a day after its last revision (INF-16227, the PR #2043 card)",
      wake: {
        facts: {
          kind: "named-task-changed",
          card: {
            id: "card-guidance-pr-2043-design-guidance",
            title: "Send the design guidance to PR #2043's contributor?",
            revisedAt: Date.UTC(2026, 11, 20, 1, 0),
          },
          task: { key: "INF-14553", title: "Build the design guidance the contributor asked for" },
          change: "started",
          at: Date.UTC(2026, 11, 21, 4, 0),
        },
      },
      words:
        '[fm-op] Your open card "Send the design guidance to PR #2043\'s contributor?" (card-guidance-pr-2043-design-guidance) names INF-14553 "Build the design guidance the contributor asked for". At Sun, Dec 20, 8:00 PM PST, INF-14553 started. You last revised the card before that, at Sat, Dec 19, 5:00 PM PST. Re-read the card and revise it under the same id if what it says about INF-14553 no longer holds; if it still holds, leave the card as it is.',
    },
  ],
};

// The named-task wake names times; they read in one fixed zone so the words are the same on every computer.
pinWakeWords("every wake a crewmate hears, byte for byte", CASES, "America/Los_Angeles");
