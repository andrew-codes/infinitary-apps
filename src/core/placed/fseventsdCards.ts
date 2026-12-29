import { escapeHtml } from "@shared/cardBodyMarkup";
import type { Card } from "@shared/cards";
import { FSEVENTSD_AUTO_RESTART_OP, FSEVENTSD_RESTART_OP } from "@shared/hostOps";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import {
  type ComputerResourcesView,
  FSEVENTSD_AUTO_RESTART_BYTES,
  FSEVENTSD_NOTICE_BYTES,
  type FseventsdReading,
  type FseventsdRestartResult,
} from "@shared/resources";
import { autoRestartOffLine } from "./fseventsdAutoRestart";
import { fseventsdRestartCommand, sameFseventsd } from "./fseventsdRestart";

type CardInput = Omit<Card, "author" | "priority" | "status" | "createdAt" | "replies">;
type ComputerId = string | null;
type Incident = {
  id: string;
  computerId: ComputerId;
  name: string;
  before: FseventsdReading;
  swap?: number;
  state: "ready" | "asking" | "requested" | Exclude<FseventsdRestartResult, object>;
  available: boolean;
  replacement?: FseventsdReading;
  restartFootprint?: number;
  deadline?: number;
  /** The captain chose to turn the automatic restart on with this restart. */
  automatic?: boolean;
  ssh?: boolean;
};

/** A day: an automatic restart older than this when first seen is history, not news. */
const AUTO_NOTE_WINDOW_MS = 86_400_000;

function restartLine(reading: FseventsdReading): string {
  return `/usr/bin/sudo ${fseventsdRestartCommand(reading)}`;
}

function footprint(bytes: number): string {
  const options = { maximumFractionDigits: 1 };
  return bytes >= 1024 ** 3
    ? m.fseventsdSizeGB({ size: formatNumber(bytes / 1024 ** 3, options) })
    : m.fseventsdSizeMB({ size: formatNumber(bytes / 1024 ** 2, options) });
}

export class FseventsdCards {
  private readonly incidents = new Map<ComputerId, Incident>();

  constructor(
    private readonly options: {
      raise: (card: CardInput, options?: { note?: boolean }) => void;
      chosen: (id: string) => string | undefined;
      withdraw?: (id: string) => void;
      pending?: (computerId: ComputerId) => string | undefined;
      keepPending?: (computerId: ComputerId, id?: string) => void;
      now?: () => number;
      restart: (
        computerId: ComputerId,
        expected: FseventsdReading,
        automatic: boolean,
      ) => Promise<FseventsdRestartResult>;
      inFrontOf: (computerId: ComputerId) => boolean;
      /** Whether an enabled runbook offers the watch (`FSEVENTSD_WATCH_OFFER`); absent watches. */
      watched?: () => boolean;
      homeName?: () => string | undefined;
      /** The last automatic restart already noted for a computer, by its log time. */
      autoNoted?: (computerId: ComputerId) => number | undefined;
      keepAutoNoted?: (computerId: ComputerId, at: number) => void;
      /** Wall-clock milliseconds, which the automatic restart's log uses. */
      clock?: () => number;
    },
  ) {}

  restore(cards: Iterable<Card>): void {
    for (const card of cards) {
      if (
        card.author === "host" &&
        card.id.startsWith("file-events:") &&
        (card.actions.some(
          (action) => action.effect?.kind === "host" && action.effect.op === FSEVENTSD_RESTART_OP,
        ) ||
          card.body.includes('role="status"'))
      )
        this.options.withdraw?.(card.id);
    }
  }

  private now(): number {
    return (this.options.now ?? (() => performance.now()))();
  }

