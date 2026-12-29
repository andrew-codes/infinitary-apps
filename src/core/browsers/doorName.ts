import type { BrowserTailscale } from "@shared/browsers";
import {
  type CertificateFiles,
  certificateDue,
  type DoorCertificate,
  keptCertificate,
} from "./tailscaleApp";

/** What a Tailscale device here answers of its name: the app's own reading, or the built-in device's. */
export type NameReading =
  | { state: "none" }
  | { state: "no-certificates" }
  | { state: "ready"; name: string };

export type DoorNameOptions = {
  /** `userData/browsers`. */
  dir: string;
  files: CertificateFiles;
  /** Asks this Tailscale for the certificate of `name`, and keeps it in `files`. */
  ask: (name: string) => Promise<DoorCertificate>;
  now: () => number;
  changed: () => void;
  onProblem?: (text: string) => void;
};

/**
 * One Tailscale name the browser door serves at, the Tailscale app's or the
 * built-in device's, with its certificate. The first is asked for only by
 * `fetch`, the captain's press after the public-logs notice; one kept is
 * renewed without asking.
 */
export class DoorName {
  private certificate: DoorCertificate | null = null;
  private fetching = false;
  /** The name Tailscale last gave no certificate for. */
  private refused: string | null = null;

  constructor(private readonly options: DoorNameOptions) {}

  state(reading: NameReading): BrowserTailscale {
    if (reading.state !== "ready") return { state: reading.state };
    const { name } = reading;
    if (this.served(reading)) return { state: "ready", name };
    if (this.fetching) return { state: "fetching", name };
    if (this.refused === name) return { state: "failed", name };
    return { state: "ask", name };
  }

  /** The certificate for the name read now, while it holds. */
  served(reading: NameReading): DoorCertificate | null {
    const kept = this.certificate;
    return reading.state === "ready" &&
      kept?.name === reading.name &&
      kept.validTo > this.options.now()
      ? kept
      : null;
  }

  /** Reads the certificate kept for this name, once per name. */
  async load(reading: NameReading): Promise<void> {
    if (reading.state !== "ready" || this.certificate?.name === reading.name) return;
    const { dir, files, now } = this.options;
    const kept = await keptCertificate(dir, reading.name, now(), files);
    // A fetch that ended meanwhile holds the newer one.
    if (kept && this.certificate?.name !== reading.name) this.certificate = kept;
  }

  /** Renews a kept certificate that is due. */
  renew(reading: NameReading): void {
    if (reading.state !== "ready" || this.certificate?.name !== reading.name) return;
    if (certificateDue(this.certificate, this.options.now())) void this.fetch(reading);
  }

  async fetch(reading: NameReading): Promise<void> {
    if (reading.state !== "ready" || this.fetching) return;
    const { name } = reading;
    this.fetching = true;
    this.refused = null;
    this.options.changed();
    try {
      this.certificate = await this.options.ask(name);
    } catch (error) {
      this.refused = name;
      // i18n-exempt: the home's log line, which only a developer reads
      this.options.onProblem?.(`Tailscale gave no certificate: ${(error as Error).message}`);
    } finally {
      this.fetching = false;
      this.options.changed();
    }
  }
}
