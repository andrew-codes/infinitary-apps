import { randomUUID } from "node:crypto";
import { type Card, FIRSTMATE_CARD_META } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { SECRETS_WORDS, type SecretsView, type SecretUseAnswer } from "@shared/secrets";
import { askingView, askingViewLists } from "../askedFromAView";
import type { RemoteDecision } from "./approvals";
import { askingWindow, SIGNED_SECRET_REMOVALS } from "./fromAWindow";

/**
 * Where an offer's answer comes from: a host card's chrome, the question on
 * its row in Settings, or an ask card's Keep, which only `keep` spends with
 * the values the window sends (`ask` names the waiting ask).
 */
export type Offer = {
  group: string;
  /** `answers` are what a card's click carried from its rows (`answersForRows`). */
  run: (
    proof?: RemoteDecision,
    answers?: readonly { name: string; values: readonly string[] }[],
  ) => Promise<void>;
  place: "card" | "settings" | "keep" | "controller";
  kind?: SecretUseAnswer;
  ask?: string;
  /** A Settings question's window (`askingWindow`): only that window spends its passes. */
  window?: string;
};
type Question = NonNullable<SecretsView["question"]>;

/** What `SecretsSettings` lends its offers. */
export type OffersHost = {
  /** The controller's options (`SecretsSettingsOptions`, where each is described). */
  options: {
    raise: (card: Omit<Card, "author" | "priority" | "status" | "createdAt">) => void;
    changed: () => void;
    taskTitle?: (task: string) => string | undefined;
  };
  now: () => number;
  /** Says a line in the status line of the window that asked; null clears it. */
  say: (line: string | null) => void;
  /** Each window's status line, by `askingWindow`; `""` is this computer's own window. */
  said: Map<string, string>;
};

/**
 * The one-time passes that answer a Secrets card or question (docs/secrets.md,
 * "Trusted controller", "Asking in place"), for Settings' controller
 * (`SecretsSettings`): each is made here with what it runs and spent once, in
 * the place and window it was made for. Process-local: a card an earlier run
 * drew holds no pass here, so a press on it grants nothing.
 */
export class SecretOffers {
  /** Every unspent pass; an ask's card makes and spends its own here (`SecretAsks`). */
  readonly passes = new Map<string, Offer>();
  /** Each card choice still running, by its card's group. */
  readonly deciding = new Map<string, Promise<void>>();
  /** Each window's one question waiting on its row in Settings, with the passes that answer it. */
  private readonly questions = new Map<string, Question & { group: string }>();

  constructor(private readonly host: OffersHost) {}

  questionView(): SecretsView["question"] {
    const open = this.liveQuestion();
    if (!open || (open.removal && !askingViewLists(SIGNED_SECRET_REMOVALS))) return null;
    const { group: _group, ...question } = open;
    return structuredClone(question);
  }

  liveQuestion(window = askingWindow()) {
    const question = this.questions.get(window);
    if (question?.removal && question.removal.expires <= this.host.now()) {
      this.dropQuestion(window);
      if (window === askingWindow()) {
        const expired = m.settingsSecretsRemovalExpired();
        this.host.said.set(window, expired);
        if (question.handedOff) this.host.said.set("", expired);
      }
      return undefined;
    }
    return question;
  }

  offering(group: string): boolean {
    return [...this.passes.values()].some((offer) => offer.group === group);
  }

  /** Drops every unspent pass of a card group. */
  drop(group: string): void {
    for (const [id, offer] of this.passes) if (offer.group === group) this.passes.delete(id);
  }

  /** Voids every pass and question, and answers the groups whose cards were up. */
  voidAll(): Set<string> {
    const groups = new Set(
      [...this.passes.values()].filter((offer) => offer.place === "card").map((o) => o.group),
    );
    this.passes.clear();
    this.questions.clear();
    return groups;
  }

