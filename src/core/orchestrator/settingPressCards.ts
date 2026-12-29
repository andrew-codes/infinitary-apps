import { ACTIONS } from "@shared/actions";
import { type Card, FIRSTMATE_CARD_META } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { cardWordsMark, englishOf, type Said, said, saidMark, wordSaid } from "@shared/i18n/said";
import {
  CHANGE_SETTING_OP,
  isSettingPress,
  type SettingPressArg,
  settingPressArgSchema,
} from "@shared/settingPress";
import { parseWithZodRefusal } from "@shared/zodRefusal";
import { askingViewActor } from "../askedFromAView";
import type { CoreDispatch } from "../dispatcher";
import {
  type SettingFacts,
  type SettingOffer,
  SettingRefused,
  settingOffer,
} from "./settingPressWords";
import type { WakeFacts } from "./wakes";

type SettingChanged = Extract<WakeFacts, { kind: "setting-change" }>;
type CardInput = Omit<Card, "author" | "priority" | "status" | "createdAt" | "replies">;

const NOT_NOW = said("devicesAppCardNotNow");

/** The press found other facts than its card says, so nothing changed. */
class SettingMoved extends Error {}

function parsedArg(raw: string | undefined): SettingPressArg | undefined {
  try {
    return settingPressArgSchema.parse(JSON.parse(raw ?? ""));
  } catch {
    return undefined;
  }
}

/**
 * The cards whose press changes a setting (primitives/app-actions.md, "A card
 * whose press changes the setting"). The first mate asks for one and changes
 * nothing; the captain's press runs the line's change as the captain. The facts
 * the card says are read again before the card closes, and once more in the
 * step that makes the change, since a queued change can wait behind another.
 */
export class SettingPressCards {
  private dispatch: CoreDispatch | undefined;
  private copiesOpen: () => boolean = () => false;
  private readonly facts: SettingFacts;
  private tell: (facts: SettingChanged) => void = () => {};

  constructor(
    private readonly options: {
      facts: Omit<SettingFacts, "copiesOpen">;
      raise: (card: CardInput, options?: { note?: boolean }) => void;
    },
  ) {
    this.facts = { ...options.facts, copiesOpen: () => this.copiesOpen() };
  }

  /** The copies on other computers start after the services, so their fact arrives with the dispatcher. */
  bindDispatch(dispatch: CoreDispatch, copiesOpen: () => boolean): void {
    this.dispatch = dispatch;
    this.copiesOpen = copiesOpen;
  }

  /** How each press went, which the first mate hears once. */
  attachFirstmate(tell: (facts: SettingChanged) => void): void {
    this.tell = tell;
  }

  /** Puts the card up, or throws why Settings would refuse the change, in English for the first mate. */
  propose(action: string, raw: unknown): { text: string; cardId: string } {
    if (!isSettingPress(action)) throw new Error(`${action} has no card whose press changes it.`);
    const value = parseWithZodRefusal(ACTIONS[action].value, raw, { prefix: "value" }) as Record<
      string,
      unknown
    >;
    let offer: SettingOffer;
    try {
      offer = settingOffer(this.facts, action, value);
    } catch (error) {
      if (error instanceof SettingRefused) throw new Error(englishOf(error.why));
      throw error;
    }
    this.show(offer, { action, value });
    const pressed = offer.remove
      ? // i18n-exempt: tool answer served to the first mate, never shown to a person
        "It is that computer's last switch on, so the card asks to remove the computer instead, and its button opens that question in Settings → Devices."
      : // i18n-exempt: tool answer served to the first mate, never shown to a person
        `Nothing changes until the captain presses ${englishOf(offer.label)} on it; you hear once how the press went, and nothing when they choose Not now.`;
    return {
      cardId: offer.id,
      // i18n-exempt: tool answer served to the first mate, never shown to a person
      text: `The app's card "${englishOf(offer.title)}" is up (${offer.id}). ${pressed} Do not write another card for it.`,
    };
  }

  /**
   * The press, before its card closes: throws, with the card drawn again from
   * the facts now, unless they are the ones it says.
   */
  check(raw: string | undefined, cardId: string): void {
    const arg = parsedArg(raw);
    if (arg?.card !== cardId) throw new Error(m.devicesPressChanged());
    try {
      this.stillStands(arg);
    } catch (error) {
      this.redraw(arg, error, true);
      throw new Error(
        error instanceof SettingRefused
          ? (wordSaid(error.why) ?? englishOf(error.why))
          : m.devicesPressChanged(),
      );
    }
  }

