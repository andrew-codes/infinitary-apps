import * as m from "@shared/i18n/messages.generated";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRET_ROWS_WORDS,
  SECRETS_WORDS,
  type SecretUseAnswer,
  secretRowReading,
} from "@shared/secrets";
import { saveDecision } from "./answersForUse";
import {
  type CardAllowsWhere,
  offersLasting,
  type SecretAsk,
  secretStillWaiting,
} from "./approvalCard";
import { allowingKeys } from "./keptDecisions";
import { inPressTurn } from "./pressTurns";
import type { ProtectedSecrets } from "./protected";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";

type RowAnswers = readonly { name: string; values: readonly string[] }[] | undefined;
/** The listed rows a click allows and refuses. */
type Picked = { ticked: string[]; unticked: string[] };

/**
 * The answers of a Secrets card listing several uses (docs/secrets.md, "Uses
 * that wait together"; INF-10968's plan, part 1). A click answers exactly the
 * rows this offer listed (`rows`), read off the click's boxes: Only this time,
 * Allow for each task and Always allow ask the system once for every ticked
 * row still waiting, each row getting its own proof bound to its own digest,
 * and refuse every row read unticked; Not now refuses every listed row. A
 * click whose reading of a row is no answer the box offers runs nothing.
 * An allow takes its turn (`inPressTurn`) and reads its rows then; while it
 * waits for its turn and the person's answer, `pressing` draws the card with
 * only Not now. `settle` draws the card again with the rows still waiting,
 * or takes it down, once the click is done.
 */
