import type { HomeFrame } from "@shared/connection";
import { contractChange } from "./contractChanges";

/**
 * What became of a view's message when the connection dropped before its
 * answer came (`request-outcomes.md`; docs/connection.md, "A message whose
 * answer was lost"). The view names each such request with an id of its own
 * (`once`) and asks about it on its next connection.
 */
export const REQUEST_OUTCOMES = contractChange("request-outcomes");

/** The requests a view names: those that send the captain's words or files, which a second send would repeat. */
export const NAMED_CHANNELS: ReadonlySet<string> = new Set([
  "inf:converse",
  "inf:cards:reply",
  "inf:cards:act",
  "inf:cards:note-done",
  "inf:task:steer",
]);

/** How many answers the home keeps for each device, the newest; the ids of the rest stay. */
export const OUTCOMES_KEPT = 64;

type Result = Extract<HomeFrame, { t: "result" }>;

type Taken = {
  /** The answer as it was written, once there is one; null once it is no longer kept. */
  answer?: string | null;
  waiting: ((answer: string) => void)[];
};

/**
 * One run of the home's record of each device's named requests. An id is
 * kept for the whole run, since one forgotten would read as never arrived.
 */
export class RequestOutcomes {
  /** `never`: its device was told the request did not arrive, so it must not be carried out any more. */
  private readonly devices = new Map<string, Map<string, Taken | "never">>();

  constructor(private readonly kept = OUTCOMES_KEPT) {}

  /**
   * A named request arrived: what to call with its answer's frame, or null
   * when it must not be carried out, since its device was told it never
   * arrived or it already arrived once. Called as the request is read, before
   * anything is waited for, so no question about it can come between.
   */
  take(device: string, once: string): ((answer: string) => void) | null {
    const requests = this.of(device);
    if (requests.has(once)) return null;
    const taken: Taken = { waiting: [] };
    requests.set(once, taken);
    return (answer) => {
      if (taken.answer !== undefined) return;
      taken.answer = answer;
      for (const hear of taken.waiting.splice(0)) hear(answer);
      this.forget(requests);
    };
  }

  /** Answers the question `id` about request `once` through `send`, once there is an answer. */
  tell(device: string, once: string, id: Result["id"], send: (frame: string) => void): void {
    const requests = this.of(device);
    const known = requests.get(once);
    if (!known || known === "never") {
      requests.set(once, "never");
      send(missed(id, "never"));
      return;
    }
    if (known.answer === null) {
      send(missed(id, "forgotten"));
      return;
    }
    const hear = (answer: string) => send(JSON.stringify({ ...JSON.parse(answer), id }));
    if (known.answer === undefined) known.waiting.push(hear);
    else hear(known.answer);
  }

  private of(device: string): Map<string, Taken | "never"> {
    const held = this.devices.get(device) ?? new Map<string, Taken | "never">();
    this.devices.set(device, held);
    return held;
  }

  private forget(requests: Map<string, Taken | "never">): void {
    const answered = [...requests.values()].filter(
      (one): one is Taken => one !== "never" && typeof one.answer === "string",
    );
    for (const one of answered.slice(0, Math.max(0, answered.length - this.kept)))
      one.answer = null;
  }
}

function missed(id: Result["id"], why: "never" | "forgotten"): string {
  // i18n-exempt: the view reads `missed` and says its own words; only the wire carries these
  const error =
    why === "never"
      ? "This request never reached the first mate."
      : "The first mate no longer keeps this request's answer.";
  return JSON.stringify({ t: "result", id, ok: false, error, missed: why });
}
