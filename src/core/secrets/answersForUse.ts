import * as m from "@shared/i18n/messages.generated";
import { SECRET_GIVE_WORDS } from "@shared/secretGive";
import {
  SECRET_APPROVAL_CARD_WORDS,
  SECRETS_WORDS,
  type SecretDecisionNotKept,
  type SecretUseAnswer,
} from "@shared/secrets";
import {
  type CardAllowsWhere,
  offersLasting,
  type SecretAsk,
  secretStillWaiting,
} from "./approvalCard";
import type { Authority } from "./authority";
import { allowingKeys } from "./keptDecisions";
import { inPressTurn } from "./pressTurns";
import type { ProtectedSecrets } from "./protected";
import { SECRET_REQUEST_LIFETIME_MS, type SecretRequests } from "./requests";

/** Runs a press's work in its turn (`inPressTurn`). */
type Turn = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * A use card's answers (docs/secrets.md, "Saved decisions"): Only this time,
 * Allow for this task and Allow for 10 minutes confirm the person for this
 * use; Always allow confirms the use and sets every secret it names to
 * Always allowed together; Not now
 * refuses this use and saves nothing. Each allow takes its turn
 * (`inPressTurn`), re-checks then that the use still waits, and offers the
 * card again when no confirmation was accepted. While it waits for its turn
 * and for the person's answer, the card offers only Not now and says a prompt
 * is open. Only the allows `offers.where` can carry out are offered. A give
 * takes one Allow, for good, whose confirmation says so.
 */
