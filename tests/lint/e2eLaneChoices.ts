export const LANE_CHOICE_RULE = "e2e-lane-choice";

const specNames = (patterns: readonly string[]) => patterns.map((name) => name.slice("**/".length));
export function laneChoices(
  renderer: readonly string[],
  application: readonly string[],
  desktop: readonly string[],
) {
  return { renderer: specNames(renderer), application: specNames(application), desktop };
}

export function lintLaneChoices(specs: readonly string[], lanes: ReturnType<typeof laneChoices>) {
  const registrations = new Map<string, string[]>();
  for (const [lane, files] of Object.entries(lanes)) {
    for (const file of files) {
      const previous = registrations.get(file);
      if (previous) previous.push(lane);
      else registrations.set(file, [lane]);
    }
  }
  const known = new Set(specs);
  const diagnostics = [];
  for (const file of known) {
    const inLanes = registrations.get(file);
    if (!inLanes) {
      diagnostics.push({
        file,
        message:
          "Choose renderer or application in lanes.ts, or desktop in desktop-suites.ts (docs/testing.md).",
      });
    } else if (inLanes.length !== 1) {
      diagnostics.push({ file, message: `Choose exactly one lane; found ${inLanes.join(", ")}.` });
    }
  }
  for (const file of registrations.keys()) {
    if (!known.has(file))
      diagnostics.push({ file, message: "Remove the lane choice for this missing spec." });
  }
  return diagnostics;
}