  observe({ computers }: ComputerResourcesView): void {
    if (this.options.watched?.() === false) {
      this.unwatch();
      return;
    }
    const fresh = new Set<ComputerId>();
    for (const { computerId, label, reading } of computers) {
      if (reading.status !== "fresh") continue;
      const { fseventsd, memory } = reading.observation;
      if (!fseventsd) continue;
      fresh.add(computerId);
      const name =
        computerId === null ? (this.options.homeName?.() ?? m.placeThisComputer()) : label;
      this.noteAutomatic(computerId, name, fseventsd);
      const old = this.incidents.get(computerId);
      if (old && !sameFseventsd(old.before, fseventsd)) {
        if (old.state === "asking") {
          old.replacement = fseventsd;
          continue;
        }
        this.finish(old, fseventsd);
      } else if (old) {
        if (old.state === "requested" || old.state === "asking" || old.state === "unknown")
          continue;
        if (fseventsd.footprintBytes <= FSEVENTSD_NOTICE_BYTES) {
          if (old.state === "ready" || old.state === "changed" || old.state === "cancelled") {
            this.incidents.delete(computerId);
            this.options.withdraw?.(old.id);
          } else if (old.available) {
            old.available = false;
            this.offer(old);
          }
          continue;
        }
        const swap = memory.swapUsedBytes;
        const updated =
          !old.available ||
          old.before.footprintBytes !== fseventsd.footprintBytes ||
          old.before.compressedBytes !== fseventsd.compressedBytes ||
          old.before.cpuPercent !== fseventsd.cpuPercent ||
          old.before.automatic?.on !== fseventsd.automatic?.on ||
          old.swap !== swap;
        old.available = true;
        old.before = fseventsd;
        old.swap = swap;
        if (updated && this.options.chosen(old.id) !== "later") this.offer(old);
        continue;
      }
      const id = `file-events:${computerId ?? "home"}:${fseventsd.pid}:${fseventsd.started}`;
      const pending = this.options.pending?.(computerId);
      if (pending && pending !== id) this.options.keepPending?.(computerId);
      if (fseventsd.footprintBytes <= FSEVENTSD_NOTICE_BYTES && pending !== id) continue;
      if (this.options.chosen(id) === "later") continue;
      const incident: Incident = {
        id,
        computerId,
        name,
        before: fseventsd,
        swap: memory.swapUsedBytes,
        state: pending === id ? "unknown" : "ready",
        available: pending !== id,
      };
      this.incidents.set(computerId, incident);
      this.offer(incident);
    }
    for (const incident of this.incidents.values()) {
      if (this.options.chosen(incident.id) === "later") continue;
      if (
        (incident.state === "asking" || incident.state === "requested") &&
        incident.deadline !== undefined &&
        this.now() >= incident.deadline
      ) {
        incident.state = incident.state === "asking" ? "unknown" : "failed";
        incident.available = false;
        this.offer(incident);
      } else if (
        !fresh.has(incident.computerId) &&
        incident.available &&
        incident.state !== "asking" &&
        incident.state !== "requested"
      ) {
        incident.available = false;
        this.offer(incident);
      }
    }
  }

  /**
   * With the watch off no reading arrives, so a card left up would claim the
   * reading changed. A press still waiting on its prompt keeps its card until
   * that prompt's deadline, so its outcome is not lost while the person answers.
   */
  private unwatch(): void {
    for (const incident of [...this.incidents.values()]) {
      if (
        (incident.state === "asking" || incident.state === "requested") &&
        incident.deadline !== undefined &&
        this.now() < incident.deadline
      )
        continue;
      this.incidents.delete(incident.computerId);
      this.options.keepPending?.(incident.computerId);
      this.options.withdraw?.(incident.id);
    }
  }

  private finish(incident: Incident, next: FseventsdReading): void {
    this.incidents.delete(incident.computerId);
    this.options.keepPending?.(incident.computerId);
    const { last } = next.automatic ?? {};
    if (
      incident.state === "ready" &&
      last?.result === "restarted" &&
      last.pid === incident.before.pid
    ) {
      // The automatic restart's own note tells this story.
      this.options.withdraw?.(incident.id);
      return;
    }
    if (incident.state === "ready" || incident.restartFootprint !== undefined) {
      this.recovered(incident, next);
    } else {
      incident.available = false;
      this.offer(incident);
    }
  }

  private current(id: string | undefined, automatic = false): Incident | undefined {
    const incident = this.lookup(id);
    if (
      this.options.watched?.() === false ||
      !incident?.available ||
      incident.state === "asking" ||
      incident.state === "requested" ||
      incident.state === "unknown" ||
      (automatic && !offersAutomatic(incident))
    )
      return undefined;
    return incident;
  }

  /** Refuse before the card closes if its button cannot show the prompt where it was pressed. */
  check(id: string | undefined, automatic = false): void {
    const incident = this.current(id, automatic);
    if (!incident) throw new Error(m.fseventsdReadingChanged());
    if (!this.options.inFrontOf(incident.computerId))
      throw new Error(
        automatic
          ? m.fseventsdAutomaticThere({ computer: incident.name })
          : m.fseventsdTerminal({ computer: incident.name }),
      );
  }

