import { homeFollowersOf } from "@shared/homeFollowers";
import { HOME_STOPS_MAX } from "@shared/homeUpdate";
import * as m from "@shared/i18n/messages.generated";
import { OWN_WINDOW_WORDS, type OwnWindowAsk } from "@shared/ownWindow";
import type { UpdateChannel, UpdateStatus } from "@shared/update";
import { askingView } from "../askedFromAView";
import type { CoreServices } from "../coreServices";
import type { CoreDispatcherOptions } from "../dispatcher";
import { TICK_PERIOD_MS } from "../orchestrator/ticker";
import type { OwnWindow } from "../ownWindow";
import { createHomeUpdates } from "./homeUpdate";

type UpdateAsk = Extract<OwnWindowAsk, { kind: "update" }>;

/** Asks the window one update step, keeping its answer for the first mate's own facts. */
async function askWindow(
  services: Pick<CoreServices, "updateChecker">,
  ownWindow: Pick<OwnWindow, "ask">,
  ask: UpdateAsk,
  within?: Parameters<OwnWindow["ask"]>[1],
): Promise<UpdateStatus> {
  const { status } = await ownWindow.ask(ask, within);
  services.updateChecker.windowSaid(status);
  return status;
}

/** How often the open window's status is read: as often as the window reads it for itself. */
const WINDOW_STATUS_EVERY_MS = 60 * 60_000;

/** How long the window has to answer: its own check of the releases may be under way. */
const WINDOW_STATUS_ANSWER_MS = 60_000;

/**
 * Keeps what the window beside this first mate knows of updates, so the first
 * mate's own facts name the version offered here (docs/devices.md, "Running
 * versions in first mate facts"). The window is asked as it opens, each hour,
 * and once the saved channel is not the one it last answered for, since a
 * channel chosen there is only written to disk. Never on a turn: an answer may
 * wait on the window's read of the releases.
 */
function followWindowUpdates(
  services: Pick<CoreServices, "ticker" | "updateChecker">,
  ownWindow: OwnWindow,
): void {
  const { updateChecker } = services;
  let askedAt = 0;
  let asking = false;
  const ask = (now: number): void => {
    if (asking || !ownWindow.open()) return;
    asking = true;
    askedAt = now;
    void askWindow(
      services,
      ownWindow,
      { kind: "update", step: "status" },
      { ms: WINDOW_STATUS_ANSWER_MS, words: OWN_WINDOW_WORDS.windowLeft },
    )
      .catch(() => {
        // It left or gave no answer: the next pass asks the window open then.
      })
      .finally(() => {
        asking = false;
      });
  };
  ownWindow.onHere = () => ask(services.ticker.now());
  services.ticker.register("window-update-status", TICK_PERIOD_MS, (now) => {
    if (
      now - askedAt >= WINDOW_STATUS_EVERY_MS ||
      updateChecker.known()?.channel !== updateChecker.windowChannel()
    )
      ask(now);
  });
}

/**
 * This computer's own update as the core answers it (docs/view.md, "Updating
 * the first mate's computer"): `inf:update:status` for its own window, naming
 * the view that started an update under way, and the `inf:home-update:*`
 * requests any paired view asks. On a Mac whose first mate a command started,
 * only the window opened beside it replaces the copy, so every step is asked
 * of it, opening it first when it is closed.
 */
export function dispatcherHomeUpdates({ services, host, emit, ownWindow }: CoreDispatcherOptions) {
  if (ownWindow && host.macUpdates) followWindowUpdates(services, ownWindow);
  const homeUpdates = createHomeUpdates({
    updates: services.updateChecker,
    ...(ownWindow && host.macUpdates
      ? {
          window: {
            open: () => ownWindow.open(),
            ask: (step, from) =>
              askWindow(services, ownWindow, { kind: "update", step, ...(from ? { from } : {}) }),
            channel: (next) =>
              askWindow(services, ownWindow, { kind: "update", step: "channel", channel: next }),
            checks: () => ownWindow.checksUpdates(),
            ...(host.openOwnWindow ? { start: host.openOwnWindow } : {}),
          },
        }
      : {}),
    stops: () => ({
      tasks: services.supervisor.updates.wouldStopHere(),
      jobs: services.jobs.runningCount(),
      jobsBy: [...services.jobs.runningByOwner()].slice(0, HOME_STOPS_MAX).map(([owner, jobs]) => ({
        task: services.tasks.get(owner)?.title ?? m.settingsHomeUpdateFirstMate(),
        jobs,
      })),
    }),
    asked: (from) => emit("inf:update:asked", { from }),
    followers: (asker) => homeFollowersOf(services.computers.list(), asker),
  });
  const askingViewName = (): string | undefined => {
    const id = askingView();
    return id ? services.devices.list().find((device) => device.id === id)?.name : undefined;
  };
  return {
    "inf:update:status": () => homeUpdates.own(),
    "inf:home-update:status": () => homeUpdates.status(askingView()),
    "inf:home-update:check": () => homeUpdates.check(askingView()),
    "inf:home-update:channel": (next: UpdateChannel) => homeUpdates.channel(next, askingView()),
    // An Update now from an older view, its argument, waits as Update does.
    "inf:home-update:install": () => homeUpdates.install(askingViewName()),
    "inf:home-update:later": () => homeUpdates.later(),
    "inf:update:password-free-off": () =>
      services.updateChecker.passwordFreeOff?.() ?? services.updateChecker.getStatus(),
  };
}