export function answersForRows(context: {
  owner: { protected: ProtectedSecrets; requests: SecretRequests };
  rows: readonly string[];
  ask: (request: string) => SecretAsk & { operation: string; operations?: readonly string[] };
  now: () => number;
  /** Says a line in the status line; null clears it. */
  say: (message: string | null) => void;
  settle: (message?: string) => Promise<void>;
  /** Draws the card again with only Not now and `message`, while an allow is being answered. */
  pressing: (message: string) => Promise<void>;
  offers: { where: CardAllowsWhere; forTask: boolean; always: boolean };
}): {
  label: string;
  run: (proof?: unknown, answers?: RowAnswers) => Promise<void>;
  kind: SecretUseAnswer;
}[] {
  const { owner, rows } = context;
  const words = SECRET_APPROVAL_CARD_WORDS;
  /** What the press being answered has said and drawn, so its end clears only what is left. */
  let press: { said: boolean; settled: boolean } | undefined;
  const settle = async (message?: string) => {
    if (press) press.settled = true;
    await context.settle(message);
  };
  const tell = (message: string) => {
    if (press) press.said = true;
    context.say(message);
  };
  const say = async (message: string) => {
    tell(message);
    await settle(message);
  };
  /**
   * The listed rows a click allows and refuses, or undefined when it reads a
   * box as no answer it offers. A row the click carries no reading of, as
   * from a window that draws no field, stays allowed, as on an integration
   * card (docs/integrations.md).
   */
  const read = (answers: RowAnswers): Picked | undefined => {
    const readings = rows.map((request) => ({
      request,
      reading: secretRowReading(answers, request),
    }));
    if (readings.some(({ reading }) => reading === "unreadable")) return undefined;
    return {
      ticked: readings.filter(({ reading }) => reading !== "unticked").map((one) => one.request),
      unticked: readings.filter(({ reading }) => reading === "unticked").map((one) => one.request),
    };
  };
  const stillWaiting = async () => {
    if (rows.some((request) => owner.requests.status(request)?.state === "waiting")) {
      const message = await secretStillWaiting(owner.protected);
      if (message) await say(message);
      else await settle();
    } else await settle();
  };
  const answer = async (kind: "once" | "task" | "always", picked: Picked) => {
    if ((await owner.protected.status()) !== "available") {
      await say(words.locked);
      return;
    }
    // Each ticked row still waits and binds what its row showed; one that
    // changed ends `invalidated` here, before anything is asked.
    const ticked: { request: string; digest: string; expires: number }[] = [];
    for (const request of picked.ticked) {
      if (!owner.requests.pending(request) || !(await owner.requests.recheck(request))) continue;
      const pending = owner.requests.pending(request);
      if (pending) ticked.push({ request, ...pending });
    }
    if (ticked.length === 0) {
      await say(picked.ticked.length === 0 ? SECRET_ROWS_WORDS.noneTicked : words.gone);
      return;
    }
    let proposal: ReturnType<ProtectedSecrets["proposeAuthority"]>;
    if (kind === "always") {
      const authority = owner.protected.authority();
      if (!authority) return;
      // Every secret a ticked row names is set to Always allowed, and their
      // Ask rules go, as on a card of one use; no exact-run decision is saved.
      const refs = new Set(
        ticked.flatMap(({ request }) =>
          (owner.protected.describe(request)?.secrets ?? []).map((one) => one.ref),
        ),
      );
      const metadata = await owner.protected.metadata();
      proposal = owner.protected.proposeAuthority(allowingKeys(authority, [...refs], metadata));
      if (!proposal) return;
    }
    const count = ticked.length;
    const proofs = await owner.protected.confirmUses(
      ticked,
      kind === "task" ? "task" : "once",
      {
        reason:
          kind === "always"
            ? SECRET_ROWS_WORDS.confirmAlways(count)
            : kind === "task"
              ? SECRET_ROWS_WORDS.confirmTask(count)
              : SECRET_ROWS_WORDS.confirmOnce(count),
        asked: () => ticked.some(({ request }) => owner.requests.pending(request) !== undefined),
      },
      proposal
        ? { digest: proposal.digest, expires: context.now() + SECRET_REQUEST_LIFETIME_MS }
        : undefined,
    );
    if (!proofs) {
      await stillWaiting();
      return;
    }
    // Oldest row first, each with its own proof. Each run is awaited only
    // until it starts: a later row's proof must not wait out an earlier
    // run past its window, and Always allow's decision, saved below, ends
    // any use still waiting when it meets it.
    const began = new Set<string>();
    for (const [i, { request }] of ticked.entries())
      await owner.requests.approve(request, proofs.uses[i], "launched", () => {
        began.add(request);
      });
    for (const request of picked.unticked)
      if (owner.requests.status(request)?.state === "waiting") await owner.requests.deny(request);
    // A ticked row still waiting saves nothing, since the decision would end
    // it (above); the card comes back with that row. Nor does a row that
    // ended before this yes could start it, or whose last check before its
    // program failed: the yes was for those runs.
    const ran = (request: string) =>
      began.has(request) && owner.requests.status(request)?.state !== "invalidated";
    if (proposal && proofs.authority && ticked.every(({ request }) => ran(request)))
      tell(await saveDecision(owner.protected, proposal.authority, proofs.authority));
    await stillWaiting();
  };
  // Only an allow this computer confirms shows a prompt here.
  const prompts = context.offers.where === "here";
  const allow =
    (kind: "once" | "task" | "always") => async (_proof?: unknown, answers?: RowAnswers) => {
      // `CardActions` refuses such a click before it reaches here; this keeps
      // any other caller from reading an unknown answer as a tick.
      const picked = read(answers);
      if (!picked) {
        await context.settle();
        return;
      }
      press = { said: false, settled: false };
      try {
        if (prompts) {
          context.say(m.secretsApprovalPromptOpen());
          await context.pressing(m.secretsApprovalPromptOpen());
        }
        await inPressTurn(owner.protected, () => answer(kind, picked));
      } finally {
        const { said, settled } = press;
        press = undefined;
        if (prompts && !said) context.say(null);
        // An allow that ended without drawing the card again leaves the card it pressed on with only Not now.
        if (prompts && !settled) await context.settle();
      }
    };
  const deny = async () => {
    for (const request of rows)
      if (owner.requests.status(request)?.state === "waiting") await owner.requests.deny(request);
    await context.settle();
  };
  const { where, forTask, always } = context.offers;
  const lasting = offersLasting(where);
  // The footer draws the default last, so this reads Not now, Always allow,
  // Allow for each task, then Only this time, as a one-use card does.
  return [
    ...(where === "nowhere"
      ? []
      : [{ label: SECRETS_WORDS.once, run: allow("once"), kind: "allow-once" as const }]),
    { label: SECRETS_WORDS.deny, run: deny, kind: "deny" },
    ...(lasting && always
      ? [{ label: SECRETS_WORDS.always, run: allow("always"), kind: "allow-always" as const }]
      : []),
    ...(where !== "nowhere" && forTask
      ? [{ label: SECRETS_WORDS.eachTask, run: allow("task"), kind: "allow-task" as const }]
      : []),
  ];
}
