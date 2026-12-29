import { READ_IDLE_EVERY_MS, UNTOUCHED_AWAY_MS } from "../main/attendance";

const TOUCHES = ["pointerdown", "pointermove", "keydown", "wheel"] as const;

/**
 * Whether someone is at this browser's page, as a computer's window says it
 * (docs/phone-push.md, "When the computer sends"): the page is in front and
 * was touched in the last five minutes. While it says so, cards notify no
 * phone or browser, since the person sees them here.
 */
export class PagePresence {
  private touchedAt = Date.now();
  private said: boolean | null = null;

  constructor(private readonly say: (here: boolean) => Promise<unknown>) {
    const touched = () => {
      this.touchedAt = Date.now();
      this.check();
    };
    for (const touch of TOUCHES)
      window.addEventListener(touch, touched, { capture: true, passive: true });
    window.addEventListener("focus", touched);
    window.addEventListener("blur", () => this.check());
    document.addEventListener("visibilitychange", () => this.check());
    setInterval(() => this.check(), READ_IDLE_EVERY_MS);
  }

  /** A new connection knows nothing the last one was told. */
  connected(): void {
    this.said = null;
    this.check();
  }

  private check(): void {
    const here =
      document.visibilityState === "visible" &&
      document.hasFocus() &&
      Date.now() - this.touchedAt < UNTOUCHED_AWAY_MS;
    if (here === this.said) return;
    this.said = here;
    this.say(here).catch(() => {
      // Said again on the next connection.
      if (this.said === here) this.said = null;
    });
  }
}
