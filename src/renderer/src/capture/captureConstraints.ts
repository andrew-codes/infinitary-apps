import {
  CAPTURE_DEFAULT,
  CAPTURE_MAX,
  type CaptureConstraintSet,
  type CaptureConstraints,
  type CaptureKind,
} from "@shared/plugins/capture";

type Numbers = { exact?: number; ideal?: number; min?: number; max?: number };

const numbers = (value: CaptureConstraintSet["width"]): Numbers =>
  value === undefined ? {} : typeof value === "number" ? { ideal: value } : { ...value };

/**
 * The card's own words for a size or rate, held to the most a card gets.
 * Chromium follows an exact size past the max beside it, so an exact one is
 * said as the range that holds it alone.
 */
function capped(value: CaptureConstraintSet["width"], most: number): Numbers {
  const { exact, ...said } = numbers(value);
  const max = Math.min(said.max ?? most, exact ?? most, most);
  return exact === undefined
    ? { ...said, max }
    : { ...said, min: Math.max(said.min ?? exact, exact), max };
}

/**
 * What the window asks the browser for when a card asks for `constraints`:
 * the card's own, with 640 by 480 at 30 pictures a second where it names no
 * size or rate, and at most 1280 by 720 at 30. A size past that is refused by
 * the browser itself, as an OverconstrainedError naming the constraint.
 */
export function openingConstraints(
  kind: CaptureKind,
  constraints: CaptureConstraints,
): MediaTrackConstraints {
  if (kind === "microphone") return constraints as MediaTrackConstraints;
  const sized =
    constraints.width !== undefined ||
    constraints.height !== undefined ||
    constraints.aspectRatio !== undefined;
  const said = sized
    ? constraints
    : { ...constraints, width: CAPTURE_DEFAULT.width, height: CAPTURE_DEFAULT.height };
  return {
    ...said,
    width: capped(said.width, CAPTURE_MAX.width),
    height: capped(said.height, CAPTURE_MAX.height),
    frameRate: capped(said.frameRate ?? CAPTURE_DEFAULT.frameRate, CAPTURE_MAX.frameRate),
  } as MediaTrackConstraints;
}

/** The browser's own stand-ins for a device, which name no real one. */
const OPEN_IDS = new Set(["", "default", "communications"]);

/** The constraints that name a device. */
const NAMED = ["deviceId", "groupId"] as const;

/**
 * The ids one open card knows the devices by. A device's own id is the same
 * for every card, so a card gets one made for it, which means nothing to the
 * next card or the next opening.
 */
export class CaptureIds {
  private readonly given = new Map<string, string>();
  private readonly real = new Map<string, string>();

  give(id: string | undefined): string {
    if (id === undefined || OPEN_IDS.has(id)) return id ?? "";
    let given = this.given.get(id);
    if (!given) {
      given = crypto.randomUUID().replaceAll("-", "");
      this.given.set(id, given);
      this.real.set(given, id);
    }
    return given;
  }

  /** A card's constraints with the devices' own ids back in them. */
  read(constraints: CaptureConstraints): CaptureConstraints {
    const { advanced, ...set } = constraints;
    return {
      ...this.readSet(set),
      ...(advanced ? { advanced: advanced.map((one) => this.readSet(one)) } : {}),
    };
  }

  private readSet(set: CaptureConstraintSet): CaptureConstraintSet {
    const one = (id: string) => this.real.get(id) ?? id;
    const some = (ids: string | string[]) => (Array.isArray(ids) ? ids.map(one) : one(ids));
    const read = (value: NonNullable<CaptureConstraintSet["deviceId"]>) =>
      typeof value === "string" || Array.isArray(value)
        ? some(value)
        : {
            ...(value.exact === undefined ? {} : { exact: some(value.exact) }),
            ...(value.ideal === undefined ? {} : { ideal: some(value.ideal) }),
          };
    const real = { ...set };
    for (const name of NAMED) {
      const value = set[name];
      if (value !== undefined) real[name] = read(value);
    }
    return real;
  }
}