  /** Runs the change the press asked for; a change that did not go through comes back as a card. */
  async start(raw: string | undefined): Promise<void> {
    const arg = parsedArg(raw);
    if (!arg) return;
    let title: Said | undefined;
    try {
      const offer = this.stillStands(arg);
      title = offer.title;
      const reason = await this.change(arg, offer);
      this.tell({
        kind: "setting-change",
        outcome: "applied",
        title: englishOf(title),
        ...(reason ? { reason } : {}),
      });
    } catch (error) {
      const why = this.redraw(arg, error);
      this.tell({
        kind: "setting-change",
        outcome: "failed",
        title: title ? englishOf(title) : arg.action,
        reason: englishOf(why),
      });
    }
  }

  /** The offer as the facts stand now, when it is the one the card was drawn from. */
  private stillStands(arg: SettingPressArg): SettingOffer {
    const offer = settingOffer(this.facts, arg.action, arg.value);
    if (offer.remove || offer.id !== arg.card || offer.stands !== arg.stands)
      throw new SettingMoved();
    return offer;
  }

  /** Runs the line's change as the captain; answers what it said beside having gone through. */
  private async change(arg: SettingPressArg, offer: SettingOffer): Promise<string | undefined> {
    const dispatch = this.dispatch;
    if (!dispatch) throw new SettingMoved();
    const actor = {
      kind: "captain" as const,
      ...askingViewActor(),
      stillStands: () => void this.stillStands(arg),
    };
    const { value } = arg;
    switch (arg.action) {
      case "device-ability": {
        const answer = await dispatch(
          "inf:devices:set-ability",
          [value.deviceId as string, value.ability as "control" | "work", value.on === true],
          actor,
        );
        if (!answer.ok) throw new SettingMoved();
        return undefined;
      }
      case "device-scheduler": {
        const answer = await dispatch(
          "inf:devices:set-scheduler",
          [value.deviceId as string | null, value.on === true, offer.startWaiting === true],
          actor,
        );
        if (!answer.ok) throw new SettingMoved();
        return undefined;
      }
      case "standby-keep": {
        const answer = await dispatch("inf:standby:name", [value.deviceId as string, true], actor);
        if (!answer.ok) throw new SettingMoved();
        return answer.text;
      }
      case "kept-job-forget":
        await dispatch("inf:automation:kept-forget", [value.id as string], actor);
        return undefined;
    }
  }

  /**
   * The setting's card from the facts now: the question again, or a note saying
   * why it can no longer be changed. Answers why the press changed nothing,
   * which the pressing window says itself under a card still up (`atPress`).
   */
  private redraw(arg: SettingPressArg, error: unknown, atPress = false): Said {
    const known = error instanceof SettingMoved || error instanceof SettingRefused;
    // A failed write leaves the facts as they were, so the same question comes back saying so.
    const why = known ? said("devicesPressChanged") : said("settingsSaveFailed");
    try {
      this.show(settingOffer(this.facts, arg.action, arg.value), arg, atPress ? undefined : why);
      return why;
    } catch (refused) {
      if (!(refused instanceof SettingRefused)) throw refused;
      const title = said("devicesPressNothing");
      this.options.raise(
        {
          id: arg.card,
          meta: FIRSTMATE_CARD_META,
          title: englishOf(title),
          body: `${cardWordsMark([title])}${saidMark(refused.why, "p")}`,
          actions: [],
        },
        { note: true },
      );
      return refused.why;
    }
  }

  private show(
    offer: SettingOffer,
    { action, value }: Pick<SettingPressArg, "action" | "value">,
    status?: Said,
  ): void {
    const arg: SettingPressArg = { card: offer.id, action, value, stands: offer.stands };
    this.options.raise({
      id: offer.id,
      meta: FIRSTMATE_CARD_META,
      title: englishOf(offer.title),
      body: `${cardWordsMark([offer.title, offer.label, NOT_NOW])}${status ? saidMark(status, "p", 'role="status"') : ""}${offer.paragraphs.map((fact) => saidMark(fact, "p")).join("\n")}`,
      actions: [
        {
          // A window still showing older facts presses an action this card no longer has.
          id: `press-${offer.stands}`,
          label: englishOf(offer.label),
          default: true,
          ...(offer.danger ? { danger: true } : {}),
          effect: offer.remove
            ? { kind: "open", target: "devices", remove: offer.remove }
            : { kind: "host", op: CHANGE_SETTING_OP, arg: JSON.stringify(arg) },
        },
        { id: "not-now", label: englishOf(NOT_NOW), declines: true },
      ],
    });
  }
}
