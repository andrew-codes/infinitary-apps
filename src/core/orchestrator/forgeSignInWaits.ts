import type { Card } from "@shared/cards";
import { deviceForgeGateRef } from "@shared/deviceSetup";
import { accountWaitTarget, hostOfSignInKey } from "@shared/forgeAccounts";
import { forgeSignInCardId } from "@shared/forges";
import type { CrewSupervisor } from "./crewSupervisor";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { FORGE_SIGN_IN_WAITING_ACTION } from "./hostCards";

/** Whether a sign-in card where projects live was raised by a task waiting behind its gate. */
export function isWaitingSignInCard(card: Pick<Card, "actions">): boolean {
  return card.actions.some((action) => action.id === FORGE_SIGN_IN_WAITING_ACTION);
}

/** The gate a sign-in card where projects live stands for, read from its typed action. */
type Stands =
  | { gate: string; host: string; deviceId: string }
  | { gate: string; host: string; deviceId?: undefined; waiting: boolean };

function standsFor(card: Card): Stands | undefined {
  if (card.author !== "host") return undefined;
  for (const action of card.actions) {
    const effect = action.effect;
    if (effect?.kind !== "open" || effect.target !== "projects") continue;
    const there = effect.forgeSignInOn;
    if (there) {
      if (card.id !== forgeSignInCardId(there.host, there.deviceId)) continue;
      return {
        gate: deviceForgeGateRef(there.host, there.deviceId),
        host: there.host,
        deviceId: there.deviceId,
      };
    }
    const host = effect.signIn;
    if (!host) continue;
    const waiting = action.id === FORGE_SIGN_IN_WAITING_ACTION;
    if (card.id === forgeSignInCardId(host))
      return { gate: `forge-sign-in:${host}`, host, waiting };
    // A wait for one account by its number (`accountWaitTarget`): its card's id names that number,
    // and its action the account's own sign-in, or the host's while that account is not held.
    const forgeHost = hostOfSignInKey(host);
    const account = forgeSignInCardId(`${forgeHost}#`);
    if (!card.id.startsWith(account) || card.id.length === account.length) continue;
    const target = accountWaitTarget(forgeHost, card.id.slice(account.length));
    return { gate: `forge-sign-in:${target}`, host: forgeHost, waiting };
  }
  return undefined;
}

export type ForgeSignInWaitsHost = {
  tasks: {
    listOpen(): readonly { gate: { ref?: string } | null }[];
    onChange(listener: () => void): () => void;
  };
  repos: {
    list(): readonly { runsOn: string | null; host?: { name?: string | null } | null }[];
    onRunsOn?(listener: () => void): () => void;
  };
  cards: {
    values(): Iterable<Card>;
    withdraw(id: string, reason: string): void;
  };
  disposed(): boolean;
};

/**
 * The one owner of when a sign-in card where projects live comes down for
 * want of anything waiting on it (#2089; docs/forge.md, "Dispatch-time
 * sign-in refusal" and "A computer's own sign-in"). It reads the task record
 * after each change, whatever the change was - a drop, a supersede, a close,
 * a gate cleared by a start or by anything else - and the projects' Runs on:
 *
 * - This computer's card (`card-forge-<host>`) a waiting task raised comes
 *   down once no open task holds `forge-sign-in:<host>`. The card the host's
 *   refusal raised under the same id ("Sign in to GitHub again") stays, as
 *   its typed action says (`FORGE_SIGN_IN_WAITING_ACTION`); a card saved
 *   before that mark counts as a waiting task's only when no sign-in for the
 *   host is on file, since a refusal needs one (`readsSignIns`).
 * - Another computer's card (`card-forge-<host>-<device>`) comes down once
 *   no open task holds `forge-sign-in:<host>@<device>` and no project that
 *   lives on that host runs on that computer, which raised it too.
 *
 * It only takes cards down: each wait raises its card again as it begins.
 */
export class ForgeSignInWaits {
  private queued = false;
  private signInOnFile: ((host: string) => boolean | undefined) | undefined;
  private readonly stops: (() => void)[];

  constructor(private readonly host: ForgeSignInWaitsHost) {
    // A change notice must not write, and several changes in one turn read once.
    this.stops = [
      host.tasks.onChange(() => this.changed()),
      host.repos.onRunsOn?.(() => this.changed()) ?? (() => {}),
    ];
    // A card restored from before a restart is read against the record as it stands.
    this.changed();
  }

  /**
   * Whether the host has a sign-in on file for a host where projects live:
   * undefined where it cannot tell, such as a host it offers no sign-in for.
   */
  readsSignIns(onFile: (host: string) => boolean | undefined): void {
    this.signInOnFile = onFile;
    this.changed();
  }

  dispose(): void {
    for (const stop of this.stops) stop();
  }

  private changed(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.settle();
    });
  }

  private settle(): void {
    if (this.host.disposed()) return;
    // Task changes are many and these cards few: the task record is read
    // only while one of them is up.
    const signIns = [...this.host.cards.values()].flatMap((card) => {
      const stands = standsFor(card);
      return stands ? [{ card, stands }] : [];
    });
    if (signIns.length === 0) return;
    const held = new Set(this.host.tasks.listOpen().flatMap((task) => task.gate?.ref ?? []));
    for (const { card, stands } of signIns) {
      if (held.has(stands.gate)) continue;
      if (stands.deviceId !== undefined) {
        if (this.runsOn(stands.host, stands.deviceId)) continue;
      } else if (!stands.waiting && this.signInOnFile?.(stands.host) !== false) continue;
      this.host.cards.withdraw(card.id, "no task waits for this sign-in");
    }
  }

  private runsOn(host: string, deviceId: string): boolean {
    return this.host.repos
      .list()
      .some((repo) => repo.runsOn === deviceId && repo.host?.name === host);
  }
}

/** The owner over the crew's own record and cards. */
export function forgeSignInWaitsOf(
  options: Pick<CrewSupervisorOptions, "tasks" | "repos">,
  crew: Pick<CrewSupervisor, "cards">,
  clock: Pick<ForgeSignInWaitsHost, "disposed">,
): ForgeSignInWaits {
  return new ForgeSignInWaits({
    tasks: options.tasks,
    repos: options.repos,
    cards: {
      values: () => crew.cards.values(),
      withdraw: (id, reason) => crew.cards.hostCards.withdrawHostCard(id, reason),
    },
    disposed: clock.disposed,
  });
}