export function answersForUse(context: {
  owner: { protected: ProtectedSecrets; requests: SecretRequests };
  request: string;
  pending: { digest: string; expires: number };
  refs: readonly string[];
  ask: SecretAsk & { operation: string; operations?: readonly string[] };
  now: () => number;
  /** Says a line in the status line; null clears it. */
  say: (message: string | null) => void;
  reoffer: (message: string | undefined) => Promise<void>;
  /** Draws the card again with only Not now and `message`, while an allow is being answered. */
  pressing: (message: string) => Promise<void>;
  /** Draws the card again with every answer while its use still waits, or takes it down. */
  settle: () => Promise<void>;
  /** `always` false while the administrator's policy turns Always allowed off. */
  offers: {
    where: CardAllowsWhere;
    short: boolean;
    forTask: boolean;
    always: boolean;
    /** The use hands its secret to a connection (`BrokerFacts.give`). */
    give: boolean;
  };
}): { label: string; run: () => Promise<void>; kind: SecretUseAnswer }[] {
  const { owner, request, refs, ask } = context;
  const digest = context.pending.digest;
  /** A confirmation's words, ending it unanswered once this use no longer waits. */
  const asking = (reason: string) => ({
    reason,
    asked: () => owner.requests.pending(request) !== undefined,
  });
  // A task's waiting use has no end of its own, so each confirmation takes the
  // window the use gives it now, never the one it gave when the card went up.
  const expires = () => owner.requests.pending(request)?.expires ?? context.pending.expires;
  const words = SECRET_APPROVAL_CARD_WORDS;
  /**
   * What the press being answered has said and drawn, so the end of its turn
   * clears only what is left; `closed` once it has.
   */
  let press: { said: boolean; redrawn: boolean; closed: boolean } | undefined;
  const say = (message: string) => {
    if (press) press.said = true;
    context.say(message);
  };
  const reoffer = async (message: string | undefined) => {
    if (press) press.redrawn = true;
    await context.reoffer(message);
  };
  const waiting = async (): Promise<boolean> => {
    if (!owner.requests.pending(request)) {
      say(words.gone);
      return false;
    }
    if ((await owner.protected.status()) !== "available") {
      const message = words.locked;
      say(message);
      await reoffer(message);
      return false;
    }
    if (!(await owner.requests.recheck(request))) {
      say(owner.requests.status(request)?.state === "invalidated" ? words.changed : words.gone);
      return false;
    }
    return true;
  };
  const stillWaiting = async () => {
    if (owner.requests.status(request)?.state === "waiting") {
      const message = await secretStillWaiting(owner.protected);
      if (message) say(message);
      await reoffer(message);
    }
  };
  const confirm = async (kind: "once" | "short" | "task" | "give", turn: Turn) => {
    const approved = await turn(async () => {
      if (!(await waiting())) return undefined;
      const secrets = owner.protected;
      const proof =
        kind === "short"
          ? await secrets.confirmShortRead(request, digest, expires(), asking(words.confirmRead))
          : kind === "task"
            ? await secrets.confirmTaskUse(request, digest, expires(), asking(words.confirmTask))
            : await secrets.confirmUse(
                request,
                digest,
                expires(),
                asking(kind === "give" ? SECRET_GIVE_WORDS.confirm : words.confirmOnce),
              );
      if (!proof) {
        await stillWaiting();
        return undefined;
      }
      // The turn ends once the program starts: the next press must not wait out this run.
      let started = () => {};
      const begun = new Promise<void>((resolve) => {
        started = resolve;
      });
      const run = owner.requests.approve(request, proof, "ended", () => started());
      await Promise.race([run, begun]);
      return { run };
    });
    if (!approved) return;
    await approved.run;
    await stillWaiting();
  };
  const always = async (turn: Turn) => turn(alwaysInTurn);
  const alwaysInTurn = async () => {
    if (!(await waiting())) return;
    const authority = owner.protected.authority();
    if (!authority || !ask.operation) return;
    const metadata = await owner.protected.metadata();
    const proposal = owner.protected.proposeAuthority(allowingKeys(authority, refs, metadata));
    if (!proposal) return;
    const proofs = await owner.protected.confirmUseAndAuthority(
      { request, digest, expires: expires() },
      { digest: proposal.digest, expires: context.now() + SECRET_REQUEST_LIFETIME_MS },
      asking(words.confirmAlways),
    );
    if (!proofs) {
      await stillWaiting();
      return;
    }
    // The run first: the setting meets this run, and a saved decision that
    // meets a waiting use ends it. Save once the run has begun, while the confirmation is fresh,
    // never after a long run has ended.
    let began = false;
    await owner.requests.approve(request, proofs.use, "launched", () => {
      began = true;
    });
    const state = owner.requests.status(request)?.state;
    if (state === "waiting") {
      await stillWaiting();
      return;
    }
    // The yes was for this run: a use that ended before it could start, or
    // whose last check before its program failed, saves nothing.
    if (!began || state === "invalidated") {
      say(state === "invalidated" ? words.changed : words.gone);
      return;
    }
    say(await saveDecision(owner.protected, proposal.authority, proofs.authority));
  };
  const deny = async () => {
    await owner.requests.deny(request);
  };
  const { where, short, forTask, always: offersAlways } = context.offers;
  // Only an allow this computer confirms shows a prompt here.
  const prompts = where === "here";
  /**
   * The end of a press's turn: a card it left offering only Not now is drawn
   * again, or taken down once its use started, and the status line stops
   * saying a prompt is open.
   */
  const closeTurn = async () => {
    if (!press || press.closed) return;
    press.closed = true;
    if (!prompts) return;
    if (!press.said) context.say(null);
    // A use that ended was taken down with the reason it ended (`SecretUseOffers.ended`).
    const state = owner.requests.status(request)?.state;
    if (!press.redrawn && (state === "waiting" || state === "executing")) await context.settle();
  };
  const pressed = (run: (turn: Turn) => Promise<void>) => async () => {
    press = { said: false, redrawn: false, closed: false };
    try {
      if (prompts) {
        context.say(m.secretsApprovalPromptOpen());
        await context.pressing(m.secretsApprovalPromptOpen());
      }
      await run(async (work) => {
        try {
          return await inPressTurn(owner.protected, work);
        } finally {
          await closeTurn();
        }
      });
    } finally {
      await closeTurn();
      press = undefined;
    }
  };
  const allow = (label: string, run: (turn: Turn) => Promise<void>, kind: SecretUseAnswer) =>
    [{ label, run: pressed(run), kind }] as const;
  if (context.offers.give)
    return [
      ...(where === "nowhere"
        ? []
        : allow(SECRET_GIVE_WORDS.allow, (turn) => confirm("give", turn), "allow-give")),
      { label: SECRETS_WORDS.deny, run: deny, kind: "deny" },
    ];
  const lasting = offersLasting(where);
  // The footer draws the default last, so this reads Not now, the lasting
  // allow, Allow for this task, then Only this time (INF-7339's plan).
  return [
    ...(where === "nowhere"
      ? []
      : allow(SECRETS_WORDS.once, (turn) => confirm("once", turn), "allow-once")),
    { label: SECRETS_WORDS.deny, run: deny, kind: "deny" },
    ...(!lasting
      ? []
      : short
        ? allow(SECRETS_WORDS.short, (turn) => confirm("short", turn), "allow-short")
        : offersAlways
          ? allow(SECRETS_WORDS.always, always, "allow-always")
          : []),
    // Phones can sign a task yes even when no computer can sign a lasting decision.
    ...(where !== "nowhere" && forTask
      ? allow(SECRETS_WORDS.task, (turn) => confirm("task", turn), "allow-task")
      : []),
  ];
}

export const NOT_KEPT: Record<
  Exclude<Awaited<ReturnType<ProtectedSecrets["saveAuthority"]>>, "stored">,
  SecretDecisionNotKept
> = { invalid: "changed", locked: "locked", unavailable: "unavailable", refused: "late" };

/**
 * Saves Always allow's decision once its run has begun, and says how that went
 * (docs/secrets.md, "Saved decisions"). The run already has its secrets, so
 * no answer here may say that no access was granted. A write that throws has
 * an unknown outcome: the owner has retired itself so the next start
 * reconciles it, and this answers `unconfirmed` instead of letting the
 * rejection reach the click's catch-all, which would say storage never opened.
 */
export async function saveDecision(
  secrets: Pick<ProtectedSecrets, "saveAuthority">,
  authority: Authority,
  proof: unknown,
): Promise<string> {
  const words = SECRET_APPROVAL_CARD_WORDS;
  try {
    const saved = await secrets.saveAuthority(authority, proof);
    return saved === "stored" ? words.allowed : words.notKept(NOT_KEPT[saved]);
  } catch {
    return words.notKept("unconfirmed");
  }
}