  async start(id: string | undefined, automatic = false): Promise<void> {
    const incident = this.lookup(id);
    if (!incident) return;
    this.check(id, automatic);
    this.begin(incident, automatic);
    const state = await this.options
      .restart(incident.computerId, incident.before, automatic)
      .catch((): FseventsdRestartResult => "unknown");
    this.ended(incident, state);
  }

  /** SSH runs only the one-time restart, never the separate automatic-restart opt-in. */
  remote(id: string) {
    const incident = this.current(id);
    if (incident?.computerId !== null || this.options.chosen(id) === "later") return undefined;
    return {
      command: restartLine(incident.before),
      start: () => {
        this.begin(incident, false, true);
        return (exit: number | null) =>
          this.ended(
            incident,
            exit === 0
              ? { status: "requested", footprintBytes: incident.before.footprintBytes }
              : exit === 2
                ? "changed"
                : exit === null
                  ? "unknown"
                  : "failed",
          );
      },
    };
  }

  private begin(incident: Incident, automatic: boolean, ssh = false): void {
    incident.ssh = ssh;
    incident.automatic = automatic;
    // Persist before either run starts: a disconnect or relaunch cannot replay consent.
    this.options.keepPending?.(incident.computerId, incident.id);
    incident.state = "asking";
    incident.deadline = this.now() + 3 * 60_000;
    incident.restartFootprint = undefined;
    this.offer(incident);
  }

  private ended(incident: Incident, state: FseventsdRestartResult): void {
    if (this.incidents.get(incident.computerId) !== incident) return;
    const noSignal = state === "cancelled" || state === "changed" || state === "failed";
    if (incident.state !== "asking" && !(incident.state === "unknown" && noSignal)) return;
    if (typeof state === "object") {
      incident.restartFootprint = state.footprintBytes;
      incident.state = state.status;
      incident.deadline = this.now() + 3 * 60_000;
    } else {
      incident.state = state;
      if (state === "changed" || state === "unknown") incident.available = false;
      if (noSignal) this.options.keepPending?.(incident.computerId);
    }
    if (incident.replacement) {
      this.finish(incident, incident.replacement);
      return;
    }
    this.offer(incident);
  }

  private lookup(id: string | undefined): Incident | undefined {
    return [...this.incidents.values()].find((incident) => incident.id === id);
  }

  private offer(incident: Incident): void {
    if (this.options.chosen(incident.id) === "later") return;
    const { id, name, before, swap, state, available } = incident;
    const text = escapeHtml;
    const title = m.fseventsdTitle({ computer: name });
    const size = footprint(before.footprintBytes);
    const facts = [
      m.fseventsdCompressed({ size: footprint(before.compressedBytes) }),
      m.fseventsdCpu({ percent: formatNumber(before.cpuPercent) }),
      ...(swap === undefined ? [] : [m.fseventsdSwap({ size: footprint(swap) })]),
    ];
    const status =
      state === "asking"
        ? incident.ssh
          ? m.devicesAdminBusy()
          : m.fseventsdAsking()
        : state === "requested"
          ? m.fseventsdChecking()
          : state === "cancelled"
            ? m.fseventsdCancelled()
            : state === "changed"
              ? m.fseventsdReadingChanged()
              : state === "failed" || state === "unknown"
                ? m.fseventsdUnconfirmed()
                : !available
                  ? m.fseventsdReadingChanged()
                  : undefined;
    const pending = state === "asking" || state === "requested";
    const terminal =
      available && !pending
        ? `<details><summary>${text(m.fseventsdTerminalTitle())}</summary><p>${text(m.fseventsdTerminal({ computer: name }))}</p><p style="overflow-wrap:anywhere"><code>${text(restartLine(before))}</code></p></details>`
        : "";
    const limit = footprint(FSEVENTSD_AUTO_RESTART_BYTES);
    const offersAuto = available && !pending && offersAutomatic(incident);
    const automatic = before.automatic?.on
      ? `<p>${text(m.fseventsdAutomaticOn({ computer: name, size: limit }))}</p>${offLine(name)}`
      : offersAuto
        ? `<section class="inf-panel" style="margin-block-start:var(--space-3)"><p><strong>${text(m.fseventsdAutomaticHeading())}</strong></p><p>${text(m.fseventsdAutomaticOffer({ computer: name, size: limit }))}</p></section>`
        : "";
    const offer = pending && incident.ssh ? "" : `<p>${text(m.fseventsdOffer())}</p>`;
    const body = `<section class="inf-panel" style="margin-block-end:var(--space-3)"><p><strong><mark class="inf-mono" style="font-size:var(--text-xl)">${text(size)}</mark></strong> ${text(m.fseventsdHeld())}</p><p class="inf-muted">${facts.map(text).join(" · ")}</p></section>${offer}${automatic}${status ? `<p role="status">${text(status)}</p>` : ""}${terminal}`;
    this.options.raise(
      {
        id,
        meta: "Infinitary",
        title,
        body,
        actions:
          pending || !available
            ? []
            : [
                {
                  id: "restart",
                  label: m.fseventsdRestart(),
                  default: true,
                  effect: { kind: "host", op: FSEVENTSD_RESTART_OP, arg: id },
                },
                ...(offersAuto
                  ? [
                      {
                        id: "restart-automatic",
                        label: m.fseventsdRestartAutomatic(),
                        effect: { kind: "host" as const, op: FSEVENTSD_AUTO_RESTART_OP, arg: id },
                      },
                    ]
                  : []),
                { id: "later", label: m.fseventsdLater() },
              ],
      },
      { note: pending || !available },
    );
  }

