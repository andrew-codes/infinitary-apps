import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PanelOffer, PersonalManifest } from "@shared/personal/contracts";
import { personalManifestSchema } from "@shared/personal/manifest";
import type { PersonalPanels } from "@shared/preferences";
import type { OfferingPanel, OfferRun } from "../integrations";
import { PanelActionError, type PanelRuntime, stoppedLine } from "../panels/panelRuntimes";
import type { PanelStop } from "../panels/panelStops";
import { errorText } from "./errorText";
import { hasOwnPanelFolder } from "./offPanelInventory";

/**
 * What the captain's own panels offer the crew, and the one way an offered
 * action runs (docs/personal-panels.md, "What a panel offers"). The offers
 * are each manifest's, read with the panel; the action runs in the panel's
 * own process through `PanelRuntime.invoke`, the call its page makes, so the
 * panel's code stays the one writer of its store. A panel that cannot run
 * keeps its place in the list with the reason, and a call to it starts
 * nothing.
 */

/** What this reads of a loaded panel (`Loaded` in ./personalExtensions.ts). */
export type OfferingEntry = {
  id: string;
  source: "yours" | "installed";
  manifest: PersonalManifest;
  server: PanelRuntime | null;
  stopped: PanelStop | null;
  paused: number | null;
  error: { stage: string; message: string } | null;
  builder: string | null;
};

export type OfferedPanelsHost = {
  loaded: () => Iterable<OfferingEntry>;
  get: (id: string) => OfferingEntry | undefined;
  isDrafted: (id: string) => boolean;
  enabled: () => boolean;
  /** Why the panels are off (`PersonalPanels.offReason`). */
  offReason: () => PersonalPanels["offReason"];
  workspaceDir: string;
  /** The folders in the workspace now, or null when it could not be read. */
  folders: () => Promise<string[] | null>;
  /** The integrations hear that an offer, or whether one can run, moved. */
  changed: () => void;
  /** The panels there are now, so what was kept for a deleted one goes. */
  own: (ids: readonly string[]) => void;
  log: (message: string) => void;
};

const OFF_LINES = {
  captain:
    // i18n-exempt: words served to the first mate and the crew, which stay English
    "Not run: the captain's panels are turned off, so none of their code runs. The captain turns them on in Settings.",
  "safe-mode":
    // i18n-exempt: words served to the first mate and the crew, which stay English
    "Not run: the app started in safe mode, with the captain's panels off, so none of their code runs. The captain turns them on in Settings.",
};
const STARTING_LINE =
  // i18n-exempt: words served to the first mate and the crew, which stay English
  "Not run: the captain's panels are starting. Nothing ran; call again in a moment.";
const BUILDING_LINE =
  // i18n-exempt: words served to the first mate and the crew, which stay English
  "Not run: this panel is being changed right now, so its actions wait until that is finished. Nothing ran.";

export class OfferedPanels {
  /** The panels' offers while no panel is loaded: off, or not loaded again yet. */
  private resting: Pick<OfferingPanel, "id" | "title" | "offers">[] = [];
  private told = "[]";
  private reads = 0;

  constructor(private readonly host: OfferedPanelsHost) {}

  list(): OfferingPanel[] {
    const loaded = [...this.host.loaded()].flatMap((entry) => {
      const panel = offeringOf(entry);
      if (!panel) return [];
      const unavailable = this.whyNot(entry);
      return [{ ...panel, ...(unavailable ? { unavailable } : {}) }];
    });
    const here = new Set([...this.host.loaded()].map((entry) => entry.id));
    const line = this.host.enabled()
      ? STARTING_LINE
      : OFF_LINES[this.host.offReason() ?? "captain"];
    return [
      ...loaded,
      ...this.resting
        .filter((panel) => !here.has(panel.id))
        .map((panel) => ({ ...panel, unavailable: line })),
    ].sort((a, b) => a.id.localeCompare(b.id));
  }