  /** Raises the host card `card-secrets-<group>` with a new pass for each answer. */
  offer(
    group: string,
    title: string,
    body: string,
    actions: { label: string; run: Offer["run"]; kind?: SecretUseAnswer }[],
    taskId?: string,
  ): void {
    this.drop(group);
    // A use card's pass names its answer, so a window on another computer
    // answers it with that computer's own key (docs/secrets.md, "Remote decisions").
    const offered = actions.map((action) => ({
      ...action,
      id: action.kind ? `${action.kind}:${randomUUID()}` : randomUUID(),
    }));
    for (const action of offered)
      this.passes.set(action.id, {
        group,
        run: action.run,
        place: "card",
        ...(action.kind ? { kind: action.kind } : {}),
      });
    // A use a task asked for is its crewmate's to talk over: a reply under
    // the card reaches it, and the head names its task.
    const asker = taskId ? this.host.options.taskTitle?.(taskId) : undefined;
    this.host.options.raise({
      id: `card-secrets-${group}`,
      title,
      body,
      meta: asker ?? FIRSTMATE_CARD_META,
      ...(taskId ? { answeredBy: "crewmate" as const } : {}),
      ...(taskId ? { taskId } : {}),
      actions: offered.map((action, i) => ({
        id: action.id,
        label: action.label,
        ...(i === 0
          ? { default: true, variant: "primary" as const }
          : { variant: "ghost" as const }),
        effect: { kind: "host" as const, op: "secrets-decision" as const, arg: action.id },
      })),
    });
  }

  /** Keeps a pass only the program of the window `window` spends (`inf:secrets:enroll-confirm`). */
  offerTo(group: string, window: string, run: Offer["run"]): string {
    const pass = randomUUID();
    this.passes.set(pass, { group, run, place: "controller", window });
    return pass;
  }

  /** The passes kept for `window`'s program, by card group. */
  offeredTo(window: string): { group: string; pass: string }[] {
    return [...this.passes]
      .filter(([, offer]) => offer.place === "controller" && offer.window === window)
      .map(([pass, { group }]) => ({ group, pass }));
  }

  /**
   * Asks one question on its row in Settings (docs/secrets.md, "Asking in
   * place"), in the window that asked or the one `window` names.
   */
  askInPlace(
    group: string,
    about: Question["about"],
    title: string,
    lines: readonly string[],
    answers: {
      confirm: { label: string; run: Offer["run"] };
      keep: string;
      removal?: Question["removal"];
      handedOff?: true;
      onKeep?: Offer["run"];
    },
    window = askingWindow(),
  ): void {
    if (!answers.handedOff) this.dropQuestion(window);
    const scoped = window ? `${group}@${window}` : group;
    this.drop(scoped);
    const confirm = randomUUID();
    const keep = randomUUID();
    this.passes.set(confirm, {
      group: scoped,
      run: answers.confirm.run,
      place: "settings",
      window,
    });
    this.passes.set(keep, {
      group: scoped,
      run: answers.onKeep ?? (async () => {}),
      place: "settings",
      window,
    });
    this.questions.set(window, {
      group: scoped,
      about,
      title,
      lines: [...lines],
      confirm: { label: answers.confirm.label, pass: confirm },
      keep: { label: answers.keep, pass: keep },
      ...(answers.removal ? { removal: answers.removal } : {}),
      ...(answers.handedOff ? { handedOff: true } : {}),
    });
  }

  dropQuestion(window = askingWindow()): void {
    const question = this.questions.get(window);
    if (!question) return;
    this.drop(question.group);
    this.questions.delete(window);
  }

  /**
   * Spends one pass, once: a host card's chrome answers a card, and the
   * Settings page answers its own question (`place`). A stale pass after
   * restart, one already spent, or one from the other place is inert.
   */
  async decide(
    id: string,
    place: Offer["place"],
    proof?: RemoteDecision,
    answers?: readonly { name: string; values: readonly string[] }[],
  ): Promise<void> {
    const offer = this.passes.get(id);
    if (!offer || offer.place !== place) return;
    // A question asked in one window never answers from another.
    if (offer.window !== undefined && offer.window !== askingWindow()) return;
    // An Allow pressed in a window on another computer needs that computer's
    // own key and confirmation (`inf:secrets:decide`), never this computer's:
    // the pass stays unspent and the use keeps waiting.
    if (offer.kind && offer.kind !== "deny" && askingView()) return;
    this.drop(offer.group);
    if (this.questions.get(askingWindow())?.group === offer.group)
      this.questions.delete(askingWindow());
    this.host.say(null);
    const running = offer.run(proof, answers).catch(() => {
      this.host.say(SECRETS_WORDS.unavailable);
    });
    this.deciding.set(offer.group, running);
    try {
      await running;
    } finally {
      if (this.deciding.get(offer.group) === running) this.deciding.delete(offer.group);
    }
    this.host.options.changed();
  }
}