  private recovered(incident: Incident, next: FseventsdReading): void {
    const { id, name, before } = incident;
    if (this.options.chosen(id) === "later") return;
    const previous = incident.restartFootprint ?? before.footprintBytes;
    const reclaimed = previous - next.footprintBytes;
    const title =
      reclaimed > 0
        ? m.fseventsdRecovered({ size: footprint(reclaimed), computer: name })
        : m.fseventsdReplaced({ computer: name });
    const result = m.fseventsdAfter({
      before: footprint(previous),
      after: footprint(next.footprintBytes),
    });
    // The install's own failure is discarded with the restart's receipt; the
    // next reading is how a chosen opt-in that did not take is found.
    const turnedOn = !incident.automatic
      ? ""
      : next.automatic?.on
        ? `<p>${escapeHtml(m.fseventsdAutomaticOn({ computer: name, size: footprint(FSEVENTSD_AUTO_RESTART_BYTES) }))}</p>${offLine(name)}`
        : next.automatic
          ? `<p>${escapeHtml(m.fseventsdAutomaticNotOn({ computer: name }))}</p>`
          : "";
    // Keep the incident ID so choices after recovery still belong to the affected Mac.
    const card: CardInput = {
      id,
      meta: "Infinitary",
      title,
      body: `<p class="inf-panel">${escapeHtml(result)}</p>${turnedOn}`,
      actions: [],
    };
    this.options.raise(card, { note: card.actions.length === 0 });
  }

  /** One note for each automatic restart the Mac's log names, the first time it is seen. */
  private noteAutomatic(computerId: ComputerId, name: string, now: FseventsdReading): void {
    const last = now.automatic?.last;
    if (last?.result !== "restarted") return;
    const noted = this.options.autoNoted?.(computerId);
    if (noted !== undefined && last.at <= noted) return;
    this.options.keepAutoNoted?.(computerId, last.at);
    const clock = this.options.clock ?? Date.now;
    if (noted === undefined && clock() - last.at > AUTO_NOTE_WINDOW_MS) return;
    const replaced = now.pid !== last.pid;
    const reclaimed = last.footprintBytes - now.footprintBytes;
    const title =
      replaced && reclaimed > 0
        ? m.fseventsdAutoRecovered({ size: footprint(reclaimed), computer: name })
        : m.fseventsdAutoReplaced({ computer: name });
    const result = replaced
      ? m.fseventsdAutoAfter({
          before: footprint(last.footprintBytes),
          after: footprint(now.footprintBytes),
        })
      : m.fseventsdAutoBefore({ before: footprint(last.footprintBytes) });
    this.options.raise(
      {
        id: `file-events-auto:${computerId ?? "home"}:${last.at}`,
        meta: "Infinitary",
        title,
        body: `<p class="inf-panel">${escapeHtml(result)}</p>${offLine(name)}`,
        actions: [],
      },
      { note: true },
    );
  }
}

/** Only a computer whose reading names the job, and has it off, can turn it on. */
function offersAutomatic(incident: Incident): boolean {
  return incident.before.automatic !== undefined && !incident.before.automatic.on;
}

export function offLine(computer: string): string {
  const text = escapeHtml;
  return `<details><summary>${text(m.fseventsdAutomaticOffTitle())}</summary><p>${text(m.fseventsdAutomaticOff({ computer }))}</p><p style="overflow-wrap:anywhere"><code>${text(autoRestartOffLine())}</code></p></details>`;
}