  async run(id: string, action: string, input: unknown): Promise<OfferRun> {
    const panel = this.list().find((one) => one.id === id);
    const entry = this.host.get(id);
    // i18n-exempt: words served to the first mate and the crew, which stay English
    if (!panel) return { refused: "Not run: that panel offers nothing right now." };
    if (panel.unavailable || !entry?.server) return { refused: panel.unavailable ?? STARTING_LINE };
    if (!panel.offers.some((offer) => offer.id === action))
      return {
        // i18n-exempt: words served to the first mate and the crew, which stay English
        refused: `${panel.title} has no action "${action}". Its actions: ${panel.offers.map((offer) => offer.id).join(", ")}.`,
        invalid: true,
      };
    // Nothing awaits between the checks above and the call, so the panel cannot move under them.
    const runtime = entry.server;
    try {
      return { value: await runtime.invoke(action, input) };
    } catch (error) {
      if (error instanceof PanelActionError)
        return {
          // i18n-exempt: words served to the first mate and the crew, which stay English
          refused: `${action} ended in an error: ${error.message}`,
          said: error.message,
        };
      // A process that ended under the call may have written before it did.
      if (runtime.state !== "running") return { lost: errorText(error) };
      return { refused: errorText(error) };
    }
  }

  /** The panels are about to unload: what they offer stays listed, with why it cannot run. */
  rest(): void {
    this.resting = [...this.host.loaded()].flatMap((entry) => offeringOf(entry) ?? []);
  }

  /**
   * Every panel loaded again: the list is the loaded ones' alone. Awaited by
   * the scan, so a deleted panel's rules are gone before the scan that could
   * find a new panel under its id.
   */
  async loadedAll(): Promise<void> {
    this.resting = [];
    this.tell();
    await this.sweep();
  }

  /** While the panels are off: what their manifests offer, read without running any of their code. */
  async readResting(): Promise<void> {
    this.reads += 1;
    const read = this.reads;
    const folders = await this.host.folders();
    if (folders === null) return;
    const found = await Promise.all(folders.map((id) => this.restingPanel(id)));
    if (read !== this.reads || this.host.enabled()) return;
    this.resting = found.filter((panel) => panel !== null);
    this.tell();
    this.own(folders);
  }

  /** Says so once when what the crew can call moved. */
  tell(): void {
    const now = JSON.stringify(this.list());
    if (now === this.told) return;
    this.told = now;
    this.host.changed();
  }

  private async sweep(): Promise<void> {
    const folders = await this.host.folders();
    // One being rebuilt may have no entry file this moment; its last commit still loads.
    if (folders !== null)
      this.own([...new Set([...folders, ...[...this.host.loaded()].map((entry) => entry.id)])]);
  }

  private own(ids: readonly string[]): void {
    try {
      this.host.own(ids);
    } catch (error) {
      // Tried again at the next read of the panels.
      // i18n-exempt: a log line, not shown to a person
      this.host.log(`personal: could not forget a removed panel's rules: ${errorText(error)}`);
    }
  }

  private async restingPanel(id: string) {
    if (!(await hasOwnPanelFolder(this.host.workspaceDir, id))) return null;
    const manifest = await readFile(join(this.host.workspaceDir, id, "manifest.json"), "utf8")
      .then((text) => personalManifestSchema.safeParse(JSON.parse(text)))
      .catch(() => null);
    return manifest?.success ? offering(id, manifest.data) : null;
  }

  /** Why a loaded panel's actions cannot run now, or null. */
  private whyNot(entry: OfferingEntry): string | null {
    if (!this.host.enabled()) return OFF_LINES[this.host.offReason() ?? "captain"];
    if (entry.builder !== null || this.host.isDrafted(entry.id)) return BUILDING_LINE;
    // i18n-exempt: words served to the first mate and the crew, which stay English
    if (entry.stopped) return `Not run: this panel is stopped. ${stoppedLine(entry.stopped)}`;
    if (entry.paused !== null)
      // i18n-exempt: words served to the first mate and the crew, which stay English
      return `Not run: this panel's background work is paused. ${entry.error?.message ?? ""}`.trim();
    if (entry.server?.state === "running") return null;
    // i18n-exempt: words served to the first mate and the crew, which stay English
    return `Not run: this panel's background work is not running.${
      entry.error?.stage === "server" ? ` ${entry.error.message}` : ""
    }`;
  }
}

function offering(id: string, manifest: PersonalManifest) {
  const offers: readonly PanelOffer[] = manifest.offers ?? [];
  return offers.length > 0 ? { id, title: manifest.title ?? id, offers } : null;
}

/** Only the captain's own panel offers anything: no other source runs code of its own. */
function offeringOf(entry: OfferingEntry) {
  return entry.source === "yours" ? offering(entry.id, entry.manifest) : null;
}
